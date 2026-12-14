import { initializeApp } from "firebase/app";
import { getFirestore, type Firestore } from "firebase/firestore/lite";

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseConfigured = Boolean(config.apiKey && config.projectId);

// firestore/lite: REST-only, no realtime listeners — much smaller bundle, and we only read summaries.
export const db: Firestore | null = firebaseConfigured ? getFirestore(initializeApp(config)) : null;
