import * as path from "path";

export const DATA_DIR = path.join(__dirname, "..", "data");
export const OUTPUT_DIR = path.join(__dirname, "..", "output");

export const FILES = {
  raiders: path.join(DATA_DIR, "raiders.csv"),
  players: path.join(DATA_DIR, "players.csv"),
  loot: path.join(DATA_DIR, "loot.csv"),
  enlisted: path.join(DATA_DIR, "enlisted.csv"),
  lootEnlisted: path.join(DATA_DIR, "loot_enlisted.csv"),
  results: path.join(OUTPUT_DIR, "results.csv")
};
