/// <reference types="vite/client" />

import { initializeApp } from "firebase/app";
import { getFunctions } from "firebase/functions";

export const firebaseApp = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
});

/** Callable Cloud Functions for project tellerbud-65534 (us-central1). */
export const firebaseFunctions = getFunctions(firebaseApp, "us-central1");
