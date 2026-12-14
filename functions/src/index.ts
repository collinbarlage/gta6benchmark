import { randomBytes } from "node:crypto";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { setGlobalOptions } from "firebase-functions/v2";
import { onRequest, type Request } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineSecret } from "firebase-functions/params";
import * as logger from "firebase-functions/logger";
import type { Response } from "express";

import { COLLECTIONS, DEV_MODE_HEADER } from "../../src/shared/constants";
import { isUuid, validateBenchmarkInput } from "../../src/shared/validation";
import type {
  ApiErrorResponse,
  DeleteMyDataResponse,
  SubmitBenchmarkResponse,
} from "../../src/shared/types";
import { ApiError, deleteMyDataTx, submitBenchmarkTx } from "./core";
import { makeRunTx } from "./firestoreStore";
import { getClientIp, hmac, verifyTurnstile } from "./security";

const REGION = "us-central1";
const MAX_INSTANCES = 5;

setGlobalOptions({ region: REGION, maxInstances: MAX_INSTANCES });

const HASH_PEPPER = defineSecret("HASH_PEPPER");
const TURNSTILE_SECRET = defineSecret("TURNSTILE_SECRET");

initializeApp();
const db = getFirestore();
const runTx = makeRunTx(db);

const isEmulator = process.env.FUNCTIONS_EMULATOR === "true";

/** Dev mode (duplicate posts, no rate limit) is only honored inside the local emulator. */
function devModeRequested(req: Request): boolean {
  return isEmulator && req.get(DEV_MODE_HEADER) === "1";
}

function sendError(res: Response, err: unknown) {
  if (err instanceof ApiError) {
    const body: ApiErrorResponse = { ok: false, error: err.message, details: err.details };
    res.status(err.status).json(body);
    return;
  }
  logger.error("Unhandled error", err);
  const body: ApiErrorResponse = { ok: false, error: "Internal error." };
  res.status(500).json(body);
}

function requirePost(req: Request) {
  if (req.method !== "POST") throw new ApiError(405, "Use POST.");
  if (typeof req.body !== "object" || req.body === null) throw new ApiError(400, "Expected a JSON body.");
}

const httpOpts = {
  region: REGION,
  maxInstances: MAX_INSTANCES,
  memory: "256MiB" as const,
  timeoutSeconds: 20,
  secrets: [HASH_PEPPER, TURNSTILE_SECRET],
};

export const submitBenchmark = onRequest(httpOpts, async (req, res) => {
  try {
    requirePost(req);
    const body = req.body as Record<string, unknown>;
    const devMode = devModeRequested(req);

    // 1. Turnstile first — no Firestore work for unverified traffic.
    const ip = getClientIp((h) => req.get(h), req.ip);
    const token = typeof body["cf-turnstile-response"] === "string" ? body["cf-turnstile-response"] : "";
    const turnstile = await verifyTurnstile(TURNSTILE_SECRET.value(), token, ip);
    if (!turnstile.success) {
      logger.warn("Turnstile failed", { codes: turnstile.errorCodes });
      throw new ApiError(403, "Bot check failed. Please retry the challenge.");
    }

    // 2. Validate.
    if (!isUuid(body.device_token)) throw new ApiError(400, "Missing or invalid device_token.");
    const parsed = validateBenchmarkInput(body);
    if (!parsed.ok) throw new ApiError(400, "Invalid submission.", parsed.errors);

    // 3. Hash identifiers server-side.
    const pepper = HASH_PEPPER.value();
    const deviceHash = hmac(pepper, body.device_token);
    const ipHash = ip ? hmac(pepper, ip) : null;

    // 4. Transactional upsert + summary aggregates (+ rate limit).
    const result = await runTx((tx) =>
      submitBenchmarkTx(tx, {
        input: parsed.value,
        deviceHash,
        ipHash,
        now: new Date(),
        skipRateLimit: devMode,
        uniqueSuffix: devMode ? `dev${randomBytes(4).toString("hex")}` : undefined,
        source: devMode ? "dev" : "user",
      }),
    );

    const out: SubmitBenchmarkResponse = {
      ok: true,
      updated: result.updated,
      summary_id: result.summaryId,
      dev_mode: devMode,
    };
    res.status(200).json(out);
  } catch (err) {
    sendError(res, err);
  }
});

export const deleteMyData = onRequest(httpOpts, async (req, res) => {
  try {
    requirePost(req);
    const body = req.body as Record<string, unknown>;
    if (!isUuid(body.device_token)) throw new ApiError(400, "Missing or invalid device_token.");

    const pepper = HASH_PEPPER.value();
    const ip = getClientIp((h) => req.get(h), req.ip);
    const result = await runTx((tx) =>
      deleteMyDataTx(tx, {
        deviceHash: hmac(pepper, body.device_token as string),
        ipHash: ip ? hmac(pepper, ip) : null,
        now: new Date(),
        skipRateLimit: devModeRequested(req),
      }),
    );

    const out: DeleteMyDataResponse = { ok: true, deleted: result.deleted };
    res.status(200).json(out);
  } catch (err) {
    sendError(res, err);
  }
});

/** Daily: null out ip_hash on benchmarks older than the retention window. */
export const scrubIpHashes = onSchedule(
  { schedule: "every day 03:17", timeZone: "UTC", region: REGION, maxInstances: MAX_INSTANCES, memory: "256MiB" },
  async () => {
    const now = new Date();
    let total = 0;
    for (;;) {
      const snap = await db
        .collection(COLLECTIONS.benchmarks)
        .where("ip_hash_expires_at", "<=", now)
        .limit(400)
        .get();
      if (snap.empty) break;
      const batch = db.batch();
      for (const d of snap.docs) batch.update(d.ref, { ip_hash: null, ip_hash_expires_at: null });
      await batch.commit();
      total += snap.size;
      if (snap.size < 400) break;
    }
    logger.info(`scrubIpHashes: nulled ip_hash on ${total} benchmark(s).`);
  },
);
