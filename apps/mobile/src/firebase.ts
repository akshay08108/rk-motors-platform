import { initializeApp, getApp, getApps } from "@react-native-firebase/app";
import { connectAuthEmulator, getAuth } from "@react-native-firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "@react-native-firebase/firestore";
import { Platform } from "react-native";
import { callApi } from "../../../shared/client";

const emulator = __DEV__ && process.env.EXPO_PUBLIC_USE_EMULATORS === "1";
const host = process.env.EXPO_PUBLIC_EMULATOR_HOST || (Platform.OS === "android" ? "10.0.2.2" : "127.0.0.1");
const existing = emulator ? getApps().find(({ name }) => name === "rkEmulator") : getApps().find(({ name }) => name === "[DEFAULT]");
const app = existing ?? (emulator ? initializeApp({
  apiKey: "rk-demo", appId: "1:123:android:abc", projectId: "demo-rk-motors", messagingSenderId: "123", databaseURL: "https://demo-rk-motors.firebaseio.com",
}, { name: "rkEmulator" }) : getApp());

export async function connect() {
  const initialized = await app;
  const auth = getAuth(initialized);
  const db = getFirestore(initialized);
  if (emulator) {
    connectAuthEmulator(auth, "http://" + host + ":9099");
    connectFirestoreEmulator(db, host, 8080);
  }
  return { auth, db };
}
export const firebase = connect();
const base = emulator ? "http://" + host + ":5001/demo-rk-motors/asia-south1/workshopApi" : process.env.EXPO_PUBLIC_WORKSHOP_API ?? "";
export async function api<T>(operation: string, body?: object, query?: Record<string, string>, signedIn = false) {
  const user = signedIn ? (await firebase).auth.currentUser : null;
  if (signedIn && !user) throw new Error("Verify your mobile number to continue.");
  return callApi<T>(base, operation, user ? await user.getIdToken() : undefined, body, query);
}
