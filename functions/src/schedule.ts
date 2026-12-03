import { availability, availableRegularBays, chooseRegularBay, customerCanCancel, localDay, midnight } from "../../shared/calendar";
import { type Reservation, type Visit } from "../../shared/domain";
import { randomUUID } from "node:crypto";
import {
  cleanVehicle, configRef, dayRef, db, digest, fail, key, makeReference, nowSettings, phoneActor, phoneNumber,
  profileRef, record, requireAccount, saveVisit, timestamp, visitRef, type Actor,
} from "./storage";

const rows = (snapshot: { get(field: string): unknown }) => (snapshot.get("reservations") ?? []) as Reservation[];

export async function catalog() {
  const settings = nowSettings(await configRef.get());
  return { open: settings.bookingOpen, services: settings.services.filter((service) => service.enabled).map(({ id, name, durationMinutes }) => ({ id, name, durationMinutes })) };
}
export async function slots(serviceId: string, date: string, asStaff = false) {
  key(serviceId, "service");
  if (!Number.isFinite(midnight(date))) return fail(422, "Choose a valid date.");
  const [config, calendar] = await db.getAll(configRef, dayRef(date));
  const settings = nowSettings(config);
  const service = settings.services.find((item) => item.id === serviceId);
  if (!service) return fail(404, "This service is unavailable.");
  const reservations = rows(calendar);
  return {
    open: settings.bookingOpen || asStaff,
    slots: availability(date, service, settings, reservations, Date.now(), asStaff).map((slot) => {
      const bays = availableRegularBays(service, settings, reservations, slot);
      return { ...slot, remainingBays: bays.length, ...(asStaff ? { nextBay: bays[0] } : {}) };
    }),
  };
}

export async function book(actor: Actor, input: Record<string, unknown>, asStaff: boolean) {
  const serviceId = key(input.serviceId, "service"), startAt = timestamp(input.startAt, "start time");
  const commandId = key(input.requestId, "booking request");
  if (commandId.length < 16) return fail(422, "Restart the booking and try again.");
  const phone = asStaff ? phoneNumber(input.phone) : phoneActor(actor);
  const customerId = asStaff ? null : actor.uid;
  const vehicle = cleanVehicle(input);
  const fingerprint = digest(JSON.stringify({ ...vehicle, serviceId, startAt, phone, asStaff }));
  const command = db.doc("bookingCommands/" + digest(actor.uid + ":" + commandId));
  const date = localDay(startAt), calendar = dayRef(date);
  const visit = db.collection("visits").doc(), reference = makeReference(), event = randomUUID();
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const [config, day, prior, account] = await tx.getAll(configRef, calendar, command, ...(customerId ? [profileRef(customerId)] : []));
    if (account) requireAccount(account);
    if (prior.exists) {
      if (prior.get("fingerprint") !== fingerprint) return fail(409, "This booking request was already used.");
      return prior.get("receipt") as { id: string; reference: string; startAt: number };
    }
    const settings = nowSettings(config);
    const service = settings.services.find((item) => item.id === serviceId);
    if (!service || (!asStaff && !settings.bookingOpen)) return fail(409, "Online booking is currently unavailable.");
    const occupied = rows(day);
    const slot = availability(date, service, settings, occupied, Date.now(), asStaff).find((item) => item.startAt === startAt);
    if (!slot) return fail(409, "That time is unavailable. Choose another slot.");
    const bayId = chooseRegularBay(service, settings, occupied, slot);
    if (!bayId) return fail(409, "That time is unavailable. Choose another slot.");
    const data: Visit = {
      ...vehicle, id: visit.id, reference, serviceId, serviceName: service.name, durationMinutes: service.durationMinutes,
      stage: "booked", phone, customerId, source: asStaff ? "staff" : "app", startAt, pickupAt: null, regularBay: bayId, emergencyBay: null,
      technicianUid: null, note: "", createdAt: now, updatedAt: now, timeline: [{ stage: "booked", at: now }],
    };
    tx.set(calendar, { reservations: [...occupied, { ...slot, bayId, visitId: visit.id }] });
    const receipt = { id: visit.id, reference, startAt, endAt: slot.endAt, ...(asStaff ? { bayId } : {}) };
    tx.create(command, { receipt, fingerprint, createdAt: now });
    saveVisit(tx, data, "confirmed", event, "confirmed");
    return receipt;
  });
}

export async function reschedule(id: string, value: unknown) {
  const startAt = timestamp(value, "new appointment time");
  const now = Date.now(), event = randomUUID(), ref = visitRef(id), date = localDay(startAt);
  return db.runTransaction(async (tx) => {
    const [snapshot, config, target] = await tx.getAll(ref, configRef, dayRef(date));
    const visit = record<Visit>(snapshot);
    if (!visit || visit.stage !== "booked" || visit.startAt === null) return fail(409, "This appointment can no longer be rescheduled.");
    if (visit.startAt === startAt) return { id, startAt };
    const oldDate = localDay(visit.startAt);
    const previous = oldDate === date ? target : await tx.get(dayRef(oldDate));
    const settings = nowSettings(config);
    const service = settings.services.find((entry) => entry.id === visit.serviceId);
    if (!service) return fail(409, "This service is unavailable.");
    const currentService = { ...service, durationMinutes: visit.durationMinutes };
    const without = rows(target).filter((item) => item.visitId !== id);
    const slot = availability(date, currentService, settings, without, Date.now(), true).find((item) => item.startAt === startAt);
    const bayId = slot && chooseRegularBay(currentService, settings, without, slot);
    if (!slot || !bayId) return fail(409, "The new slot is unavailable. The original time is still booked.");
    if (oldDate !== date) tx.set(dayRef(oldDate), { reservations: rows(previous).filter((item) => item.visitId !== id) });
    tx.set(dayRef(date), { reservations: [...without, { ...slot, bayId, visitId: id }] });
    saveVisit(tx, { ...visit, startAt, regularBay: bayId, updatedAt: now }, "rescheduled", event, "rescheduled");
    return { id, startAt };
  });
}
export async function cancel(actor: Actor, id: string, asStaff: boolean, confirmed: boolean) {
  if (!confirmed) return fail(422, "Confirm cancellation before continuing.");
  if (!asStaff) phoneActor(actor);
  const event = randomUUID(), ref = visitRef(id), now = Date.now();
  return db.runTransaction(async (tx) => {
    const [snapshot, account] = await tx.getAll(ref, ...(asStaff ? [] : [profileRef(actor.uid)]));
    if (account) requireAccount(account);
    const visit = record<Visit>(snapshot);
    if (!visit || (!asStaff && visit.customerId !== actor.uid)) return fail(404, "Visit not found.");
    if (visit.stage === "cancelled") return { id, stage: "cancelled" };
    if (visit.stage !== "booked" || visit.startAt === null) return fail(409, "This visit can no longer be cancelled.");
    if (!asStaff && !customerCanCancel(visit, Date.now())) return fail(409, "Contact reception to cancel within 24 hours of arrival.");
    const calendar = dayRef(localDay(visit.startAt)), day = await tx.get(calendar);
    tx.set(calendar, { reservations: rows(day).filter((item) => item.visitId !== id) });
    saveVisit(tx, { ...visit, stage: "cancelled", regularBay: null, updatedAt: now,
      timeline: [...visit.timeline, { stage: "cancelled", at: now }] }, "cancelled", event, "cancelled");
    return { id, stage: "cancelled" };
  });
}
