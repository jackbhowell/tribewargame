// src/main.ts

import * as fs from "fs";
import { FILES, OUTPUT_DIR } from "./config";
import { writeCsv } from "./csv";
import {
  loadRaiders,
  loadPlayers,
  loadLoot,
  loadEnlisted,
  loadLootEnlisted
} from "./loader";
import { runGame } from "./game";
import { BattleResult, BattleEvent } from "./types";
import {
  updateBattleRatingCsv,
  updateRankCsv,
  LevelUpNotification
} from "./xp";

async function ensureOutputDir() {
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }
}

async function main() {
  console.log("=== Tribe War Game Engine ===");

  await ensureOutputDir();

  console.log("Loading data...");
  const [raiders, players, loot, enlisted, lootEnlisted] = await Promise.all([
    loadRaiders(),
    loadPlayers(),
    loadLoot(),
    loadEnlisted(),
    loadLootEnlisted()
  ]);

  console.log(`Raiders:   ${raiders.length}`);
  console.log(`Players:   ${players.length}`);
  console.log(`Loot:      ${loot.length}`);
  console.log(`Enlisted:  ${enlisted.length}`);
  console.log(`LootOwned: ${lootEnlisted.length}`);

  console.log("Running game simulation...");
  const { results, events } = runGame({
    raiders,
    players,
    enlisted,
    lootEnlisted,
    loot
  });

  console.log(`Results:   ${results.length}`);
  
  // === XP / LEVEL-UP PROCESSING (before writing CSVs) ===
  const battleLevelUps = updateBattleRatingCsv(results);
  const rankLevelUps = updateRankCsv(results);

  const levelUps: LevelUpNotification[] = [
    ...battleLevelUps,
    ...rankLevelUps
  ];

  // small helper for random int in this file
  function randInt(min: number, max: number): number {
    return Math.floor(min + Math.random() * (max - min + 1));
  }

  // Precompute max epoch, used as fallback
// Precompute max epoch, used as fallback
const maxEpochSeen = events.reduce(
  (max, ev) => Math.max(max, ev.epoch ?? 0),
  1
);

for (const lu of levelUps) {
  const r = results.find(res => res.raiderNumber === lu.raiderNumber);
  if (!r) continue;

  const detail =
    lu.xpType === "battle"
      ? `Raider ${r.raiderNumber} increased Battle Rating to ${lu.newTier}.`
      : `Raider ${r.raiderNumber} increased Rank to ${lu.newTier}.`;

  const levelUpEvent: BattleEvent = {
    epoch: 0, // filled below
    type:
      lu.xpType === "battle"
        ? "battleRatingLevelUp"
        : "rankLevelUp",
    attackerRaiderNumber: r.raiderNumber,
    attackerUserId: r.userId,
    attackerUser: r.user,
    attackerNickname: r.nickname,
    attackerTribe: r.tribe,
    points: 0,
    eventDetail: detail
  };

  // find all events involving this raider
  const indices: number[] = [];
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (
      ev.attackerRaiderNumber === r.raiderNumber ||
      ev.defenderRaiderNumber === r.raiderNumber
    ) {
      indices.push(i);
    }
  }

  if (indices.length > 0) {
    // pick a spot in the last ~70% of the raider's activity timeline
    const startIdx = Math.floor(indices.length * 0.3);
    const slice = indices.slice(startIdx);

    const choice = slice[Math.floor(Math.random() * slice.length)];
    const baseEvent = events[choice];

    levelUpEvent.epoch = baseEvent.epoch ?? maxEpochSeen;

    // insert directly after that event
    events.splice(choice + 1, 0, levelUpEvent);
  } else {
    // no events? push at end as fallback
    levelUpEvent.epoch = maxEpochSeen;
    events.push(levelUpEvent);
  }
}

  console.log(`Writing results to ${FILES.results}...`);

function parseSimpleCsv(raw: string): string[][] {
  return raw
    .trim()
    .split(/\r?\n/)
    .map(line => line.split(","));
}

