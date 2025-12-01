// src/types.ts

export interface Raider {
  raiderNumber: number;   // A
  tribe: string;          // B
  battleRating: string;   // 👈 MUST be here (C)
  rank: string;           // 👈 MUST be here (D)
  isSpecial: boolean;     // E
  hitpoints: number;      // F
  attack: number;         // G
  toughness: number;      // H
  luck: number;           // I
}

export interface Player {
  user: string;           // Column A (Discord name)
  userId: string;         // Column B (Discord ID)
  nickname: string;       // Column C
  walletId: string;       // Column D
  twitter: string;        // Column E
}

export interface Loot {
  lootId: number;         // A
  lootName: string;       // B
  rarity: string;         // C
  itemType: string;       // D
  rank: number;           // E
  bonusDamage: number;    // F
  bonusDefense: number;   // G
  bonusLuck: number;      // H
}

export interface Enlisted {
  raiderNumber: number;   // Column A
  userId: string;         // Column B (Discord ID)
}

export interface LootEnlisted {
  userId: string;         // Column A (Discord ID)
  lootId: number;         // Column B
  quantity: number;       // Column C
}

export interface BattleResult {
  rank: number;
  raiderNumber: number;
  userId: string;
  user: string;
  nickname: string;
  walletId: string;
  tribe: string;
  battleScore: number;
  isSpecial: boolean;
  remainingHp: number;
  totalDamageDealt: number;
  totalDamageTaken: number;
  kills: number;
  points: number;          // non-battle points (discovery, adventure, badass, etc)
  overallScore: number;    // (battleScore + points) * tribeMultiplier
  dbcaps: number;
  dbcapsEarned: number;

  // per-user loot summary
  userLootCommon: number;
  userLootRare: number;
  userLootUnique: number;
  userLootSpecial: number;    // caps + recruits combined
  userInGameItems: number;    // temp items (steroids, protein bar, etc)

  equippedLoot?: Loot;
}

export type AttackKind = "soft" | "medium" | "hard";

export type BattleEventType = "attack" | "miss" | "blocked" | "noAttack";

export interface BattleEvent {
  epoch: number;
  type: string; // "attack" | "miss" | "discovery" | "adventure" | "badass" | "global"

  // existing fields...
  attackerRaiderNumber?: number;
  attackerUserId?: string;
  attackerUser?: string;
  attackerNickname?: string;
  attackerTribe?: string;
  attackerHpAfter?: number;

  defenderRaiderNumber?: number;
  defenderUserId?: string;
  defenderUser?: string;
  defenderNickname?: string;
  defenderTribe?: string;
  defenderHpAfter?: number;

  attackKind?: AttackKind;
  wasCritical?: boolean;
  blocked?: boolean;
  damageBeforeDefense?: number;
  damageAfterDefense?: number;

  points?: number;
  dbcaps?: number;
  eventDetail?: string; 
}

export interface GameContext {
  raiders: Raider[];
  players: Player[];
  enlisted: Enlisted[];
  lootEnlisted: LootEnlisted[];
  loot: Loot[];
}

export interface GameOutput {
  results: BattleResult[];
  events: BattleEvent[];
}
