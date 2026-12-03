/// <reference types="vite/client" />
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithPopup, type User } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { callApi } from "../../../shared/client";

export const emulator = import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === "1";
const env = import.meta.env;
const app = emulator ? initializeApp({ projectId: "demo-rk-motors", apiKey: "demo-key", authDomain: "localhost", appId: "1:123:web:123" })
  : env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_AUTH_DOMAIN && env.VITE_FIREBASE_APP_ID
    ? initializeApp({ projectId: env.VITE_FIREBASE_PROJECT_ID, apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN, appId: env.VITE_FIREBASE_APP_ID })
    : null;
export const auth = app ? getAuth(app) : null;
export const firestore = app ? getFirestore(app) : null;
if (auth && firestore && emulator) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(firestore, "127.0.0.1", 8080);
}
const api = emulator ? "http://127.0.0.1:5001/demo-rk-motors/asia-south1/workshopApi" : env.VITE_WORKSHOP_API ?? "";
export const connected = Boolean(app && api);
export async function staffSignIn() {
  if (!auth) throw new Error("Workshop sign-in is unavailable.");
  await signInWithPopup(auth, new GoogleAuthProvider());
}
export async function send<T>(user: User, op: string, body?: object, query?: Record<string, string>) {
  return callApi<T>(api, op, await user.getIdToken(), body, query);
}
