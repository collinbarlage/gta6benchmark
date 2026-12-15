// Load fixture benchmarks through the same transaction logic as submitBenchmark,
// so summaries stay consistent. Rows are tagged source: "fixture" and can be
// removed later with `npm run purge -- fixture`.
//
//   npm run seed -- ../fixtures/sample.json

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateBenchmarkInput } from "../../src/shared/validation";
import { submitBenchmarkTx } from "../src/core";
import { makeRunTx } from "../src/firestoreStore";
import { adminDb } from "./admin";

async function main() {
  const file = process.argv[2];
  if (!file) {
    console.error("Usage: npm run seed -- <path/to/fixtures.json>");
    process.exit(1);
  }
  const rows = JSON.parse(readFileSync(resolve(process.cwd(), file), "utf8")) as Array<Record<string, unknown>>;
  if (!Array.isArray(rows)) throw new Error("Fixture file must be a JSON array.");

  // Validate everything before touching the database.
  const parsed = rows.map((row, i) => {
    // Imported data may lack a 1% low; user submissions (the API) still require one.
    const r = validateBenchmarkInput(row, { allowMissingLow: true });
    if (!r.ok) throw new Error(`Row ${i}: ${r.errors.join(" ")}`);
    const token = typeof row.device_token === "string" ? row.device_token : `fixture-device-${i}`;
    return { input: r.value, deviceHash: `fixture-${createHash("sha256").update(token).digest("hex").slice(0, 40)}` };
  });

  const runTx = makeRunTx(adminDb());
  let created = 0;
  let updated = 0;
  for (const p of parsed) {
    const res = await runTx((tx) =>
      submitBenchmarkTx(tx, { ...p, ipHash: null, now: new Date(), skipRateLimit: true, source: "fixture" }),
    );
    if (res.updated) updated++;
    else created++;
  }
  console.log(`Seeded ${parsed.length} row(s): ${created} new, ${updated} replaced.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
