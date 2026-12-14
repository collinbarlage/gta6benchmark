// Shared bootstrap for local admin scripts (seed / purge).
// Auth: Application Default Credentials — run `gcloud auth application-default login`
// or set GOOGLE_APPLICATION_CREDENTIALS to a service-account key. See README.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

function projectId(): string {
  const fromEnv = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
  if (fromEnv) return fromEnv;
  const rc = JSON.parse(readFileSync(resolve(__dirname, "../../.firebaserc"), "utf8"));
  return rc.projects.default;
}

export function adminDb() {
  const id = projectId();
  initializeApp({ projectId: id });
  console.log(`Project: ${id}${process.env.FIRESTORE_EMULATOR_HOST ? ` (emulator ${process.env.FIRESTORE_EMULATOR_HOST})` : " (PRODUCTION Firestore)"}`);
  return getFirestore();
}
