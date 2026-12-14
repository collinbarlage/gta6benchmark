import { describe, expect, it } from "vitest";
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
    ["avg_fps", 0],
    ["avg_fps", 1001],
    ["one_percent_low", 99], // higher than avg
    ["frame_gen", "yes"],
    ["runtime_version", "0.7.2; drop table"],
    ["runtime_version", ""],
  ])("rejects bad %s = %j", (field, value) => {
    expect(validateBenchmarkInput({ ...valid, [field]: value }).ok).toBe(false);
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
