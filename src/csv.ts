import * as fs from "fs";
import { parse } from "csv-parse";
import { stringify } from "csv-stringify";

export async function readCsv(filePath: string, hasHeader = false): Promise<string[][]> {
  return new Promise((resolve, reject) => {
    const rows: string[][] = [];
    fs.createReadStream(filePath)
      .pipe(parse({ relaxColumnCount: true }))
      .on("data", (row: string[]) => rows.push(row))
      .on("end", () => {
        if (hasHeader) {
          resolve(rows.slice(1)); // drop header
        } else {
          resolve(rows);
        }
      })
      .on("error", reject);
  });
}

export async function writeCsv(filePath: string, header: string[], rows: (string | number | boolean)[][]): Promise<void> {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(filePath);
    const stringifier = stringify({ header: true, columns: header });

    stringifier.on("error", reject);
    output.on("finish", () => resolve());

    stringifier.pipe(output);
    for (const row of rows) {
      stringifier.write(row);
    }
    stringifier.end();
  });
}
