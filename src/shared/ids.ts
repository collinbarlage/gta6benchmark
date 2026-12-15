import type { PortRuntime, Resolution } from "./constants";

/** Lowercase, collapse anything that isn't [a-z0-9] into single dashes. Safe for Firestore doc IDs. */
export function sanitizeIdPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function benchmarkDocId(
  deviceHash: string,
  portRuntime: PortRuntime,
  runtimeVersion: string,
  resolution: Resolution,
): string {
  return [deviceHash, sanitizeIdPart(portRuntime), sanitizeIdPart(runtimeVersion), sanitizeIdPart(resolution)].join("_");
}

export function summaryDocId(portRuntime: PortRuntime, gpuModel: string, resolution: Resolution): string {
  return [sanitizeIdPart(portRuntime), sanitizeIdPart(gpuModel), sanitizeIdPart(resolution)].join("_");
}

export function hwSummaryDocId(
  portRuntime: PortRuntime,
  gpuModel: string,
  cpuModel: string,
  ramGb: number,
  resolution: Resolution,
): string {
  return [
    sanitizeIdPart(portRuntime),
    sanitizeIdPart(gpuModel),
    sanitizeIdPart(cpuModel),
    `${ramGb}gb`,
    sanitizeIdPart(resolution),
  ].join("_");
}
