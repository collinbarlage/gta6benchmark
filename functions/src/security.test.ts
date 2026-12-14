import { describe, expect, it } from "vitest";
import { getClientIp, hmac, verifyTurnstile } from "./security";

describe("hmac", () => {
  it("is deterministic and pepper-dependent", () => {
    expect(hmac("p", "x")).toBe(hmac("p", "x"));
    expect(hmac("p", "x")).not.toBe(hmac("q", "x"));
    expect(hmac("p", "x")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("getClientIp", () => {
  const h = (m: Record<string, string>) => (k: string) => m[k];
  it("prefers cf-connecting-ip", () => {
    expect(getClientIp(h({ "cf-connecting-ip": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }))).toBe("1.1.1.1");
  });
  it("falls back to the first x-forwarded-for hop", () => {
    expect(getClientIp(h({ "x-forwarded-for": "2.2.2.2, 10.0.0.1" }))).toBe("2.2.2.2");
  });
  it("falls back to req.ip, then null", () => {
    expect(getClientIp(h({}), "3.3.3.3")).toBe("3.3.3.3");
    expect(getClientIp(h({}))).toBeNull();
  });
});

describe("verifyTurnstile", () => {
  const fakeFetch = (json: unknown, capture?: { body?: string }) =>
    (async (_url: unknown, init?: RequestInit) => {
      if (capture) capture.body = String(init?.body);
      return new Response(JSON.stringify(json));
    }) as typeof fetch;

  it("passes secret, token and remoteip to siteverify", async () => {
    const cap: { body?: string } = {};
    const r = await verifyTurnstile("sec", "tok", "1.2.3.4", fakeFetch({ success: true }, cap));
    expect(r.success).toBe(true);
    const params = new URLSearchParams(cap.body);
    expect(params.get("secret")).toBe("sec");
    expect(params.get("response")).toBe("tok");
    expect(params.get("remoteip")).toBe("1.2.3.4");
  });

  it("fails on a rejected token", async () => {
    const r = await verifyTurnstile("sec", "tok", null, fakeFetch({ success: false, "error-codes": ["invalid-input-response"] }));
    expect(r).toEqual({ success: false, errorCodes: ["invalid-input-response"] });
  });

  it("fails closed without calling siteverify for an empty token", async () => {
    let called = false;
    const f = (async () => ((called = true), new Response("{}"))) as typeof fetch;
    expect((await verifyTurnstile("sec", "", null, f)).success).toBe(false);
    expect(called).toBe(false);
  });

  it("fails closed when siteverify is unreachable", async () => {
    const f = (async () => {
      throw new Error("network");
    }) as typeof fetch;
    expect((await verifyTurnstile("sec", "tok", null, f)).success).toBe(false);
  });
});
