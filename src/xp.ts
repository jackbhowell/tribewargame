// src/xp.ts

import * as fs from "fs";
import { BattleResult } from "./types";

// --- Simple CSV helpers (comma-separated, no quoting) ---

function parseSimpleCsv(raw: string): string[][] {
  return raw
    .trim()
    .split(/\r?\n/)
    .map(line => line.split(","));
}

function toSimpleCsv(rows: string[][]): string {
  return rows.map(r => r.join(",")).join("\n");
}

// --- XP computation from a single game result ---

export interface XpGain {
  battleXp: number;
  rankXp: number;
}

// Your rule: battle rating XP = battleScore, rank XP = points
export function computeXpGainFromResult(result: BattleResult): XpGain {
  const battleXp = Math.max(0, Math.round(result.battleScore));
  const rankXp = Math.max(0, Math.round(result.points));
  return { battleXp, rankXp };
}

// --- Level-up notification type we’ll return to main.ts ---

export interface LevelUpNotification {
  raiderNumber: number;
  xpType: "battle" | "rank";  // battle rating vs rank
  newTier: string;            // e.g. "Competent" or "Sergeant"
}

// ---- Shared helper: thresholds and per-row XP levelling ----
// thresholdsRow = row 1, from column 2 onward:
// - header[col] = tier name
// - thresholdsRow[col] = XP needed to reach that tier (per tier, not cumulative)
// We do NOT clear existing "x" marks; we only add new ones when thresholds are crossed.

interface ThresholdTier {
  name: string;
  xp: number;
  colIndex: number;
}

function buildThresholds(
  header: string[],
  thresholdsRow: string[]
): ThresholdTier[] {
  const list: ThresholdTier[] = [];
  for (let col = 2; col < header.length; col++) {
    const name = header[col];
    const xpVal = Number(thresholdsRow[col]) || 0;
    if (!name) continue;
    list.push({ name, xp: xpVal, colIndex: col });
  }
  return list;
}

/**
 * Apply XP gain for one raider row:
 * - Add gainedXp to current XP.
 * - For each tier in order:
 *   - If the raider does NOT yet have "x" in that tier column
 *     AND currentXp >= tier.xp:
 *       - Subtract tier.xp from currentXp
 *       - Mark "x" in that tier column (keep previous ones)
 *       - Record a LevelUpNotification
 *       - Keep going (multi-level possible in one go)
 * - Write back updated XP in xpColIndex.
 */
function applyXpToRow(
  row: string[],
  thresholds: ThresholdTier[],
  xpColIndex: number,
  gainedXp: number,
  raiderId: number,
  xpType: "battle" | "rank",
  notifs: LevelUpNotification[]
) {
  let currentXp = Number(row[xpColIndex]) || 0;
  currentXp += gainedXp;

  for (const tier of thresholds) {
    // Already has this tier? Skip.
    if (row[tier.colIndex] === "x") continue;

    // Not enough XP yet for this tier? Stop checking higher ones.
    if (currentXp < tier.xp) break;

    // Level up into this tier
    currentXp -= tier.xp;
    row[tier.colIndex] = "x";

    notifs.push({
      raiderNumber: raiderId,
      xpType,
      newTier: tier.name
    });
  }

  row[xpColIndex] = currentXp.toString();
}

// --- Battle Rating CSV update ---

export function updateBattleRatingCsv(results: BattleResult[]): LevelUpNotification[] {
  const path = "data/battle rating.csv"; // adjust if needed
  const levelUps: LevelUpNotification[] = [];

  if (!fs.existsSync(path)) {
    console.warn(`Battle rating file not found at ${path}, skipping update.`);
    return levelUps;
  }

  const raw = fs.readFileSync(path, "utf8");
  const rows = parseSimpleCsv(raw);
  if (rows.length < 2) return levelUps;

  const header = rows[0];
  const thresholdsRow = rows[1];

  const idxRaider = header.indexOf("Raider");
  const idxXp = header.indexOf("Current Damage XP");

  if (idxRaider === -1 || idxXp === -1) {
    console.warn("battle rating.csv missing Raider / Current Damage XP columns");
    return levelUps;
  }

  const thresholds = buildThresholds(header, thresholdsRow);

  // map raiderId -> row index
  const rowIndexByRaider = new Map<number, number>();

  for (let r = 2; r < rows.length; r++) {
    const row = rows[r];
    const raiderId = Number(row[idxRaider]);
    if (!raiderId) continue;
    rowIndexByRaider.set(raiderId, r);
  }

  // accumulate XP per raider from results
  const gainedXpByRaider = new Map<number, number>();
  for (const res of results) {
    const { battleXp } = computeXpGainFromResult(res);
    if (battleXp <= 0) continue;
    const prev = gainedXpByRaider.get(res.raiderNumber) ?? 0;
    gainedXpByRaider.set(res.raiderNumber, prev + battleXp);
  }

  // apply XP + level-ups to each raider row
  for (const [raiderId, rowIndex] of rowIndexByRaider.entries()) {
    const gain = gainedXpByRaider.get(raiderId) ?? 0;
    if (gain <= 0) continue; // no change from this game

    const row = rows[rowIndex];
    applyXpToRow(row, thresholds, idxXp, gain, raiderId, "battle", levelUps);
  }

  fs.writeFileSync(path, toSimpleCsv(rows), "utf8");
  console.log("Battle rating XP updated (non-destructive tiers).");
  return levelUps;
}

// --- Rank CSV update ---

export function updateRankCsv(results: BattleResult[]): LevelUpNotification[] {
  const path = "data/rank.csv"; // adjust if needed
  const levelUps: LevelUpNotification[] = [];

  if (!fs.existsSync(path)) {
    console.warn(`Rank file not found at ${path}, skipping update.`);
    return levelUps;
  }

  const raw = fs.readFileSync(path, "utf8");
  const rows = parseSimpleCsv(raw);
  if (rows.length < 2) return levelUps;

  const header = rows[0];
  const thresholdsRow = rows[1];

  const idxRaider = header.indexOf("Raider");
  const idxXp = header.indexOf("Current Event XP");

  if (idxRaider === -1 || idxXp === -1) {
    console.warn("rank.csv missing Raider / Current Event XP columns");
    return levelUps;
  }

  const thresholds = buildThresholds(header, thresholdsRow);

  const rowIndexByRaider = new Map<number, number>();

  for (let r = 2; r < rows.length; r++) {
    const row = rows[r];
    const raiderId = Number(row[idxRaider]);
    if (!raiderId) continue;
    rowIndexByRaider.set(raiderId, r);
  }

  // accumulate XP per raider from results
  const gainedXpByRaider = new Map<number, number>();
  for (const res of results) {
    const { rankXp } = computeXpGainFromResult(res);
    if (rankXp <= 0) continue;
    const prev = gainedXpByRaider.get(res.raiderNumber) ?? 0;
    gainedXpByRaider.set(res.raiderNumber, prev + rankXp);
  }

  // apply XP + level-ups
  for (const [raiderId, rowIndex] of rowIndexByRaider.entries()) {
    const gain = gainedXpByRaider.get(raiderId) ?? 0;
    if (gain <= 0) continue;

    const row = rows[rowIndex];
    applyXpToRow(row, thresholds, idxXp, gain, raiderId, "rank", levelUps);
  }

  fs.writeFileSync(path, toSimpleCsv(rows), "utf8");
  console.log("Rank XP updated (non-destructive tiers).");
  return levelUps;
}
