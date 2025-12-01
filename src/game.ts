// src/game.ts

import {
  Raider,
  Player,
  Enlisted,
  LootEnlisted,
  Loot,
  BattleResult,
  BattleEvent,
  GameContext,
  GameOutput,
  AttackKind
} from "./types";

interface TribeMultiplier {
  [tribe: string]: number;
}

// ---------- Discovery state & helpers ----------

interface UserDiscoveryStats {
  common: number;
  rare: number;
  unique: number;
  scrap: number;
  specialCaps: number;
  specialRecruits: number;
  tempItems: number;
}

interface DiscoveryState {
  uniqueLootPool: Loot[];
  rareLootPool: Loot[];
  commonLootPool: Loot[];
  scrapRemaining: number;
  everydayCapsRemaining: number;
  newRecruitsRemaining: number;
  userDiscoveryTier: Map<string, number>;
  userDiscoveryStats: Map<string, UserDiscoveryStats>;
}

function getUserStats(
  discovery: DiscoveryState,
  userId: string
): UserDiscoveryStats {
  let stats = discovery.userDiscoveryStats.get(userId);
  if (!stats) {
    stats = {
      common: 0,
      rare: 0,
      unique: 0,
      scrap: 0,
      specialCaps: 0,
      specialRecruits: 0,
      tempItems: 0
    };
    discovery.userDiscoveryStats.set(userId, stats);
  }
  return stats;
}

function shuffleInPlace<T>(arr: T[]): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function buildDiscoveryState(allLoot: Loot[]): DiscoveryState {
  const uniques = allLoot.filter(
    l => (l.rarity ?? "").toLowerCase() === "unique"
  );
  const rares = allLoot.filter(
    l => (l.rarity ?? "").toLowerCase() === "rare"
  );
  const commons = allLoot.filter(
    l => (l.rarity ?? "").toLowerCase() === "common"
  );

  shuffleInPlace(uniques);
  shuffleInPlace(rares);
  shuffleInPlace(commons);

  return {
    uniqueLootPool: uniques.slice(0, 3),
    rareLootPool: rares.slice(0, 10),
    commonLootPool: commons.slice(0, 15),
    scrapRemaining: 1,
    everydayCapsRemaining: 3,
    newRecruitsRemaining: 5,
    userDiscoveryTier: new Map<string, number>(),
    userDiscoveryStats: new Map<string, UserDiscoveryStats>()
  };
}

function getDiscoveryMultiplier(
  state: DiscoveryState,
  userId: string
): number {
  const tier = state.userDiscoveryTier.get(userId) ?? 0;
  // 0 finds = 1.0, 1 = 0.75, 2 = 0.5, 3+ = 0.25
  if (tier <= 0) return 1.0;
  if (tier === 1) return 0.75;
  if (tier === 2) return 0.5;
  return 0.25;
}

function recordDiscoveryFind(
  state: DiscoveryState,
  userId: string
): void {
  const tier = state.userDiscoveryTier.get(userId) ?? 0;
  state.userDiscoveryTier.set(userId, tier + 1);
}

// ---------- Global events (score + DBCAP) ----------

