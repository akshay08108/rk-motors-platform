/// <reference types="vite/client" />
import { initializeApp } from "firebase/app";
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithPopup, type User } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";
import { callApi } from "../../../shared/client";

export const emulator = import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === "1";
const env = import.meta.env;
const config = emulator ? { projectId: "demo-rk-motors", apiKey: "demo-key", authDomain: "localhost", appId: "1:123:web:123" }
  : env.VITE_FIREBASE_PROJECT_ID && env.VITE_FIREBASE_API_KEY && env.VITE_FIREBASE_AUTH_DOMAIN && env.VITE_FIREBASE_APP_ID
    ? { projectId: env.VITE_FIREBASE_PROJECT_ID, apiKey: env.VITE_FIREBASE_API_KEY, authDomain: env.VITE_FIREBASE_AUTH_DOMAIN, appId: env.VITE_FIREBASE_APP_ID }
    : null;

function createClient(name?: string) {
  const app = config ? initializeApp(config, name) : null;
  const auth = app ? getAuth(app) : null;
  const firestore = app ? getFirestore(app) : null;
  if (auth && firestore && emulator) {
    connectAuthEmulator(auth, "http://127.0.0.1:" + (env.VITE_AUTH_EMULATOR_PORT || "9099"), { disableWarnings: true });
    connectFirestoreEmulator(firestore, "127.0.0.1", Number(env.VITE_FIRESTORE_EMULATOR_PORT || 8080));
  }
  return { auth, firestore };
}

export const { auth, firestore } = createClient();
let serviceClient: ReturnType<typeof createClient> | undefined;
export function customerFirebase() {
  return serviceClient ??= createClient("rk-service");
}

const api = emulator ? "http://127.0.0.1:" + (env.VITE_FUNCTIONS_EMULATOR_PORT || "5001") + "/demo-rk-motors/asia-south1/workshopApi" : env.VITE_WORKSHOP_API ?? "";
export const connected = Boolean(config && api);
export function publicServiceRequest<T>(operation: "catalog" | "slots" | "payment-config", query?: Record<string, string>) {
  return callApi<T>(api, operation, undefined, undefined, query);
}
export async function staffSignIn() {
  if (!auth) throw new Error("Workshop sign-in is unavailable.");
  await signInWithPopup(auth, new GoogleAuthProvider());
}
export async function send<T>(user: User, op: string, body?: object, query?: Record<string, string>) {
  return callApi<T>(api, op, await user.getIdToken(), body, query);
}
