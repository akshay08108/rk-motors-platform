import { initializeApp } from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import { getFirestore, type DocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { createHash, randomBytes } from "node:crypto";
import { initialSettings, type AlertType, type Settings, type StaffAccess, type Visit, type VisitView } from "../../shared/domain";

const app = initializeApp();
export const db = getFirestore(app);
export const auth = getAuth(app);
export const configRef = db.doc("workshop/settings");
export const emergencyRef = db.doc("workshop/emergency");
export const record = <T>(snapshot: DocumentSnapshot) => snapshot.exists ? snapshot.data() as T : undefined;
export const digest = (input: string) => createHash("sha256").update(input).digest("hex");
export const contactRef = (phone: string) => db.doc("contactPreferences/" + digest(phone));
export const profileRef = (uid: string) => db.doc("customerAccounts/" + uid);
export const statusRef = (uid: string, visit: string) => db.doc("customerAccounts/" + uid + "/visits/" + visit);
export const accessRef = (email: string) => db.collection("staffAccess").doc(email);
export const makeReference = () => "RK-" + randomBytes(4).toString("hex").toUpperCase();
export const visitRef = (id: string) => db.doc("visits/" + id);
export const dayRef = (day: string) => db.doc("calendar/" + day);
export const nowSettings = (snapshot: DocumentSnapshot) => record<Settings>(snapshot) ?? initialSettings;

export class Problem extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function fail(status: number, message: string): never { throw new Problem(status, message); }

export type Actor = DecodedIdToken;
export async function identity(header: string): Promise<Actor> {
  const token = /^Bearer ([A-Za-z0-9._-]+)$/.exec(header)?.[1];
  if (!token || token.length > 8192) return fail(401, "Sign in to continue.");
  try { return await auth.verifyIdToken(token, true); }
  catch { return fail(401, "Your sign-in has expired. Please sign in again."); }
}
export async function staff(actor: Actor): Promise<StaffAccess & { uid: string }> {
  if (!actor.email_verified || !actor.email || actor.firebase.sign_in_provider !== "google.com") return fail(403, "Sign in with your invited workshop Google account.");
  const email = actor.email.toLowerCase();
  const value = record<StaffAccess>(await accessRef(email).get());
  if (!value?.enabled || value.uid && value.uid !== actor.uid) return fail(403, "Workshop access is required.");
  return { ...value, email, uid: actor.uid };
}
export function canWorkOnVisit(visit: Visit, member: StaffAccess & { uid: string }) {
  return member.role !== "technician" || visit.technicianUid === member.uid || visit.technicianEmail === member.email;
}
export function staffDesk(value: StaffAccess) {
  if (value.role === "technician") fail(403, "Reception or owner access is required.");
}
export function staffOwner(value: StaffAccess) {
  if (value.role !== "owner") fail(403, "Owner access is required.");
}
export function phoneActor(actor: Actor) {
  if (actor.firebase.sign_in_provider !== "phone" || !actor.phone_number) return fail(403, "Verify your mobile number to continue.");
  return actor.phone_number;
}
export function requireAccount(snapshot: DocumentSnapshot) {
  if (snapshot.get("deleted") === true) fail(403, "This customer account is closed.");
}

export function customerView(visit: Visit): VisitView {
  const { id, reference, vehicle, registration, serviceName, stage, startAt, pickupAt, createdAt, updatedAt, timeline } = visit;
  return { id, reference, vehicle, registration, serviceName, stage, startAt, pickupAt, createdAt, updatedAt, timeline, ...(visit.quote ? { quote: visit.quote } : {}) };
}
export function saveVisit(tx: Transaction, visit: Visit, event: string, changeId: string, alert?: AlertType) {
  tx.set(visitRef(visit.id), visit);
  if (visit.customerId) tx.set(statusRef(visit.customerId, visit.id), customerView(visit));
  tx.create(visitRef(visit.id).collection("events").doc(changeId), { type: event, at: visit.updatedAt, stage: visit.stage });
  if (alert && visit.customerId && visit.phone) {
    tx.create(db.doc("notifications/" + changeId), {
      id: changeId, type: alert, status: "queued", visitId: visit.id, customerId: visit.customerId, phone: visit.phone,
      reference: visit.reference, startAt: visit.startAt, createdAt: visit.updatedAt, updatedAt: visit.updatedAt,
    });
  }
}

export function str(value: unknown, label: string, max = 100, min = 1) {
  if (typeof value !== "string" || value.trim().length < min || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) return fail(422, "Enter a valid " + label + ".");
  return value.trim();
}
export function phoneNumber(value: unknown) {
  const input = str(value, "mobile number", 24).replace(/[ ()-]/g, "");
  const result = /^[6-9]\d{9}$/.test(input) ? "+91" + input : input;
  if (!/^\+[1-9]\d{7,14}$/.test(result)) return fail(422, "Enter a valid mobile number.");
  return result;
}
export function emailAddress(value: unknown) {
  const email = str(value, "email address", 254).toLowerCase();
  if (!/^[^\s/@]+@[^\s/@]+\.[^\s/@]+$/.test(email)) return fail(422, "Enter a valid email address.");
  return email;
}
export function key(value: unknown, label = "reference") {
  if (typeof value !== "string" || !/^[a-z0-9_-]{1,80}$/i.test(value)) return fail(422, "Enter a valid " + label + ".");
  return value;
}
export function timestamp(value: unknown, label: string) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value >= 4102444800000) return fail(422, "Enter a valid " + label + ".");
  return value;
}
export function cleanVehicle(input: Record<string, unknown>) {
  const registration = str(input.registration, "registration number", 20, 2).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9 -]+$/.test(registration)) fail(422, "Enter a valid registration number.");
  return { registration, vehicle: str(input.vehicle, "vehicle model", 80), customerName: str(input.customerName, "customer name", 100) };
}