function runGlobalEventsForEpoch(
  epoch: number,
  participants: Participant[],
  tribeMultipliers: Record<string, number>,
  events: BattleEvent[]
) {
  const alive = participants.filter(p => p.alive && p.raider.tribe);
  if (alive.length === 0) return;

  const tribes = Array.from(
    new Set(alive.map(p => p.raider.tribe as string))
  );
  if (tribes.length === 0) return;

  // late game = slightly bigger swings
  const isLate = epoch >= 7;
  const minPct = isLate ? 4 : 2;
  const maxPct = isLate ? 12 : 8;

  for (const tribe of tribes) {
    const tribeAlive = alive.filter(p => p.raider.tribe === tribe);
    if (tribeAlive.length === 0) continue;

    const star =
      tribeAlive[Math.floor(Math.random() * tribeAlive.length)];

    const isDbcapsGlobal = Math.random() < 0.25; // ~25% globals affect DBCAPs
    const isBuff = Math.random() < 0.5;

    const r = Math.random();
    const pct = minPct + Math.round(r * r * (maxPct - minPct)); // 2–8 / 4–12

    if (!isDbcapsGlobal) {
      // SCORE GLOBAL
      const signedPct = isBuff ? pct : -pct;
      const factor = isBuff ? 1 + pct / 100 : 1 - pct / 100;
      const prev = tribeMultipliers[tribe] ?? 1;
      tribeMultipliers[tribe] = prev * factor;

      const detail = isBuff
        ? `Global event: Raider ${star.raider.raiderNumber} from ${tribe} catches a lucky break! Tribe score boosted by ${pct}%.`
        : `Global event: Raider ${star.raider.raiderNumber} from ${tribe} is struck by misfortune! Tribe score reduced by ${pct}%.`;

      events.push({
        epoch,
        type: "global",
        attackerRaiderNumber: star.raider.raiderNumber,
        attackerTribe: tribe,
        attackerHpAfter: star.currentHp,
        points: signedPct,
        eventDetail: detail
      });
    } else {
      // DBCAP GLOBAL
      const factor = isBuff ? 1 + pct / 100 : 1 - pct / 100;
      let totalDelta = 0;

      for (const p of tribeAlive) {
        const before = p.dbcaps ?? 0;
        const after = Math.max(0, Math.round(before * factor));
        const delta = after - before;
        if (delta !== 0) {
          p.dbcaps = after;
          totalDelta += delta;
        }
      }

      if (totalDelta !== 0) {
        const detail = isBuff
          ? `Global DBCAP surge: ${tribe} raiders receive a windfall of +${pct}% DBCAPs (net change ${totalDelta}).`
          : `Global DBCAP crash: ${tribe} raiders lose ${pct}% of their DBCAPs (net change ${totalDelta}).`;

        events.push({
          epoch,
          type: "global",
          attackerRaiderNumber: star.raider.raiderNumber,
          attackerTribe: tribe,
          attackerHpAfter: star.currentHp,
          points: 0,
          dbcaps: totalDelta,
          eventDetail: detail
        });
      }
    }
  }
}

// ---------- Core combat helpers ----------

const battleRatingOrder = [
  "Unrated",
  "Novice",
  "Competent",
  "Advanced",
  "Proficient",
  "Expert",
  "Veteran"
];

const rankOrder = [
  "Unranked",
  "Corporal",
  "Sergeant",
  "Lieutenant",
  "Captain",
  "Major",
  "General"
];

function raiderPower(r: Raider): number {
  const br = battleRatingOrder.indexOf(r.battleRating);
  const rk = rankOrder.indexOf(r.rank);
  return br * 10 + rk;
}

function assignLootToRaiders(
  participants: Participant[],
  lootOwned: LootEnlisted[],
  allLoot: Loot[]
) {
  const playerLoot = new Map<string, Loot[]>();

  for (const entry of lootOwned) {
    const loot = allLoot.find(l => l.lootId === entry.lootId);
    if (!loot) continue;

    const list = playerLoot.get(entry.userId) ?? [];
    for (let i = 0; i < entry.quantity; i++) list.push(loot);
    playerLoot.set(entry.userId, list);
  }

  for (const [, lootList] of playerLoot.entries()) {
    lootList.sort((a, b) => b.rank - a.rank);
  }

  const sortedParticipants = [...participants].sort(
    (a, b) => raiderPower(b.raider) - raiderPower(a.raider)
  );

  for (const p of sortedParticipants) {
    const id = p.player.userId;
    const list = playerLoot.get(id);
    if (!list || list.length === 0) continue;

    const loot = list.shift();
    if (!loot) continue;

    p.equippedLoot = loot;
    p.raider.attack += loot.bonusDamage;
    p.raider.toughness += loot.bonusDefense;
    p.raider.luck += loot.bonusLuck;
  }
}

interface Participant {
  raider: Raider;
  player: Player;
  currentHp: number;
  totalDamageDealt: number;
  totalDamageTaken: number;
  kills: number;
  alive: boolean;
  equippedLoot?: Loot;

  points: number;
  badassExpiresEpoch: number | null;

  usedSteroids?: boolean;
  usedProteinBar?: boolean;
  usedMoonshine?: boolean;
  usedRabbitsFoot?: boolean;

