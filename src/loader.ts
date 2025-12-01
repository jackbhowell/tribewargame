import { readCsv } from "./csv";
import { FILES } from "./config";
import { Raider, Player, Loot, Enlisted, LootEnlisted } from "./types";

function toNumberOrZero(value: string | undefined): number {
  if (!value) return 0;
  const n = Number(value.trim());
  return Number.isFinite(n) ? n : 0;
}

export async function loadRaiders(): Promise<Raider[]> {
  // true = file has a header row now
  const rows = await readCsv(FILES.raiders, true);

  return rows
    .filter(row => row[0]?.trim() !== "")
    .map(row => ({
      raiderNumber: toNumberOrZero(row[0]),      // Raider
      tribe: (row[1] ?? "").trim(),             // Tribe
      battleRating: (row[2] ?? "").trim(),       // Battle Rating
      rank: (row[3] ?? "").trim(),               // Rank
      isSpecial: (row[4] ?? "").trim().toLowerCase() === "x",
      hitpoints: toNumberOrZero(row[5]) || 100,
      // Final stats from the last three columns
      attack: toNumberOrZero(row[18]),
      toughness: toNumberOrZero(row[19]),
      luck: toNumberOrZero(row[20])
    }));
}

export async function loadPlayers(): Promise<Player[]> {
  const rows = await readCsv(FILES.players, false); // assuming no header row
  return rows
    .filter(row => row.length >= 5 && row[1]?.trim() !== "")
    .map(row => ({
      user: row[0]?.trim() ?? "",
      userId: row[1]?.trim() ?? "",
      nickname: row[2]?.trim() ?? "",
      walletId: row[3]?.trim() ?? "",
      twitter: row[4]?.trim() ?? ""
    }));
}

export async function loadLoot(): Promise<Loot[]> {
  const rows = await readCsv(FILES.loot, false);

  return rows
    .filter(row => row.length >= 8 && row[0]?.trim() !== "")
    .map(row => ({
      lootId: toNumberOrZero(row[0]),
      lootName: row[1]?.trim() ?? "",
      rarity: row[2]?.trim() ?? "",
      itemType: row[3]?.trim() ?? "",
      rank: toNumberOrZero(row[4]),
      bonusDamage: toNumberOrZero(row[5]),
      bonusDefense: toNumberOrZero(row[6]),
      bonusLuck: toNumberOrZero(row[7])
    }));
}

export async function loadEnlisted(): Promise<Enlisted[]> {
  const rows = await readCsv(FILES.enlisted, true); // this one HAS a title row
  return rows
    .filter(row => row.length >= 2 && row[0]?.trim() !== "")
    .map(row => ({
      raiderNumber: toNumberOrZero(row[0]),
      userId: row[1]?.trim() ?? ""
    }));
}

export async function loadLootEnlisted(): Promise<LootEnlisted[]> {
  const rows = await readCsv(FILES.lootEnlisted, true); // this one HAS a title row
  return rows
    .filter(row => row.length >= 3 && row[0]?.trim() !== "")
    .map(row => ({
      userId: row[0]?.trim() ?? "",
      lootId: toNumberOrZero(row[1]),
      quantity: toNumberOrZero(row[2])
    }));
}