function toSimpleCsv(rows: string[][]): string {
  return rows.map(r => r.join(",")).join("\n");
}

  // === RESULTS CSV (no decimals) ===
  const header = [
    "Rank",
    "RaiderNumber",
    "UserId",
    "User",
    "Nickname",
    "WalletId",
    "Tribe",
    "BattleScore",
    "IsSpecial",
    "RemainingHp",
    "TotalDamageDealt",
    "TotalDamageTaken",
    "Kills",
    "Points",
    "OverallScore",
    "Dbcaps",
    "UserLootCommon",
    "UserLootRare",
    "UserLootUnique",
    "UserLootSpecial",
    "UserInGameItems",
    "EquippedLootId",
    "EquippedLootName",
    "EquippedLootType",
    "EquippedLootRank",
    "EquippedLootDamage",
    "EquippedLootDefense",
    "EquippedLootLuck"
  ];

  const rows = results.map((r: BattleResult) => [
    r.rank,
    r.raiderNumber,
    r.userId,
    r.user,
    r.nickname,
    r.walletId,
    r.tribe,
    Math.round(r.battleScore),          // no decimals
    r.isSpecial ? "x" : "",
    Math.round(r.remainingHp),
    Math.round(r.totalDamageDealt),
    Math.round(r.totalDamageTaken),
    Math.round(r.kills),
    Math.round(r.points),
    Math.round(r.overallScore),
    Math.round(r.dbcaps),
    Math.round(r.userLootCommon),
    Math.round(r.userLootRare),
    Math.round(r.userLootUnique),
    Math.round(r.userLootSpecial),
    Math.round(r.userInGameItems),
    r.equippedLoot?.lootId ?? "",
    r.equippedLoot?.lootName ?? "",
    r.equippedLoot?.itemType ?? "",
    r.equippedLoot?.rank ?? "",
    r.equippedLoot?.bonusDamage ?? "",
    r.equippedLoot?.bonusDefense ?? "",
    r.equippedLoot?.bonusLuck ?? ""
  ]);

  await writeCsv(FILES.results, header, rows);

  // === EVENTS CSV (no decimals) ===
  const eventsPath = FILES.results.replace("results.csv", "events.csv");

  const eventsHeader = [
    "Epoch",
    "EventType",
    "AttackerRaider",
    "AttackerUserId",
    "AttackerUser",
    "AttackerNickname",
    "AttackerTribe",
    "DefenderRaider",
    "DefenderUserId",
    "DefenderUser",
    "DefenderNickname",
    "DefenderTribe",
    "AttackKind",
    "WasCritical",
    "Blocked",
    "DamageBeforeDefense",
    "DamageAfterDefense",
    "AttackerHpAfter",
    "DefenderHpAfter",
    "DefenderEliminated",
    "Points",
    "EventDetail"
  ];

  const eventRows = events.map((ev: BattleEvent) => [
    ev.epoch,
    ev.type,
    ev.attackerRaiderNumber ?? "",
    ev.attackerUserId ?? "",
    ev.attackerUser ?? "",
    ev.attackerNickname ?? "",
    ev.attackerTribe ?? "",
    ev.defenderRaiderNumber ?? "",
    ev.defenderUserId ?? "",
    ev.defenderUser ?? "",
    ev.defenderNickname ?? "",
    ev.defenderTribe ?? "",
    ev.attackKind ?? "",
    ev.wasCritical ? "yes" : "",
    ev.blocked ? "yes" : "",
    ev.damageBeforeDefense != null ? Math.round(ev.damageBeforeDefense) : "",
    ev.damageAfterDefense != null ? Math.round(ev.damageAfterDefense) : "",
    ev.attackerHpAfter != null ? Math.round(ev.attackerHpAfter) : "",
    ev.defenderHpAfter != null ? Math.round(ev.defenderHpAfter) : "",
    ev.defenderHpAfter === 0 && ev.type !== "miss" ? "injured" : "",
    ev.points != null ? Math.round(ev.points) : "",
    ev.eventDetail ?? ""
  ]);

  await writeCsv(eventsPath, eventsHeader, eventRows);
  console.log(`Events written to ${eventsPath}`);

  // === TRIBE SUMMARY (final game) ===

  // custom tribe order
  const TRIBE_ORDER: Record<string, number> = {
    "Dreadlanders": 1,
    "Ethereals": 2,
    "Gas Snakes": 3,
    "Midnight Marauders": 4,
    "Steel Sentinels": 5,
    "Lone Wanderers": 6
  };

  const tribeStats = new Map<
    string,
    {
      raiders: number;
      totalBattleScore: number;
      totalPoints: number;
      totalOverallScore: number;
      injured: number;

      specials: number;
      lootCommon: number;
      lootRare: number;
      lootUnique: number;
      lootSpecial: number;
      inGameItems: number;

      badassEvents: number;
      critAttacks: number;
      globalModifierPercent: number;
    }
  >();

  // accumulate stats from results
  for (const r of results) {
    const tribe = r.tribe || "Unknown";

    let t = tribeStats.get(tribe);
    if (!t) {
      t = {
        raiders: 0,
        totalBattleScore: 0,
        totalPoints: 0,
        totalOverallScore: 0,
        injured: 0,

        specials: 0,
        lootCommon: 0,
        lootRare: 0,
        lootUnique: 0,
        lootSpecial: 0,
        inGameItems: 0,

        badassEvents: 0,
        critAttacks: 0,
        globalModifierPercent: 0
      };
      tribeStats.set(tribe, t);
    }

    t.raiders++;
    t.totalBattleScore += r.battleScore;
    t.totalPoints += r.points;
    t.totalOverallScore += r.overallScore;
    if (r.remainingHp <= 0) t.injured++;

    if (r.isSpecial) t.specials++;

    t.lootCommon += r.userLootCommon;
    t.lootRare += r.userLootRare;
    t.lootUnique += r.userLootUnique;
    t.lootSpecial += r.userLootSpecial;
    t.inGameItems += r.userInGameItems;
  }

  // add global events, badass, crits
  for (const ev of events) {
    const tribe = ev.attackerTribe || ev.defenderTribe || "";
    if (!tribe) continue;

    const t = tribeStats.get(tribe);
    if (!t) continue;

    if (ev.type === "badass") t.badassEvents++;
    if (ev.type === "attack" && ev.wasCritical) t.critAttacks++;
    if (ev.type === "global" && typeof ev.points === "number") {
      t.globalModifierPercent += ev.points;
    }
  }

  // build final rows (with normalised scoring)
  const tribeRowsRaw = Array.from(tribeStats.entries()).map(([tribe, t]) => {
    const avgOverallRaw = t.raiders ? t.totalOverallScore / t.raiders : 0;
    const injuredPct = t.raiders ? (t.injured / t.raiders) * 100 : 0;

    // NORMALISE: treat every tribe as if it had 60 raiders performing at this average
    const normalisedBase = avgOverallRaw * 60;

    // Lone Wanderers get a small extra boost, not a crazy one
    const loneHandicap = tribe === "Lone Wanderers" ? 1.1 : 1.0;

    // specials give +5% each
    const specialsMult = 1 + 0.05 * t.specials;

    // global events modifier (already stored as a sum of percents)
    const globalMult = 1 + t.globalModifierPercent / 100;

    // survival penalty: up to -10% if 100% of the tribe are injured
    const survivalMultiplier = 1 - (injuredPct / 100) * 0.1;

  const epochScore = finalScoreByTribe.get(tribe) ?? 0;

  return {
    tribe,
    finalScore: epochScore,  // <-- use epoch cumulative as tribe final

    raiders: t.raiders,
    totalBattleScore: Math.round(t.totalBattleScore),
    totalPoints: Math.round(t.totalPoints),
    totalOverallScore: Math.round(t.totalOverallScore),
    avgOverall: Math.round(avgOverallRaw),
    injured: t.injured,
    injuredPct: Math.round(injuredPct),
    specials: t.specials,
    lootCommon: t.lootCommon,
    lootRare: t.lootRare,
    lootUnique: t.lootUnique,
    lootSpecial: t.lootSpecial,
    inGameItems: t.inGameItems,
    badassEvents: t.badassEvents,
    critAttacks: t.critAttacks,
    globalModifierPercent: Math.round(t.globalModifierPercent),

    // you can still keep these *descriptive* multipliers if you like, or drop them:
    loneHandicap: tribe === "Lone Wanderers" ? "1.10" : "1.00",
    specialsMult: (1 + 0.05 * t.specials).toFixed(2),

    place: 0
  };
});

  // assign finishing positions based on finalScore
  const sortedByScore = [...tribeRowsRaw].sort((a, b) => b.finalScore - a.finalScore);
  sortedByScore.forEach((row, index) => {
    row.place = index + 1;
  });

  // reorder by custom tribe order for display
  const tribeRowsOrdered = sortedByScore.sort(
    (a, b) => TRIBE_ORDER[a.tribe] - TRIBE_ORDER[b.tribe]
  );

  // CSV output
  const tribeHeader = [
    "Tribe",
    "Place",
    "Raiders",
    "TotalBattleScore",
    "TotalPoints",
    "TotalOverallScore",
    "AverageOverallScore",
    "InjuredRaiders",
    "InjuredPercent",
    "Specials",
    "LootCommon",
    "LootRare",
    "LootUnique",
    "LootSpecial",
    "InGameItems",
    "BadassEvents",
    "CritAttacks",
    "GlobalModifierPercent",
    "LoneWandererHandicap",
    "SpecialsMultiplier",
    "TribeFinalScore"
  ];

  const tribeRows = tribeRowsOrdered.map(row => [
    row.tribe,
    row.place,
    row.raiders,
    row.totalBattleScore,
    row.totalPoints,
    row.totalOverallScore,
    row.avgOverall,
    row.injured,
    row.injuredPct,
    row.specials,
    row.lootCommon,
    row.lootRare,
    row.lootUnique,
    row.lootSpecial,
    row.inGameItems,
    row.badassEvents,
    row.critAttacks,
    row.globalModifierPercent,
    row.loneHandicap,
    row.specialsMult,
    Math.round(row.finalScore)
  ]);

  const tribePath = FILES.results.replace("results.csv", "tribe_results.csv");
  await writeCsv(tribePath, tribeHeader, tribeRows);
  console.log(`Tribe summary written to ${tribePath}`);

  // === TRIBE PROGRESSION BY EPOCH ===

  const TRIBE_ORDER_LIST = [
    "Dreadlanders",
    "Ethereals",
    "Gas Snakes",
    "Midnight Marauders",
    "Steel Sentinels",
    "Lone Wanderers"
  ];

  function tribeOrderIndex(tribe: string): number {
    const idx = TRIBE_ORDER_LIST.indexOf(tribe);
    return idx === -1 ? 999 : idx;
  }

  type EpochKey = string; // `${epoch}|${tribe}`

  const epochTribeStats = new Map<
    EpochKey,
    {
      epoch: number;
      tribe: string;
      points: number;
      damageDealt: number;
      kills: number;
      crits: number;
      badassEvents: number;
      discoveryEvents: number;
      globalPercent: number;
    }
  >();

  function getEpochTribeBucket(epoch: number, tribe: string) {
    const key = `${epoch}|${tribe}`;
    let b = epochTribeStats.get(key);
    if (!b) {
      b = {
        epoch,
        tribe,
        points: 0,
        damageDealt: 0,
        kills: 0,
        crits: 0,
        badassEvents: 0,
        discoveryEvents: 0,
        globalPercent: 0
      };
      epochTribeStats.set(key, b);
    }
    return b;
  }

  const ALL_TRIBES = [
    "Dreadlanders",
    "Ethereals",
    "Gas Snakes",
    "Midnight Marauders",
    "Steel Sentinels",
    "Lone Wanderers"
  ];

  // aggregate per-epoch / per-tribe stats from events
  for (const ev of events) {
    const epochVal = ev.epoch ?? 0;
    const tribe = ev.attackerTribe || ev.defenderTribe || "";
    if (!tribe || !epochVal) continue;

    const bucket = getEpochTribeBucket(epochVal, tribe);

    if (typeof ev.points === "number") {
      bucket.points += ev.points;
    }

    if (ev.type === "attack") {
      if (typeof ev.damageAfterDefense === "number") {
        bucket.damageDealt += ev.damageAfterDefense;
      }
      if (ev.defenderHpAfter === 0) {
        bucket.kills += 1;
      }
      if (ev.wasCritical) {
        bucket.crits += 1;
      }
    }

    if (ev.type === "badass") {
      bucket.badassEvents += 1;
    }

    if (ev.type === "discovery") {
      bucket.discoveryEvents += 1;
    }

    if (ev.type === "global" && typeof ev.points === "number") {
      bucket.globalPercent += ev.points;
    }
  }

  // ensure every epoch has all tribes present with at least a zero row
  const maxEpoch = events.reduce(
    (max, ev) => Math.max(max, ev.epoch ?? 0),
    0
  );

  for (let e = 1; e <= maxEpoch; e++) {
    for (const tribe of ALL_TRIBES) {
      const key = `${e}|${tribe}`;
      if (!epochTribeStats.has(key)) {
        epochTribeStats.set(key, {
          epoch: e,
          tribe,
          points: 0,
          damageDealt: 0,
          kills: 0,
          crits: 0,
          badassEvents: 0,
          discoveryEvents: 0,
          globalPercent: 0
        });
      }
    }
  }

  // sorted list of epoch buckets
  const epochBuckets = Array.from(epochTribeStats.values()).sort((a, b) => {
    if (a.epoch !== b.epoch) return a.epoch - b.epoch;
    return tribeOrderIndex(a.tribe) - tribeOrderIndex(b.tribe);
  });

  // running cumulative adjusted points per tribe
  const cumulativeByTribe = new Map<string, number>();

  // enriched rows with handicap + adjusted + cumulative + position
  const enriched: {
    epoch: number;
    tribe: string;
    points: number;
    adjustedPoints: number;
    cumulativeAdjusted: number;
    damageDealt: number;
    kills: number;
    crits: number;
    badassEvents: number;
    discoveryEvents: number;
    globalPercent: number;
    handicap: number;
    position: number;
  }[] = [];

  // first pass: compute adjusted + cumulative
  for (const b of epochBuckets) {
    const tribeName = (b.tribe || "").trim().toLowerCase();
    const handicap = tribeName === "lone wanderers" ? 1.5 : 1.0;
    const adjusted = b.points * handicap;

    const prevCum = cumulativeByTribe.get(b.tribe) ?? 0;
    const newCum = prevCum + adjusted;
    cumulativeByTribe.set(b.tribe, newCum);

    enriched.push({
      epoch: b.epoch,
      tribe: b.tribe,
      points: b.points,
      adjustedPoints: adjusted,
      cumulativeAdjusted: newCum,
      damageDealt: b.damageDealt,
      kills: b.kills,
      crits: b.crits,
      badassEvents: b.badassEvents,
      discoveryEvents: b.discoveryEvents,
      globalPercent: b.globalPercent,
      handicap,
      position: 0 // will fill next
    });
  }

  // second pass: assign positions per epoch based on cumulativeAdjusted
  const epochsSet = new Set(enriched.map(r => r.epoch));
  for (const e of epochsSet) {
    const slice = enriched.filter(r => r.epoch === e);
    const byScore = [...slice].sort(
      (a, b) => b.cumulativeAdjusted - a.cumulativeAdjusted
    );
    byScore.forEach((row, idx) => {
      row.position = idx + 1;
    });
  }

  // === derive final cumulative score per tribe from epoch data ===
