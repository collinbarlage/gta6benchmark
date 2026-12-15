import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { validateBenchmarkInput } from "./validation";

// `npm run seed` validates every row before writing anything, so a stale fixture
// fails the whole seed. Catch that here instead.
const FIXTURES = ["sample.json", "init.json"];

describe.each(FIXTURES)("fixtures/%s", (name) => {
  const rows = JSON.parse(readFileSync(resolve(__dirname, "../../fixtures", name), "utf8")) as Array<Record<string, unknown>>;

  it("is a non-empty array", () => {
    expect(Array.isArray(rows)).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
  });

  it("passes the submit validator on every row", () => {
    const failures = rows.flatMap((row, i) => {
      const r = validateBenchmarkInput(row, { allowMissingLow: true }); // same options as `npm run seed`
      return r.ok ? [] : [`row ${i} (${String(row.device_token)}): ${r.errors.join(" ")}`];
    });
    expect(failures).toEqual([]);
  });

  it("has unique device_token + layer + version + resolution keys, so seeding never overwrites a row", () => {
    const keys = rows.map((r) => [r.device_token, r.port_runtime, r.runtime_version, r.resolution].join("|"));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
