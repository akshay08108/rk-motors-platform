import { createHmac, timingSafeEqual } from "node:crypto";
import { onDocumentWritten } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { onRequest } from "firebase-functions/v2/https";
import { visitWhen } from "../../shared/calendar";
import type { AlertType } from "../../shared/domain";
import { contactRef, db, digest, fail, profileRef } from "./storage";

const region = "asia-south1";
const templates: Record<AlertType, string> = {
  confirmed: "rk_booking_confirmation", rescheduled: "rk_booking_rescheduled", cancelled: "rk_booking_cancelled", ready: "rk_pickup_ready",
};
const statusRank: Record<string, number> = { sent: 1, failed: 2, delivered: 3, read: 4 };
const alertRef = (id: string) => db.doc("notifications/" + id);
function deliveryRef(id: string) { return db.doc("whatsappDelivery/" + digest(id)); }

type Sender = { kind: "meta"; sender: string; accessToken: string } | { kind: "interakt"; accessToken: string };

function deliverySettings(kind: Sender["kind"]) {
  if ((process.env.WHATSAPP_PROVIDER || "meta") !== kind) return;
  const start = process.env.WHATSAPP_SEND_FROM ?? "";
  const sendFrom = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{3})?)?Z$/.test(start) ? Date.parse(start) : NaN;
  const testRecipient = process.env.WHATSAPP_TEST_RECIPIENT?.trim();
  if (!Number.isFinite(sendFrom) || (testRecipient && !/^\+[1-9]\d{7,14}$/.test(testRecipient))) return;
  return { sendFrom, testRecipient };
}

function senderFor(kind: Sender["kind"]): Sender | undefined {
  if (kind === "interakt") {
    const accessToken = process.env.INTERAKT_API_KEY;
    if (accessToken) return { kind, accessToken };
  } else {
    const sender = process.env.WHATSAPP_PHONE_NUMBER_ID, accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
    if (sender && accessToken) return { kind, sender, accessToken };
  }
}

