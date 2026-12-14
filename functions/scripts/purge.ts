// Remove benchmarks by source and decrement their summaries.
//
//   npm run purge -- dev       # rows posted from `npm run devmode`
//   npm run purge -- fixture   # rows loaded with `npm run seed`

import { COLLECTIONS } from "../../src/shared/constants";
import type { BenchmarkDoc, BenchmarkSource } from "../../src/shared/types";
import { removeRowsTx } from "../src/core";
import { txStore } from "../src/firestoreStore";
import { adminDb } from "./admin";

const BATCH = 100;

async function main() {
  const source = process.argv[2] as BenchmarkSource | undefined;
  if (source !== "dev" && source !== "fixture") {
    console.error('Usage: npm run purge -- <dev|fixture>   ("user" rows are never purged by this script)');
    process.exit(1);
  }

  const db = adminDb();
  const query = db.collection(COLLECTIONS.benchmarks).where("source", "==", source).limit(BATCH);
  let total = 0;
  for (;;) {
    const deleted = await db.runTransaction(async (t) => {
      const snap = await t.get(query);
      const rows = snap.docs.map((d) => ({ id: d.id, data: d.data() as BenchmarkDoc }));
      return (await removeRowsTx(txStore(db, t), rows)).deleted;
    });
    total += deleted;
    if (deleted < BATCH) break;
  }
  console.log(`Purged ${total} "${source}" benchmark(s).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
