import { randomInt, randomUUID } from "node:crypto";
import { dayMs, localDay, midnight, minute, validClock } from "../../shared/calendar";
import { collectionMethods, emergencyBays, initialSettings, isClosed, nextStages, regularBays, stages,
  type Bay, type CollectionRecord, type EmergencyBay, type Reservation, type Settings, type Stage, type StaffAccess, type StaffRole, type Visit } from "../../shared/domain";
import {
  accessRef, auth, canWorkOnVisit, cleanVehicle, configRef, contactRef, dayRef, db, digest, emailAddress, emergencyRef, fail, key, makeReference, nowSettings,
  phoneActor, phoneNumber, profileRef, record, requireAccount, saveVisit, staffDesk, str, timestamp, visitRef, type Actor,
} from "./storage";

const activeEmergency = (value: unknown) => (value ?? {}) as Partial<Record<EmergencyBay, string>>;
const roleList: StaffRole[] = ["owner", "reception", "technician"];
function uniqueList<T>(value: unknown, predicate: (input: unknown) => input is T, limit: number) {
  if (!Array.isArray(value) || value.length > limit || !value.every(predicate) || new Set(value).size !== value.length) fail(422, "Check the workshop settings.");
  return value as T[];
}
const validDate = (value: unknown): value is string => typeof value === "string" && Number.isFinite(midnight(value));
const validDay = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 6;
const isRegularBay = (value: unknown): value is typeof regularBays[number] => regularBays.some((bay) => bay === value);
const isEmergencyBay = (value: unknown): value is EmergencyBay => emergencyBays.some((bay) => bay === value);
const isBay = (value: unknown): value is Bay => isRegularBay(value) || isEmergencyBay(value);
const isStage = (value: unknown): value is Stage => stages.some((stage) => stage === value);

export async function updateSettings(input: Record<string, unknown>) {
  const { opens, closes, bookingOpen } = input;
  if (typeof bookingOpen !== "boolean" || !validClock(opens) || !validClock(closes) || opens >= closes) return fail(422, "Enter valid opening and closing hours.");
  const days = uniqueList(input.days, validDay, 7);
  const closures = uniqueList(input.closures, validDate, 100);
  const disabledBays = uniqueList(input.disabledBays, isBay, 8);
  if (!days.length || !Array.isArray(input.services) || input.services.length < 1 || input.services.length > 20) return fail(422, "Set working days and at least one service.");
  const services = input.services.map((raw: unknown) => {
    if (!raw || typeof raw !== "object") return fail(422, "Check the services.");
    const item = raw as Record<string, unknown>;
    const durationMinutes = item.durationMinutes;
    if (typeof durationMinutes !== "number" || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 720
      || typeof item.enabled !== "boolean") return fail(422, "Service durations must be between 1 and 720 minutes.");
    const bayIds = uniqueList(item.bayIds, isRegularBay, 5);
    if (!bayIds.length) return fail(422, "Choose at least one regular bay per service.");
    return { id: key(item.id, "service ID"), name: str(item.name, "service name", 65), durationMinutes, bayIds, enabled: item.enabled };
  });
  if (new Set(services.map(({ id }) => id)).size !== services.length) return fail(422, "Service IDs must be unique.");
  const settings: Settings = { opens, closes, bookingOpen, days, closures, disabledBays, services };
  await db.runTransaction(async (tx) => {
    const [prior, board] = await tx.getAll(configRef, emergencyRef);
    if (nowSettings(prior).services.some((previous) => !services.some(({ id }) => id === previous.id))) {
      fail(422, "Disable services you no longer offer so existing bookings can still be read.");
    }
    const occupancy = activeEmergency(board.get("occupancy"));
    if (emergencyBays.some((bay) => occupancy[bay] && disabledBays.includes(bay))) return fail(409, "Release the occupied emergency bay before taking it offline.");
    tx.set(configRef, settings);
  });
  return settings;
}