async function send(id: string, settings: NonNullable<ReturnType<typeof deliverySettings>>, sender: Sender) {
  const ref = alertRef(id);
  const job = await db.runTransaction(async (tx) => {
    const item = await tx.get(ref);
    if (item.get("status") !== "queued") return null;
    const phone = item.get("phone") as string, uid = item.get("customerId") as string;
    if (settings.testRecipient && phone !== settings.testRecipient) return null;
    const createdAt = item.get("createdAt");
    if (!phone || !uid || !Number.isSafeInteger(createdAt) || createdAt < settings.sendFrom
      || (sender.kind === "interakt" && (!/^\+91[6-9]\d{9}$/.test(phone) || !["confirmed", "ready"].includes(item.get("type"))))) {
      tx.update(ref, { status: "skipped", updatedAt: Date.now() });
      return null;
    }
    const [contact, profile] = await tx.getAll(contactRef(phone), profileRef(uid));
    if (profile.get("deleted") || profile.get("optedIn") !== true || contact.get("optedIn") !== true || contact.get("uid") !== uid) {
      tx.update(ref, { status: "skipped", updatedAt: Date.now() });
      return null;
    }
    tx.update(ref, { status: "sending", updatedAt: Date.now() });
    return { phone, uid, type: item.get("type") as AlertType, reference: item.get("reference") as string, startAt: item.get("startAt") as number | null };
  });
  if (!job) return;
  const permission = await contactRef(job.phone).get();
  if (permission.get("optedIn") !== true || permission.get("uid") !== job.uid) {
    await ref.update({ status: "skipped", updatedAt: Date.now() });
    return;
  }
  const params = [job.reference, ...(job.type !== "ready" && job.startAt !== null ? [visitWhen(job.startAt)] : [])];
  let messageId: string | undefined, status: "unknown" | "failed" = "unknown";
  try {
    const graphVersion = process.env.WHATSAPP_GRAPH_VERSION || "v27.0";
    const usingInterakt = sender.kind === "interakt";
    const endpoint = usingInterakt ? "https://api.interakt.ai/v1/public/message/"
      : "https://graph.facebook.com/" + graphVersion + "/" + sender.sender + "/messages";
    const templateName = templates[job.type];
    const body = usingInterakt
      ? { countryCode: "+91", phoneNumber: job.phone.slice(3), type: "Template",
        template: { name: templateName, languageCode: "en", bodyValues: params } }
      : { messaging_product: "whatsapp", to: job.phone.slice(1), type: "template",
        template: { name: templateName, language: { code: "en" },
          components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] } };
    const response = await fetch(endpoint, {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: (usingInterakt ? "Basic " : "Bearer ") + sender.accessToken, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.ok) {
      const data = await response.json() as { id?: string; result?: boolean; messages?: { id: string }[] };
      if (usingInterakt) {
        if (data.result === true && data.id) messageId = "interakt:" + data.id;
        else if (data.result === false) status = "failed";
      } else messageId = data.messages?.[0]?.id;
    } else if (response.status >= 400 && response.status < 500) status = "failed";
  } catch { /* A timed-out send may have succeeded. Retain it as unknown. */ }
  if (!messageId) {
    await ref.update({ status, updatedAt: Date.now() });
    return;
  }
  const provider = deliveryRef(messageId);
  await db.runTransaction(async (tx) => {
    const delivered = await tx.get(provider);
    tx.set(provider, { alertId: id }, { merge: true });
    tx.update(ref, { status: delivered.get("status") ?? "sent", providerId: messageId, updatedAt: Date.now() });
  });
}
export async function retryAlert(id: string) {
  const ref = alertRef(id);
  await db.runTransaction(async (tx) => {
    const item = await tx.get(ref);
    if (item.get("status") !== "failed") return fail(409, "Only a confirmed delivery failure can be retried.");
    tx.update(ref, { status: "queued", updatedAt: Date.now(), providerId: "" });
  });
  return { queued: true };
}
function queueWorker(kind: Sender["kind"], secret: string) {
  return onDocumentWritten({ document: "notifications/{id}", region, secrets: [secret] }, async (event) => {
    if (event.data?.after.get("status") !== "queued" || event.data.before.get("status") === "queued") return;
    const settings = deliverySettings(kind), sender = senderFor(kind);
    if (settings && sender) await send(event.params.id, settings, sender);
  });
}

export const sendWhatsApp = queueWorker("meta", "WHATSAPP_ACCESS_TOKEN");
export const sendInteraktWhatsApp = queueWorker("interakt", "INTERAKT_API_KEY");

async function reconcile(kind: Sender["kind"]) {
  const settings = deliverySettings(kind), sender = senderFor(kind);
  if (!sender || !settings) return;
  const queue = db.collection("notifications").where("status", "==", "queued");
  const pending = await (settings.testRecipient ? queue.where("phone", "==", settings.testRecipient) : queue).limit(25).get();
  await Promise.all(pending.docs.map((item) => send(item.id, settings, sender)));
  const stalled = await db.collection("notifications").where("status", "==", "sending").limit(25).get();
  for (const candidate of stalled.docs) await db.runTransaction(async (tx) => {
    const item = await tx.get(candidate.ref);
    if (item.get("status") === "sending" && Number(item.get("updatedAt")) < Date.now() - 300_000) {
      tx.update(item.ref, { status: "unknown", updatedAt: Date.now() });
    }
  });
}

const schedule = "every 5 minutes";
export const reconcileWhatsApp = onSchedule({ schedule, region, secrets: ["WHATSAPP_ACCESS_TOKEN"] }, () => reconcile("meta"));
export const reconcileInteraktWhatsApp = onSchedule({ schedule, region, secrets: ["INTERAKT_API_KEY"] }, () => reconcile("interakt"));

