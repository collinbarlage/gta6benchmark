import { createHmac } from "node:crypto";

export function hmac(pepper: string, value: string): string {
  return createHmac("sha256", pepper).update(value).digest("hex");
}

type HeaderGetter = (name: string) => string | undefined;

/**
 * Client IP: Cloudflare's cf-connecting-ip first, then the first x-forwarded-for hop.
 * NOTE: both headers are client-spoofable if someone calls the function URL directly
 * (bypassing Cloudflare). Turnstile still gates every submission; see README "Hardening".
 */
export function getClientIp(header: HeaderGetter, fallback?: string): string | null {
  const cf = header("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = header("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  return fallback?.trim() || null;
}

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface TurnstileResult {
  success: boolean;
  errorCodes: string[];
}

export async function verifyTurnstile(
  secret: string,
  token: string,
  remoteIp: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<TurnstileResult> {
  if (!token || token.length > 2048) return { success: false, errorCodes: ["missing-input-response"] };

  const body = new URLSearchParams({ secret, response: token });
  if (remoteIp) body.set("remoteip", remoteIp);

  try {
    const res = await fetchImpl(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(5000) });
    const json = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    return { success: json.success === true, errorCodes: json["error-codes"] ?? [] };
  } catch (err) {
    return { success: false, errorCodes: ["siteverify-unreachable", String(err)] };
  }
}