  dbcaps: number; // total DBCAPs earned in this game
}

function shuffle<T>(array: T[]): T[] {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function randInt(min: number, max: number): number {
  return Math.floor(min + Math.random() * (max - min + 1));
}

function pickAttackKind(): AttackKind {
  const r = Math.random();
  if (r < 0.5) return "soft";
  if (r < 0.85) return "medium";
  return "hard";
}

function critChance(luck: number): number {
  return clamp01(0.05 + (luck * 0.25) / 100);
}

function blockChance(luck: number): number {
  return clamp01(0.1 + (luck * 0.5) / 100);
}

function mitigationFactor(toughness: number): number {
  return clamp01(toughness / 200);
}

function baseDamageForKind(kind: AttackKind, attackStat: number): number {
  switch (kind) {
    case "soft":
      return attackStat * randRange(0.3, 0.6);
    case "medium":
      return attackStat * randRange(0.6, 1.0);
    case "hard":
      return attackStat * randRange(0.9, 1.3);
  }
}

// ---------- Build participants ----------

function buildParticipants(ctx: GameContext): Participant[] {
  const { raiders, players, enlisted } = ctx;

  const findRaider = (raiderNumber: number) =>
    raiders.find(r => r.raiderNumber === raiderNumber);
  const findPlayer = (userId: string) =>
    players.find(p => p.userId === userId);

  const participants: Participant[] = [];

  for (const e of enlisted) {
    const raider = findRaider(e.raiderNumber);
    const player = findPlayer(e.userId);

    if (!raider || !player) {
      console.warn(
        `Skipping enlisted raider=${e.raiderNumber}, userId=${e.userId} (missing raider or player)`
      );
      continue;
    }

    participants.push({
      raider,
      player,
      currentHp: raider.hitpoints || 100,
      totalDamageDealt: 0,
      totalDamageTaken: 0,
      kills: 0,
      alive: true,
      points: 0,
      badassExpiresEpoch: null,
      dbcaps: 0
    });
  }

  return participants;
}

// ---------- Targeting ----------

function isFriendly(attacker: Participant, target: Participant): boolean {
  return (
    attacker.raider.raiderNumber === target.raider.raiderNumber ||
    attacker.player.userId === target.player.userId
  );
}

function isValidTribeWarTarget(attacker: Participant, target: Participant): boolean {
  if (!target.alive) return false;
  if (isFriendly(attacker, target)) return false;
  if (attacker.raider.tribe && target.raider.tribe) {
    if (attacker.raider.tribe === target.raider.tribe) return false;
  }
  return true;
}

function pickTribeWarTarget(
  attacker: Participant,
  participants: Participant[]
): Participant | undefined {
  const candidates = participants.filter(p => isValidTribeWarTarget(attacker, p));
  if (candidates.length === 0) return undefined;

  const attackerBr = attacker.raider.battleRating;
  const sameTier = candidates.filter(
    c => c.raider.battleRating === attackerBr
  );

  if (sameTier.length > 0) {
    const r = Math.random();
    if (r < 0.75) {
      return sameTier[Math.floor(Math.random() * sameTier.length)];
    }
  }

  return candidates[Math.floor(Math.random() * candidates.length)];
}

// ---------- Resolve attack (with DBCAP stealing) ----------

function resolveAttack(
  epoch: number,
  attacker: Participant,
  defender: Participant,
  events: BattleEvent[]
) {
  // 1) base 10% miss
  if (Math.random() < 0.1) {
    events.push({
      epoch,
      type: "miss",
      attackerRaiderNumber: attacker.raider.raiderNumber,
      attackerUserId: attacker.player.userId,
      attackerUser: attacker.player.user,
      attackerNickname: attacker.player.nickname,
      attackerTribe: attacker.raider.tribe,
      attackerHpAfter: attacker.currentHp,

      defenderRaiderNumber: defender.raider.raiderNumber,
      defenderUserId: defender.player.userId,
      defenderUser: defender.player.user,
      defenderNickname: defender.player.nickname,
      defenderTribe: defender.raider.tribe,
      defenderHpAfter: defender.currentHp
    });
    return;
  }

  const defenderBlocked = Math.random() < blockChance(defender.raider.luck);

  const kind = pickAttackKind();
  let damage = baseDamageForKind(kind, attacker.raider.attack);
  const beforeDefense = Math.round(damage);

  const isCrit = Math.random() < critChance(attacker.raider.luck);
  if (isCrit) damage *= 2;

  const m = mitigationFactor(defender.raider.toughness * 2.0);
  damage = Math.round(damage * (1 - m));
  if (damage < 1) damage = 1;

  if (defenderBlocked) {
    damage = Math.round(damage * 0.5);
  }

  defender.currentHp = Math.max(0, defender.currentHp - damage);
  defender.totalDamageTaken += damage;
  attacker.totalDamageDealt += damage;

  if (defender.currentHp === 0 && defender.alive) {
    defender.alive = false;
    attacker.kills += 1;
  }

  const ev: BattleEvent = {
    epoch,
    type: "attack",
    attackKind: kind,
    wasCritical: isCrit,
    damageBeforeDefense: beforeDefense,
    damageAfterDefense: damage,
    blocked: defenderBlocked,

    attackerRaiderNumber: attacker.raider.raiderNumber,
    attackerUserId: attacker.player.userId,
    attackerUser: attacker.player.user,
    attackerNickname: attacker.player.nickname,
    attackerTribe: attacker.raider.tribe,
    attackerHpAfter: attacker.currentHp,

    defenderRaiderNumber: defender.raider.raiderNumber,
    defenderUserId: defender.player.userId,
    defenderUser: defender.player.user,
    defenderNickname: defender.player.nickname,
    defenderTribe: defender.raider.tribe,
    defenderHpAfter: defender.currentHp
  };

  // DBCAP steal based on damage
  if (damage > 0 && (defender.dbcaps ?? 0) > 0) {
    const minSteal = Math.max(0, Math.floor(damage * 2));
    const maxSteal = Math.max(minSteal, Math.floor(damage * 4));
    let steal = randInt(minSteal, maxSteal);

    steal = Math.min(steal, defender.dbcaps ?? 0);

    if (steal > 0) {
      defender.dbcaps = Math.max(0, (defender.dbcaps ?? 0) - steal);
      attacker.dbcaps = (attacker.dbcaps ?? 0) + steal;

      ev.dbcaps = steal;
      const stealText = ` Raider ${attacker.raider.raiderNumber} steals ${steal} DBCAPs from Raider ${defender.raider.raiderNumber}.`;
      ev.eventDetail = (ev.eventDetail ?? "") + stealText;
    }
  }

  events.push(ev);
}

// ---------- Non-battle events (adventure, discovery, badass) ----------

function maybeAdventureEvent(
  epoch: number,
  p: Participant,
  events: BattleEvent[]
) {
  const baseChance = 0.1;
  const luckBonus = p.raider.luck / 500;
  const chance = clamp01(baseChance + luckBonus);

  if (Math.random() > chance) return;

  const r = Math.random();
  const scaled = r * r;
  const pts = 20 + Math.round(scaled * 120);

  const dbcaps = randInt(200, 600);

  const detail = `Raider ${p.raider.raiderNumber} went on an adventure and earned ${pts} points.`;
  givePointsEvent(epoch, p, events, "adventure", pts, detail, dbcaps);
}

function maybeDiscoveryEvent(
  epoch: number,
  p: Participant,
  discovery: DiscoveryState,
  events: BattleEvent[]
) {
  const baseChance = 0.05;
  const luckBonus = p.raider.luck / 200;
  const multiplier = getDiscoveryMultiplier(discovery, p.player.userId);
  const chance = clamp01((baseChance + luckBonus) * multiplier);

  if (Math.random() > chance) return;

  const roll = Math.random();
  const markUserFind = () => recordDiscoveryFind(discovery, p.player.userId);

  // A) major loot / scrap
  if (roll < 0.4) {
    const anyLootLeft =
      discovery.uniqueLootPool.length > 0 ||
      discovery.rareLootPool.length > 0 ||
      discovery.commonLootPool.length > 0 ||
      discovery.scrapRemaining > 0;

    if (anyLootLeft) {
      if (discovery.scrapRemaining > 0 && Math.random() < 0.15) {
        discovery.scrapRemaining -= 1;

        p.raider.attack -= 10;
        p.raider.toughness -= 10;
        p.raider.luck -= 10;

        markUserFind();

        const stats = getUserStats(discovery, p.player.userId);
        stats.scrap += 1;

        givePointsEvent(
          epoch,
          p,
          events,
          "discovery",
          -20,
          `Raider ${p.raider.raiderNumber} rummaged through junk and found only scrap, suffering -10 to all stats.`
        );
        return;
      }

      const r2 = Math.random();
      let pool: Loot[] | null = null;
      let label = "";
      let points = 0;

      if (r2 < 0.15 && discovery.uniqueLootPool.length > 0) {
        pool = discovery.uniqueLootPool;
        label = "unique";
        points = 150;
      } else if (r2 < 0.45 && discovery.rareLootPool.length > 0) {
        pool = discovery.rareLootPool;
        label = "rare";
        points = 100;
      } else if (discovery.commonLootPool.length > 0) {
        pool = discovery.commonLootPool;
        label = "common";
        points = 60;
      } else if (discovery.rareLootPool.length > 0) {
        pool = discovery.rareLootPool;
        label = "rare";
        points = 100;
      } else if (discovery.uniqueLootPool.length > 0) {
        pool = discovery.uniqueLootPool;
        label = "unique";
        points = 150;
      }

      if (pool && pool.length > 0) {
        const idx = Math.floor(Math.random() * pool.length);
        const loot = pool.splice(idx, 1)[0];

        const stats = getUserStats(discovery, p.player.userId);
        if (label === "common") stats.common += 1;
        else if (label === "rare") stats.rare += 1;
        else if (label === "unique") stats.unique += 1;

        p.raider.attack += loot.bonusDamage;
        p.raider.toughness += loot.bonusDefense;
        p.raider.luck += loot.bonusLuck;

        markUserFind();

        let dbcaps = 0;
        if (label === "common") dbcaps = randInt(80, 150);
        else if (label === "rare") dbcaps = randInt(150, 300);
        else if (label === "unique") dbcaps = randInt(300, 600);

        givePointsEvent(
          epoch,
          p,
          events,
          "discovery",
          points,
          `Raider ${p.raider.raiderNumber} discovered ${loot.lootName} (${label}) and gains +${loot.bonusDamage} attack, +${loot.bonusDefense} toughness, +${loot.bonusLuck} luck.`,
          dbcaps
        );
        return;
      }
    }
  }

  // B) special loot (caps / recruits)
  if (roll >= 0.4 && roll < 0.6) {
    const canCaps = discovery.everydayCapsRemaining > 0;
    const canRecruits = discovery.newRecruitsRemaining > 0;

    if (canCaps || canRecruits) {
      if (canCaps && canRecruits) {
        if (Math.random() < 0.5) {
          discovery.everydayCapsRemaining -= 1;
          markUserFind();

          const stats = getUserStats(discovery, p.player.userId);
          stats.specialCaps += 1;

          givePointsEvent(
            epoch,
            p,
            events,
            "discovery",
            80,
            `Raider ${p.raider.raiderNumber} discovered an Everyday Cap for their owner.`,
            randInt(200, 400)
          );
          return;
        } else {
          discovery.newRecruitsRemaining -= 1;
          markUserFind();

          const stats = getUserStats(discovery, p.player.userId);
          stats.specialRecruits += 1;

          givePointsEvent(
            epoch,
            p,
            events,
            "discovery",
            120,
            `Raider ${p.raider.raiderNumber} found a new recruit for tribe ${p.raider.tribe}.`,
            randInt(300, 600)
          );
          return;
        }
      } else if (canCaps) {
        discovery.everydayCapsRemaining -= 1;
        markUserFind();
        givePointsEvent(
          epoch,
          p,
          events,
          "discovery",
          80,
          `Raider ${p.raider.raiderNumber} discovered an Everyday Cap for their owner.`,
          randInt(200, 400)
        );
        return;
      } else if (canRecruits) {
        discovery.newRecruitsRemaining -= 1;
        markUserFind();
        givePointsEvent(
          epoch,
          p,
          events,
          "discovery",
          120,
          `Raider ${p.raider.raiderNumber} found a new recruit for tribe ${p.raider.tribe}.`,
          randInt(300, 600)
        );
        return;
      }
    }
  }

  // C) temp buff items
  if (roll >= 0.6 && roll < 0.85) {
    const options: ("steroids" | "protein" | "moonshine" | "rabbitsFoot")[] = [];

    if (!p.usedSteroids && p.currentHp < 75) options.push("steroids");
    if (!p.usedProteinBar) options.push("protein");
    if (!p.usedMoonshine) options.push("moonshine");
    if (!p.usedRabbitsFoot) options.push("rabbitsFoot");

    if (options.length > 0) {
      const which = options[Math.floor(Math.random() * options.length)];

      if (which === "steroids") {
        const heal = randInt(10, 25);
        const before = p.currentHp;
        p.currentHp = Math.min(100, p.currentHp + heal);
        p.usedSteroids = true;
        const stats = getUserStats(discovery, p.player.userId);
        stats.tempItems += 1;

        givePointsEvent(
          epoch,
          p,
          events,
          "discovery",
          30,
          `Raider ${p.raider.raiderNumber} found steroids and healed from ${before} to ${p.currentHp} HP.`
        );
        return;
      }

      if (which === "protein") {
        const boost = randInt(5, 10);
        p.raider.attack += boost;
        p.usedProteinBar = true;
        const stats = getUserStats(discovery, p.player.userId);
        stats.tempItems += 1;

        givePointsEvent(
          epoch,
          p,
          events,
          "discovery",
          25,
          `Raider ${p.raider.raiderNumber} ate a protein bar and gained +${boost} attack.`
        );
        return;
      }

      if (which === "moonshine") {
        const boost = randInt(5, 10);
        p.raider.toughness += boost;
        p.usedMoonshine = true;
        const stats = getUserStats(discovery, p.player.userId);
        stats.tempItems += 1;

        givePointsEvent(
          epoch,
          p,
          events,
          "discovery",
          25,
          `Raider ${p.raider.raiderNumber} drank moonshine and gained +${boost} toughness.`
        );
        return;
      }

      if (which === "rabbitsFoot") {
        const boost = randInt(5, 10);
        p.raider.luck += boost;
        p.usedRabbitsFoot = true;
        const stats = getUserStats(discovery, p.player.userId);
        stats.tempItems += 1;

        givePointsEvent(
          epoch,
          p,
          events,
          "discovery",
          25,
          `Raider ${p.raider.raiderNumber} found a rabbit's foot and gained +${boost} luck.`
        );
        return;
      }
    }
  }

  // D) minor +/- stat events
  const minorOptions = [
    {
      name: "Bad meat",
      apply: () => {
        const before = p.currentHp;
        p.currentHp = Math.max(1, p.currentHp - 5);
        return `Raider ${p.raider.raiderNumber} ate bad meat and lost HP (${before} → ${p.currentHp}).`;
      },
      points: -5
    },
    {
      name: "Dirty needle",
      apply: () => {
        p.raider.toughness = Math.max(0, p.raider.toughness - 3);
        return `Raider ${p.raider.raiderNumber} was jabbed by a dirty needle and lost 3 toughness.`;
      },
      points: -5
    },
    {
      name: "Uplifting music",
      apply: () => {
        p.raider.attack += 2;
        return `Raider ${p.raider.raiderNumber} heard uplifting music and gained +2 attack.`;
      },
      points: 5
    },
    {
      name: "Lucky coin",
      apply: () => {
        p.raider.luck += 2;
        return `Raider ${p.raider.raiderNumber} found a lucky coin and gained +2 luck.`;
      },
      points: 5
    }
  ];

  const choice = minorOptions[Math.floor(Math.random() * minorOptions.length)];
  const detail = choice.apply();
  givePointsEvent(epoch, p, events, "discovery", choice.points, detail);
}

function maybeBadassEvent(
  epoch: number,
  p: Participant,
  events: BattleEvent[]
) {
  if (p.badassExpiresEpoch && epoch <= p.badassExpiresEpoch) return;

  const baseChance = 0.002;
  const luckBonus = p.raider.luck / 4000;

  const chance = clamp01(baseChance + luckBonus);

  if (Math.random() > chance) return;

  p.raider.attack += 10;
  p.raider.toughness += 10;
  p.raider.luck += 10;

  p.badassExpiresEpoch = epoch + 3;

  const pts = 50;
  const detail = `Raider ${p.raider.raiderNumber} entered BADASS mode (+10 all stats for 3 epochs).`;
  givePointsEvent(epoch, p, events, "badass", pts, detail);
}

function refreshBadassBuffs(
  epoch: number,
  participants: Participant[],
  events: BattleEvent[]
) {
  for (const p of participants) {
    if (p.badassExpiresEpoch && epoch > p.badassExpiresEpoch) {
      p.raider.attack -= 10;
      p.raider.toughness -= 10;
      p.raider.luck -= 10;
      p.badassExpiresEpoch = null;

      events.push({
        epoch,
        type: "badassEnd",
        eventDetail: `Raider ${p.raider.raiderNumber}'s BADASS mode has ended.`,
        attackerRaiderNumber: p.raider.raiderNumber,
        attackerUserId: p.player.userId,
        attackerUser: p.player.user,
        attackerNickname: p.player.nickname,
        attackerTribe: p.raider.tribe
      });
    }
  }
}

// ---------- Generic points + DBCAP event helper ----------

function givePointsEvent(
  epoch: number,
  p: Participant,
  events: BattleEvent[],
  type: string,
  points: number,
  detail: string,
  dbcapsDelta: number = 0
) {
  p.points += points;

  if (dbcapsDelta !== 0) {
    p.dbcaps = Math.max(0, p.dbcaps + dbcapsDelta);
  }

  let fullDetail = detail;
  if (dbcapsDelta > 0) {
    fullDetail += ` (+${dbcapsDelta} DBCAPs)`;
  } else if (dbcapsDelta < 0) {
    fullDetail += ` (${dbcapsDelta} DBCAPs)`;
  }

  events.push({
    epoch,
    type,
    points,
    dbcaps: dbcapsDelta || undefined,
    eventDetail: fullDetail,
    attackerRaiderNumber: p.raider.raiderNumber,
    attackerUserId: p.player.userId,
    attackerUser: p.player.user,
    attackerNickname: p.player.nickname,
    attackerTribe: p.raider.tribe
  });
}

// ---------- Epoch loop (insta-kills + normal attacks) ----------

function runTribeWarEpoch(
  participants: Participant[],
  epoch: number,
  events: BattleEvent[],
  discovery: DiscoveryState
): void {
  if (participants.filter(p => p.alive).length <= 1) return;

  const chainBase = [0.15, 0.1, 0.06, 0.03, 0.0];

  // insta-kills per epoch (game-wide)
  let instantKills = 0;
  const rInsta = Math.random();
  if (rInsta < 0.5) instantKills = 0;
  else if (rInsta < 0.85) instantKills = 1;
  else if (rInsta < 0.97) instantKills = 2;
  else instantKills = 3;

  for (let i = 0; i < instantKills; i++) {
    const stillAlive = participants.filter(p => p.alive);
    if (stillAlive.length <= 1) break;

    const killer = stillAlive[Math.floor(Math.random() * stillAlive.length)];
    const victim = pickTribeWarTarget(killer, participants);
    if (!victim || !victim.alive || victim.currentHp <= 0) continue;

    victim.currentHp = 0;
    victim.alive = false;
    killer.kills += 1;

    const instaDbcaps = randInt(150, 350);
    killer.dbcaps += instaDbcaps;

    const instaPoints = 120;
    killer.points += instaPoints;

    events.push({
      epoch,
      type: "instakill",
      attackerRaiderNumber: killer.raider.raiderNumber,
      attackerUserId: killer.player.userId,
      attackerUser: killer.player.user,
      attackerNickname: killer.player.nickname,
      attackerTribe: killer.raider.tribe,
      attackerHpAfter: killer.currentHp,

      defenderRaiderNumber: victim.raider.raiderNumber,
      defenderUserId: victim.player.userId,
      defenderUser: victim.player.user,
      defenderNickname: victim.player.nickname,
      defenderTribe: victim.raider.tribe,
      defenderHpAfter: victim.currentHp,

      points: instaPoints,
      dbcaps: instaDbcaps,
      eventDetail: `Raider ${killer.raider.raiderNumber} lands a lethal strike on Raider ${victim.raider.raiderNumber}! (+${instaDbcaps} DBCAPs)`
    });
  }

  const order = shuffle(participants.filter(p => p.alive));

  for (const attacker of order) {
    if (!attacker.alive) continue;

    maybeAdventureEvent(epoch, attacker, events);
    maybeBadassEvent(epoch, attacker, events);
    maybeDiscoveryEvent(epoch, attacker, discovery, events);

    for (let c = 0; c < chainBase.length; c++) {
      const baseChance = chainBase[c] + attacker.raider.luck / 100;
      const chance = clamp01(baseChance);

      if (Math.random() > chance) break;

      const target = pickTribeWarTarget(attacker, participants);
      if (!target) break;

      resolveAttack(epoch, attacker, target, events);

      const enemiesLeft = participants.some(
        p => p.alive && !isFriendly(attacker, p)
      );
      if (!enemiesLeft) break;
    }
  }
}

// ---------- Main runGame ----------

export function runGame(ctx: GameContext): GameOutput {
  const participants = buildParticipants(ctx);
  const events: BattleEvent[] = [];
  const EPOCHS = 10;

  assignLootToRaiders(participants, ctx.lootEnlisted, ctx.loot);

  const tribeMultipliers: TribeMultiplier = {};
  const discoveryState = buildDiscoveryState(ctx.loot);

  for (let epoch = 1; epoch <= EPOCHS; epoch++) {
    const epochEvents: BattleEvent[] = [];

    refreshBadassBuffs(epoch, participants, epochEvents);
    runGlobalEventsForEpoch(epoch, participants, tribeMultipliers, epochEvents);
    runTribeWarEpoch(participants, epoch, epochEvents, discoveryState);

    shuffleInPlace(epochEvents);
    events.push(...epochEvents);
  }

  const userStatsMap = discoveryState.userDiscoveryStats;

  const results: BattleResult[] = participants.map(p => {
    const rawBattleScore =
      p.currentHp +
      p.totalDamageDealt * 2 +
      p.kills * 100 -
      p.totalDamageTaken * 0.5;

    const battleScore = Math.max(0, rawBattleScore);
    const rawPoints = p.points;
    const points = Math.max(0, rawPoints);

    const tribeMult = tribeMultipliers[p.raider.tribe] ?? 1;
    const baseOverall = battleScore + points;
    const overallScore = baseOverall * tribeMult;

    const stats = userStatsMap.get(p.player.userId) || {
      common: 0,
      rare: 0,
      unique: 0,
      scrap: 0,
      specialCaps: 0,
      specialRecruits: 0,
      tempItems: 0
    };

    return {
      rank: 0,
      raiderNumber: p.raider.raiderNumber,
      userId: p.player.userId,
      user: p.player.user,
      nickname: p.player.nickname,
      walletId: p.player.walletId,
      tribe: p.raider.tribe,
      battleScore,
      isSpecial: p.raider.isSpecial,
      remainingHp: p.currentHp,
      totalDamageDealt: p.totalDamageDealt,
      totalDamageTaken: p.totalDamageTaken,
      kills: p.kills,
      points,
      overallScore,
      dbcaps: p.dbcaps,
      dbcapsEarned: p.dbcaps ?? 0,
      userLootCommon: stats.common,
      userLootRare: stats.rare,
      userLootUnique: stats.unique,
      userLootSpecial: stats.specialCaps + stats.specialRecruits,
      userInGameItems: stats.tempItems,
      equippedLoot: p.equippedLoot ?? undefined
    };
  });

  results.sort((a, b) => b.overallScore - a.overallScore);
  results.forEach((r, i) => {
    r.rank = i + 1;
  });

  return { results, events };
}