export async function joinStaff(actor: Actor, staff: StaffAccess & { uid: string }) {
  const ref = accessRef(staff.email);
  return db.runTransaction(async (tx) => {
    const latest = record<StaffAccess>(await tx.get(ref));
    if (!latest?.enabled) return fail(403, "Workshop access is required.");
    if (latest.uid && latest.uid !== staff.uid) return fail(403, "This invitation belongs to a different sign-in.");
    tx.set(ref, { ...latest, uid: staff.uid });
    return { ...latest, uid: staff.uid, email: actor.email };
  });
}
export async function updateAccess(input: Record<string, unknown>) {
  const email = emailAddress(input.email);
  const role = input.role;
  if (!roleList.some((candidate) => candidate === role) || role === "owner" || typeof input.enabled !== "boolean") {
    return fail(422, "Choose reception or technician access.");
  }
  const name = str(input.name, "staff name", 80), ref = accessRef(email), enabled = input.enabled;
  return db.runTransaction(async (tx) => {
    const prior = record<StaffAccess>(await tx.get(ref));
    if (prior?.role === "owner") return fail(422, "Owner access is configured when the workshop is set up.");
    const recordValue = { email, name, role, enabled, ...(prior?.uid ? { uid: prior.uid } : {}) };
    tx.set(ref, recordValue);
    return recordValue;
  });
}

function allocateEmergency(selected: unknown, occupancy: Partial<Record<EmergencyBay, string>>, settings: Settings, id: string) {
  if (!isEmergencyBay(selected)) return fail(422, "Choose an emergency bay.");
  if (settings.disabledBays.includes(selected) || (occupancy[selected] && occupancy[selected] !== id)) return fail(409, "That emergency bay is unavailable.");
  occupancy[selected] = id;
  return selected;
}
export async function walkIn(input: Record<string, unknown>) {
  const now = Date.now(), serviceId = key(input.serviceId, "service"), data = cleanVehicle(input), phone = phoneNumber(input.phone);
  const id = db.collection("visits").doc().id, reference = makeReference(), event = randomUUID();
  return db.runTransaction(async (tx) => {
    const calendar = dayRef(localDay(now));
    const [configuration, board, day] = await tx.getAll(configRef, emergencyRef, calendar);
    const config = nowSettings(configuration), service = config.services.find((entry) => entry.id === serviceId);
    if (!service?.enabled) return fail(422, "Choose an active service.");
    const occupancy = activeEmergency(board.get("occupancy"));
    const emergencyBay = input.emergencyBay ? allocateEmergency(input.emergencyBay, occupancy, config, id) : null;
    const requestedBay = input.regularBay || null;
    if (requestedBay && !isRegularBay(requestedBay)) return fail(422, "Choose a regular bay.");
    if (requestedBay && emergencyBay) return fail(422, "Choose either a regular or an emergency bay.");
    const regularBay = isRegularBay(requestedBay) ? requestedBay : null;
    if (regularBay) {
      const endAt = now + service.durationMinutes * minute;
      const reservations = (day.get("reservations") ?? []) as Reservation[];
      if (!service.bayIds.includes(regularBay) || config.disabledBays.includes(regularBay) || endAt > midnight(localDay(now)) + dayMs
        || reservations.some(({ bayId, startAt, endAt: priorEnd }) => bayId === regularBay && startAt < endAt && priorEnd > now)) {
        return fail(409, "This regular bay is unavailable for the full service.");
      }
      tx.set(calendar, { reservations: [...reservations, { visitId: id, bayId: regularBay, startAt: now, endAt }] });
    }
    const visit: Visit = {
      ...data, id, reference, phone, customerId: null, serviceId, serviceName: service.name,
      durationMinutes: service.durationMinutes, stage: "checked-in", source: "walk-in", startAt: null, pickupAt: null,
      regularBay, emergencyBay, technicianUid: null, note: "", createdAt: now, updatedAt: now,
      timeline: [{ stage: "checked-in", at: now }],
    };
    if (emergencyBay) tx.set(emergencyRef, { occupancy });
    saveVisit(tx, visit, "walk-in", event);
    return { id, reference };
  });
}
function collectionPayment(visit: Visit, input: Record<string, unknown>, member: StaffAccess, collectedAt: number): CollectionRecord {
  const invoice = input.invoice ? str(input.invoice, "invoice number", 80) : "";
  if (visit.quote?.paidAt) {
    return { method: "upi-online", paidPaise: visit.quote.totalPaise, outstandingPaise: 0, invoice, collectedAt, collectedBy: member.email };
  }
  const method = collectionMethods.find((option) => option === input.paymentMethod);
  if (!method) return fail(422, "Record a payment method or outstanding balance before collection.");
  const total = visit.quote?.totalPaise ?? input.totalPaise;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 || total > 100_000_000
    || (total === 0) !== (method === "no-charge")) return fail(422, "Enter a valid collection amount.");
  if (visit.onlineCheckoutStarted && method !== "outstanding") {
    return fail(409, "Online checkout has started. Confirm the online payment or record the balance as outstanding.");
  }
  return {
    method, paidPaise: method === "outstanding" ? 0 : total, outstandingPaise: method === "outstanding" ? total : 0,
    invoice, collectedAt, collectedBy: member.email,
  };
}