const finalScoreByTribe = new Map<string, number>();

for (const row of enriched) {
  const prev = finalScoreByTribe.get(row.tribe);
  // keep the value from the latest epoch we’ve seen
  if (prev === undefined) {
    finalScoreByTribe.set(row.tribe, row.cumulativeAdjusted);
  } else {
    // enriched is not guaranteed to be sorted yet, so compare epochs
    // (we could also track epoch separately in a second map, but easier is:
    // overwrite if this epoch is later than any we’ve processed so far)
    // We'll store "epoch|score" as a tuple if you want to be pedantic, but
    // since we iterate all rows anyway, we can just overwrite as we go *after*
    // enriched has been sorted by epoch.
    finalScoreByTribe.set(row.tribe, row.cumulativeAdjusted);
  }
}

  const epochHeader = [
    "Epoch",
    "Tribe",
    "PointsThisEpoch",
    "AdjustedPointsThisEpoch",
    "CumulativeAdjustedPoints",
    "CumulativePosition",
    "DamageDealtThisEpoch",
    "KillsThisEpoch",
    "CritsThisEpoch",
    "BadassEventsThisEpoch",
    "DiscoveryEventsThisEpoch",
    "GlobalModifierPercentThisEpoch",
    "LoneWandererHandicap"
  ];

  const epochRows = enriched
    .sort((a, b) => {
      if (a.epoch !== b.epoch) return a.epoch - b.epoch;
      return tribeOrderIndex(a.tribe) - tribeOrderIndex(b.tribe);
    })
    .map(r => [
      r.epoch,
      r.tribe,
      Math.round(r.points),
      Math.round(r.adjustedPoints),
      Math.round(r.cumulativeAdjusted),
      r.position,
      Math.round(r.damageDealt),
      r.kills,
      r.crits,
      r.badassEvents,
      r.discoveryEvents,
      Math.round(r.globalPercent),
      r.handicap.toFixed(2)
    ]);

  const epochPath = FILES.results.replace(
    "results.csv",
    "tribe_results_by_epoch.csv"
  );
  await writeCsv(epochPath, epochHeader, epochRows);
  console.log(`Tribe epoch summary written to ${epochPath}`);

  console.log("Done. ✅");
}

function computeXpGainFromResult(r: BattleResult) {
  // Your rule: battle rating XP = battleScore, rank XP = points
  const battleXp = Math.max(0, Math.round(r.battleScore));
  const rankXp = Math.max(0, Math.round(r.points));
  return { battleXp, rankXp };
}

main().catch(err => {
  console.error("Error running game:", err);
  process.exit(1);
});
