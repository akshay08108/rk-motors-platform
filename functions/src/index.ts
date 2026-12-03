import { onRequest } from "firebase-functions/v2/https";
import { configRef, fail, identity, key, nowSettings, Problem, staff, staffDesk, staffOwner } from "./storage";
import { book, cancel, catalog, reschedule, slots } from "./schedule";
import { changeEmergency, changeStage, claim, consent, deleteCustomer, issueClaim, jobDetails, joinStaff, updateAccess, updateSettings, walkIn } from "./workshop";
import { sendQuote } from "./quotes";
import { checkout, paymentConfig, paymentWebhook } from "./payments";
import { retryAlert } from "./whatsapp";
export { interaktWebhook, reconcileInteraktWhatsApp, reconcileWhatsApp, sendInteraktWhatsApp, sendWhatsApp, whatsappWebhook } from "./whatsapp";

const getOps = new Set(["catalog", "slots", "staff-settings", "staff-slots", "payment-config"]);
const customerOps = new Set(["book", "cancel", "claim", "consent", "delete-account", "quote-checkout", "quote-payment-status"]);
export const workshopApi = onRequest({ region: "asia-south1", cors: true }, async (request, response) => {
  response.set("Cache-Control", "private, no-store");
  try {
    const op = request.query.op;
    if (typeof op !== "string") return fail(404, "Workshop operation not found.");
    if (request.method !== (getOps.has(op) ? "GET" : "POST")) return fail(405, "Method not allowed.");
    if ((request.rawBody?.length ?? 0) > 24_000) return fail(413, "The request is too large.");
    const body = (request.body ?? {}) as Record<string, unknown>;
    if (Array.isArray(body) || typeof body !== "object") return fail(422, "Invalid request.");
    const date = () => request.query.date as string;
    const service = () => request.query.service as string;
    if (op === "catalog") { response.json(await catalog()); return; }
    if (op === "slots") { response.json(await slots(service(), date())); return; }
    if (op === "payment-config") { response.json(await paymentConfig()); return; }
    if (op === "razorpay-webhook") {
      await paymentWebhook(request.rawBody, request.get("X-Razorpay-Signature") ?? "", body);
      response.status(204).end(); return;
    }
    const actor = await identity(request.get("Authorization") ?? "");
    if (customerOps.has(op)) {
      switch (op) {
        case "book": response.status(201).json(await book(actor, body, false)); return;
        case "cancel": response.json(await cancel(actor, key(body.visitId), false, body.confirmed === true)); return;
        case "claim": response.json(await claim(actor, body.code)); return;
        case "consent": response.json(await consent(actor, body.optedIn)); return;
        case "quote-checkout":
        case "quote-payment-status": response.json(await checkout(actor, key(body.visitId), key(body.quoteId), op === "quote-checkout")); return;
        case "delete-account": response.json(await deleteCustomer(actor, body.confirmed === true)); return;
      }
    }
    const member = await staff(actor);
    if (op === "staff-join") { response.json(await joinStaff(actor, member)); return; }
    if (op === "staff-stage") { response.json(await changeStage(key(body.visitId), body, member)); return; }
    if (op === "staff-send-quote") { response.json(await sendQuote(key(body.visitId), body.items, member)); return; }
    staffDesk(member);
    switch (op) {
      case "staff-slots": response.json(await slots(service(), date(), true)); return;
      case "staff-settings": response.json(nowSettings(await configRef.get())); return;
      case "staff-save-settings": staffOwner(member); response.json(await updateSettings(body)); return;
      case "staff-access": staffOwner(member); response.json(await updateAccess(body)); return;
      case "staff-book": response.status(201).json(await book(actor, body, true)); return;
      case "staff-reschedule": response.json(await reschedule(key(body.visitId), body.startAt)); return;
      case "staff-cancel": response.json(await cancel(actor, key(body.visitId), true, body.confirmed === true)); return;
      case "staff-walk-in": response.status(201).json(await walkIn(body)); return;
      case "staff-claim-code": response.json(await issueClaim(key(body.visitId))); return;
      case "staff-details": response.json(await jobDetails(key(body.visitId), body)); return;
      case "staff-emergency": response.json(await changeEmergency(key(body.visitId), body.bay)); return;
      case "staff-retry-alert": response.json(await retryAlert(key(body.alertId))); return;
      default: return fail(404, "Workshop operation not found.");
    }
  } catch (error) {
    if (!(error instanceof Problem)) console.error("Workshop operation failed", { operation: request.query.op, code: (error as { code?: unknown }).code });
    response.status(error instanceof Problem ? error.status : 500).json({ error: error instanceof Problem ? error.message : "The workshop service is temporarily unavailable." });
  }
});