async function applyStatus(id: string, status: string) {
  if (!Object.hasOwn(statusRank, status)) return;
  const ref = deliveryRef(id);
  await db.runTransaction(async (tx) => {
    const item = await tx.get(ref), old = item.get("status") as string;
    if ((statusRank[old] ?? 0) >= statusRank[status]) return;
    const alertId = item.get("alertId") as string | undefined;
    const alert = alertId ? await tx.get(alertRef(alertId)) : null;
    tx.set(ref, { status, updatedAt: Date.now() }, { merge: true });
    if (alert?.exists && alert.get("providerId") === id) tx.update(alert.ref, { status, updatedAt: Date.now() });
  });
}
async function stopMessages(phone: string) {
  const contact = contactRef("+" + phone.replace(/^\+/, ""));
  await db.runTransaction(async (tx) => {
    const record = await tx.get(contact);
    const uid = record.get("uid") as string | undefined;
    if (uid) {
      tx.update(contact, { optedIn: false, updatedAt: Date.now() });
      tx.set(profileRef(uid), { optedIn: false, consentAt: Date.now() }, { merge: true });
    }
  });
}

function validSignature(raw: Buffer | undefined, header: string | undefined, secret: string) {
  const signature = header?.match(/^sha256=([a-f\d]{64})$/i)?.[1];
  if (!raw || !signature) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(Buffer.from(signature, "hex"), expected);
}

type Webhook = { entry?: { changes?: { value?: {
  statuses?: { id: string; status: string }[]; messages?: { from: string; text?: { body: string } }[];
} }[] }[] };
export const whatsappWebhook = onRequest({ region, secrets: ["WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"] }, async (request, response) => {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  if (!appSecret || !verifyToken) { response.sendStatus(503); return; }
  if (request.method === "GET") {
    if (request.query["hub.mode"] === "subscribe" && request.query["hub.verify_token"] === verifyToken
      && typeof request.query["hub.challenge"] === "string") response.status(200).send(request.query["hub.challenge"]);
    else response.sendStatus(403);
    return;
  }
  if (request.method !== "POST") { response.sendStatus(405); return; }
  if (!validSignature(request.rawBody, request.get("x-hub-signature-256"), appSecret)) { response.sendStatus(403); return; }
  const payload = request.body as Webhook;
  for (const entry of payload.entry ?? []) for (const change of entry.changes ?? []) {
    for (const item of change.value?.statuses ?? []) if (typeof item.id === "string") await applyStatus(item.id, item.status);
    for (const item of change.value?.messages ?? []) {
      if (/^\+?[1-9]\d{7,14}$/.test(item.from) && /^(stop|unsubscribe)$/i.test(item.text?.body.trim() ?? "")) await stopMessages(item.from);
    }
  }
  response.sendStatus(200);
});

type InteraktEvent = {
  type?: string;
  data?: { customer?: { channel_phone_number?: string }; message?: { id?: string; message_content_type?: string; message?: string } };
};
const interaktStatuses = { message_api_sent: "sent", message_api_delivered: "delivered", message_api_read: "read", message_api_failed: "failed" } as const;

export const interaktWebhook = onRequest({ region, secrets: ["INTERAKT_WEBHOOK_SECRET"] }, async (request, response) => {
  const secret = process.env.INTERAKT_WEBHOOK_SECRET;
  if (!secret) { response.sendStatus(503); return; }
  if (request.method !== "POST") { response.sendStatus(405); return; }
  if (!validSignature(request.rawBody, request.get("Interakt-Signature"), secret)) { response.sendStatus(403); return; }
  const event = request.body as InteraktEvent | undefined;
  const type = event?.type;
  const message = event?.data?.message;
  if (type === "message_received" && message?.message_content_type === "Text"
      && typeof message.message === "string" && /^(stop|unsubscribe)$/i.test(message.message.trim())) {
    const phone = event?.data?.customer?.channel_phone_number;
    if (typeof phone === "string" && /^\+?[1-9]\d{7,14}$/.test(phone)) await stopMessages(phone);
  }
  if (type && Object.hasOwn(interaktStatuses, type) && typeof message?.id === "string") {
    await applyStatus("interakt:" + message.id, interaktStatuses[type as keyof typeof interaktStatuses]);
  }
  response.sendStatus(200);
});