export async function changeStage(id: string, input: Record<string, unknown>, actor: StaffAccess & { uid: string }) {
  if (!isStage(input.stage)) return fail(422, "Choose a valid job stage.");
  const stage = input.stage, event = randomUUID(), now = Date.now();
  if (stage === "collected" || stage === "checked-in") staffDesk(actor);
  if (stage === "cancelled") return fail(422, "Use Cancel appointment to release its slot.");
  return db.runTransaction(async (tx) => {
    const [snapshot, board] = await tx.getAll(visitRef(id), emergencyRef);
    const visit = record<Visit>(snapshot);
    if (!visit || !canWorkOnVisit(visit, actor)) {
      return fail(404, "Job not found.");
    }
    if (visit.stage === stage) return { id, stage };
    if (!nextStages[visit.stage].includes(stage)) return fail(409, "This job has changed. Refresh and select the next available stage.");
    const updated: Visit = { ...visit, stage, updatedAt: now, timeline: [...visit.timeline, { stage, at: now }] };
    if (stage === "collected") {
      updated.collection = collectionPayment(visit, input, actor, now);
      if (visit.quote && !visit.quote.paidAt && updated.collection.paidPaise > 0) {
        updated.quote = { ...visit.quote, paidAt: now };
      }
    }
    if (stage === "collected" && visit.emergencyBay) {
      const occupancy = activeEmergency(board.get("occupancy"));
      if (occupancy[visit.emergencyBay] === id) delete occupancy[visit.emergencyBay];
      tx.set(emergencyRef, { occupancy });
      updated.emergencyBay = null;
    }
    saveVisit(tx, updated, "stage", event, stage === "ready" ? "ready" : undefined);
    return { id, stage };
  });
}

export async function jobDetails(id: string, input: Record<string, unknown>) {
  const now = Date.now(), event = randomUUID();
  const assignTechnician = Object.hasOwn(input, "technicianEmail");
  const pickup = Object.hasOwn(input, "pickupAt")
    ? { pickupAt: input.pickupAt == null ? null : timestamp(input.pickupAt, "estimated pickup") } : {};
  const notes = Object.hasOwn(input, "note") ? { note: str(input.note ?? "", "staff notes", 1600, 0) } : {};
  const technicianEmail = input.technicianEmail ? emailAddress(input.technicianEmail) : null;
  return db.runTransaction(async (tx) => {
    const [snapshot, technician] = await tx.getAll(visitRef(id), ...(technicianEmail ? [accessRef(technicianEmail)] : []));
    const visit = record<Visit>(snapshot);
    if (!visit || isClosed(visit.stage)) return fail(404, "Active job not found.");
    const assigned = technician && record<StaffAccess>(technician);
    if (technicianEmail && (assigned?.role !== "technician" || !assigned.enabled)) return fail(422, "Choose a technician with active access.");
    const assignment = assignTechnician ? { technicianEmail, technicianUid: assigned?.uid ?? null } : {};
    saveVisit(tx, { ...visit, ...assignment, ...pickup, ...notes, updatedAt: now }, "job-details", event);
    return { id };
  });
}
export async function changeEmergency(id: string, selected: unknown) {
  const event = randomUUID(), now = Date.now();
  return db.runTransaction(async (tx) => {
    const [snapshot, configuration, board] = await tx.getAll(visitRef(id), configRef, emergencyRef);
    const visit = record<Visit>(snapshot);
    if (!visit || isClosed(visit.stage) || visit.stage === "booked") return fail(409, "Check in an active vehicle before assigning an emergency bay.");
    const occupancy = activeEmergency(board.get("occupancy"));
    if (visit.emergencyBay && occupancy[visit.emergencyBay] === id) delete occupancy[visit.emergencyBay];
    const emergencyBay = selected === null ? null : allocateEmergency(selected, occupancy, nowSettings(configuration), id);
    tx.set(emergencyRef, { occupancy });
    saveVisit(tx, { ...visit, emergencyBay, updatedAt: now }, emergencyBay ? "emergency-assigned" : "emergency-released", event);
    return { id, emergencyBay };
  });
}

