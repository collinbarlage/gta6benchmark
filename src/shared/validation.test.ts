import { describe, expect, it } from "vitest";
import { KNOWN_RUNTIME_VERSIONS, LIMITS, PORT_RUNTIMES, knownVersionsFor } from "./constants";
import { isUuid, normalizeRuntimeVersion, validateBenchmarkInput } from "./validation";

const valid = {
  port_runtime: "VODKA",
  runtime_version: " V0.7.2 ",
  launcher: "VODKA Launcher",
  gpu_model: "NVIDIA GeForce RTX 4070",
  cpu_model: "AMD Ryzen 7 7800X3D",
  ram_gb: 32,
  resolution: "1440p",
  upscaling: "DLSS",
  frame_gen: false,
  preset: "Series X",
  avg_fps: 72.44,
  one_percent_low: 51,
};

describe("frame_gen_multiplier", () => {
  it("is required when frame gen is on", () => {
    expect(validateBenchmarkInput({ ...valid, frame_gen: true }).ok).toBe(false);
    expect(validateBenchmarkInput({ ...valid, frame_gen: true, frame_gen_multiplier: null }).ok).toBe(false);
  });
  it.each([2, 3, 4])("accepts %ix", (m) => {
    const r = validateBenchmarkInput({ ...valid, frame_gen: true, frame_gen_multiplier: m });
    expect(r.ok && r.value.frame_gen_multiplier).toBe(m);
  });
  it.each([1, 5, 2.5, "2", 0])("rejects %j", (m) => {
    expect(validateBenchmarkInput({ ...valid, frame_gen: true, frame_gen_multiplier: m }).ok).toBe(false);
  });
  it("is normalized to null when frame gen is off", () => {
    const r = validateBenchmarkInput({ ...valid, frame_gen: false, frame_gen_multiplier: 4 });
    expect(r.ok && r.value.frame_gen_multiplier).toBeNull();
  });
});

describe("validateBenchmarkInput", () => {
  it("accepts and normalizes a valid payload", () => {
    const r = validateBenchmarkInput(valid);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.runtime_version).toBe("0.7.2");
      expect(r.value.avg_fps).toBe(72.4);
    }
  });

  it("strips unknown fields", () => {
    const r = validateBenchmarkInput({ ...valid, device_hash: "spoof", sample_count: 99 });
    expect(r.ok && Object.keys(r.value)).not.toContain("device_hash");
  });

  it.each([
    ["port_runtime", "Proton"],
    ["gpu_model", "My Custom GPU"],
    ["cpu_model", ""],
    ["resolution", "8K"],
    ["ram_gb", 3],
    ["ram_gb", 16.5],
    ["ram_gb", 17], // not a real installed total
    ["ram_gb", 30],
    ["ram_gb", 1024],
    ["ram_gb", "32"],
    ["avg_fps", 0],
    ["avg_fps", 1001],
    ["one_percent_low", 99], // higher than avg
    ["frame_gen", "yes"],
    ["runtime_version", "0.7.2; drop table"],
    ["runtime_version", ""],
  ])("rejects bad %s = %j", (field, value) => {
    expect(validateBenchmarkInput({ ...valid, [field]: value }).ok).toBe(false);
  });

  it.each([8, 16, 32, 64, 128])("accepts RAM size %i GB", (ram_gb) => {
    expect(validateBenchmarkInput({ ...valid, ram_gb }).ok).toBe(true);
  });

  it.each([4, 24, 48, 96, 256])("rejects RAM size %i GB outside the list", (ram_gb) => {
    expect(validateBenchmarkInput({ ...valid, ram_gb }).ok).toBe(false);
  });

  it("requires a 1% low by default (submit page and API)", () => {
    expect(validateBenchmarkInput({ ...valid, one_percent_low: null }).ok).toBe(false);
    const { one_percent_low: _, ...noLow } = valid;
    expect(validateBenchmarkInput(noLow).ok).toBe(false);
  });

  it("accepts a missing 1% low as null for imported data", () => {
    const r = validateBenchmarkInput({ ...valid, one_percent_low: null }, { allowMissingLow: true });
    expect(r.ok && r.value.one_percent_low).toBeNull();
    const { one_percent_low: _, ...noLow } = valid;
    const r2 = validateBenchmarkInput(noLow, { allowMissingLow: true });
    expect(r2.ok && r2.value.one_percent_low).toBeNull();
    // A value that is present must still be valid.
    expect(validateBenchmarkInput({ ...valid, one_percent_low: 99 }, { allowMissingLow: true }).ok).toBe(false);
  });

  it("rejects non-objects", () => {
    expect(validateBenchmarkInput(null).ok).toBe(false);
    expect(validateBenchmarkInput("x").ok).toBe(false);
  });
});

describe("helpers", () => {
  it("normalizes versions", () => {
    expect(normalizeRuntimeVersion("V1.3.1")).toBe("1.3.1");
    expect(normalizeRuntimeVersion("vodka-1")).toBe("vodka-1");
  });
  it("validates UUIDs", () => {
    expect(isUuid("3f2b8c1e-9d4a-4b7e-8c2f-1a2b3c4d5e6f")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
  });
});

describe("KNOWN_RUNTIME_VERSIONS", () => {
  it("lists only real layers, with versions already in normalized form and no duplicates", () => {
    for (const [runtime, versions] of Object.entries(KNOWN_RUNTIME_VERSIONS)) {
      expect(PORT_RUNTIMES).toContain(runtime);
      expect(new Set(versions).size).toBe(versions!.length);
      for (const v of versions!) {
        expect(normalizeRuntimeVersion(v)).toBe(v);
        expect(v.length).toBeLessThanOrEqual(LIMITS.runtimeVersionMaxLength);
        expect(v).toMatch(/^[a-z0-9][a-z0-9.+_-]*$/);
      }
    }
  });

  it("falls back to no known versions for unlisted layers", () => {
    expect(knownVersionsFor("")).toEqual([]);
    expect(knownVersionsFor("OceanDrive")).toEqual([]);
    expect(knownVersionsFor("VODKA")).toContain("0.7.3");
  });
});