export async function issueClaim(id: string) {
  const now = Date.now(), code = String(randomInt(10000000, 100000000));
  const codeHash = digest(code);
  const ref = db.doc("visitClaims/" + codeHash), active = db.doc("activeClaims/" + id);
  return db.runTransaction(async (tx) => {
    const [snapshot] = await tx.getAll(visitRef(id), active);
    const visit = record<Visit>(snapshot);
    if (!visit || !visit.phone || visit.customerId || isClosed(visit.stage) || visit.stage === "booked") return fail(409, "Only an unclaimed, checked-in visit can receive a code.");
    const expiresAt = now + dayMs;
    tx.set(active, { codeHash, expiresAt });
    tx.create(ref, { visitId: id, phoneHash: digest(visit.phone), expiresAt });
    return { code, expiresAt };
  });
}
export async function claim(actor: Actor, value: unknown) {
  const phone = phoneActor(actor), code = str(value, "claim code", 8, 8);
  if (!/^\d{8}$/.test(code)) return fail(422, "Enter the eight-digit code from reception.");
  const now = Date.now(), event = randomUUID(), codeHash = digest(code), ref = db.doc("visitClaims/" + codeHash);
  const rate = db.doc("claimAttempts/" + digest(actor.uid + ":" + Math.floor(now / (15 * minute))));
  const result = await db.runTransaction(async (tx) => {
    const [codeDoc, attempts, profile] = await tx.getAll(ref, rate, profileRef(actor.uid));
    requireAccount(profile);
    const count = Number(attempts.get("count") ?? 0);
    if (count >= 8) return fail(429, "Too many attempts. Try again in 15 minutes.");
    const target = codeDoc.get("visitId");
    const active = typeof target === "string" ? await tx.get(db.doc("activeClaims/" + target)) : null;
    const matches = codeDoc.exists && !codeDoc.get("usedAt") && codeDoc.get("phoneHash") === digest(phone)
      && Number(codeDoc.get("expiresAt")) > Date.now() && active?.get("codeHash") === codeHash;
    const stored = matches ? record<Visit>(await tx.get(visitRef(target))) : undefined;
    tx.set(rate, { count: count + 1, expiresAt: now + dayMs });
    if (!stored || stored.customerId || stored.phone !== phone || isClosed(stored.stage)) return null;
    tx.update(ref, { usedAt: now });
    tx.delete(db.doc("activeClaims/" + stored.id));
    saveVisit(tx, { ...stored, customerId: actor.uid, updatedAt: now }, "claimed", event);
    return { id: stored.id };
  });
  if (!result) return fail(404, "This code is unavailable. Ask reception for a new code and check the mobile number.");
  return result;
}

export async function consent(actor: Actor, optedIn: unknown) {
  const phone = phoneActor(actor);
  if (typeof optedIn !== "boolean") return fail(422, "Choose whether to receive WhatsApp alerts.");
  await db.runTransaction(async (tx) => {
    const profile = profileRef(actor.uid);
    requireAccount(await tx.get(profile));
    tx.set(profile, { optedIn, consentAt: Date.now() }, { merge: true });
    tx.set(contactRef(phone), { uid: actor.uid, optedIn, updatedAt: Date.now() });
  });
  return { optedIn };
}

export async function deleteCustomer(actor: Actor, confirmed: boolean) {
  const phone = phoneActor(actor);
  if (!confirmed) return fail(422, "Confirm account deletion before continuing.");
  if (Date.now() / 1000 - actor.auth_time > 300) return fail(401, "Verify your phone again to delete your account.");
  await db.runTransaction(async (tx) => {
    const contact = await tx.get(contactRef(phone));
    tx.set(profileRef(actor.uid), { deleted: true, optedIn: false, deletedAt: Date.now() });
    if (contact.get("uid") === actor.uid) tx.delete(contactRef(phone));
  });
  const linked = await db.collection("visits").where("customerId", "==", actor.uid).get();
  for (const item of linked.docs) {
    await db.runTransaction(async (tx) => {
      const visit = record<Visit>(await tx.get(item.ref));
      if (!visit || visit.customerId !== actor.uid) return;
      tx.update(item.ref, { customerId: null, ...(isClosed(visit.stage) ? { customerName: "", phone: "", registration: "" } : {}) });
    });
  }
  await db.recursiveDelete(profileRef(actor.uid).collection("visits"));
  const alerts = await db.collection("notifications").where("customerId", "==", actor.uid).get();
  const writes = db.bulkWriter();
  const pending = alerts.docs.map((item) => writes.update(item.ref, { customerId: "", phone: "" }));
  await writes.close();
  await Promise.all(pending);
  await auth.deleteUser(actor.uid);
  await profileRef(actor.uid).delete();
  return { deleted: true };
}
