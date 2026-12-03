import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { applicationDefault } from "firebase-admin/app";
import type { Visit } from "../../shared/domain";
import { db, fail, phoneActor, profileRef, record, requireAccount, saveVisit, visitRef, type Actor } from "./storage";

type Credentials = { keyId: string; keySecret: string; webhookSecret: string };
type PaymentLink = {
  id: string; reference_id: string; amount: number; amount_paid: number; currency: string;
  status: string; short_url: string; updated_at: number; notes?: { visitId?: string };
};
type OwnedQuote = Visit & { quote: NonNullable<Visit["quote"]> };
const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST);
const liveCheckout = "https://api.razorpay.com/v1/payment_links";
const customerSite = "https://rk-motors-platform.vercel.app/service";
let secretCache: { expires: number; value: Promise<Credentials | null> } | undefined;

function credentials() {
  if (secretCache && secretCache.expires > Date.now()) return secretCache.value;
  const value = loadCredentials().catch(() => null);
  secretCache = { value, expires: Date.now() + 60_000 };
  return value;
}

async function loadCredentials(): Promise<Credentials | null> {
  let raw = process.env.RK_RAZORPAY;
  if (!raw && !emulator && process.env.GCLOUD_PROJECT) {
    const { access_token } = await applicationDefault().getAccessToken();
    const server = "https://secretmanager.googleapis.com/v1/projects/";
    const path = process.env.GCLOUD_PROJECT + "/secrets/RK_RAZORPAY/versions/latest:access";
    const response = await fetch(server + path, {
      headers: { Authorization: "Bearer " + access_token }, signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const { payload } = await response.json() as { payload: { data: string } };
    raw = Buffer.from(payload.data, "base64").toString("utf8");
  }
  if (!raw) return null;
  const result: Credentials = JSON.parse(raw);
  const keyPattern = emulator ? /^rzp_(live|test)_\w+$/ : /^rzp_live_\w+$/;
  return keyPattern.test(result.keyId) && typeof result.keySecret === "string" && result.keySecret.length >= 8
    && typeof result.webhookSecret === "string" && result.webhookSecret.length >= 16 ? result : null;
}

export async function paymentConfig() {
  return { enabled: Boolean(await credentials()) };
}

async function razorpay<T>(config: Credentials, suffix: string, body?: object): Promise<T> {
  const base = (emulator && process.env.RK_RAZORPAY_TEST_ENDPOINT) || liveCheckout;
  try {
    const response = await fetch(base + suffix, {
      method: body ? "POST" : "GET",
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: "Basic " + Buffer.from(config.keyId + ":" + config.keySecret).toString("base64"),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (response.ok) return await response.json() as T;
  } catch {
    // A timeout can occur after Razorpay has accepted the unique quote reference.
  }
  return fail(502, "Couldn’t reach checkout. Try again shortly.");
}

function matches(link: PaymentLink, visit: OwnedQuote) {
  return /^plink_[a-zA-Z0-9]+$/.test(link.id) && link.reference_id === visit.quote.id
    && link.currency === "INR" && link.amount === visit.quote.totalPaise && link.notes?.visitId === visit.id;
}

async function markPaid(visit: OwnedQuote, link: PaymentLink) {
  if (!matches(link, visit) || link.status !== "paid" || link.amount_paid !== visit.quote.totalPaise) return false;
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(visitRef(visit.id));
    const current = record<Visit>(snapshot);
    if (current?.quote?.id !== visit.quote.id) return false;
    if (!current.quote.paidAt) {
      const now = Date.now();
      const paidAt = Number.isSafeInteger(link.updated_at) && link.updated_at > 0 ? link.updated_at * 1000 : now;
      const collection = current.collection && current.collection.method === "outstanding"
        ? { ...current.collection, method: "upi-online" as const, paidPaise: link.amount_paid, outstandingPaise: 0 }
        : current.collection;
      saveVisit(tx, { ...current, ...(collection ? { collection } : {}), quote: { ...current.quote, paidAt }, updatedAt: now }, "quote-paid", randomUUID());
      tx.set(snapshot.ref.collection("payments").doc(current.quote.id), { provider: "razorpay", linkId: link.id, amountPaise: link.amount_paid, paidAt });
    }
    return true;
  });
}

export async function checkout(actor: Actor, visitId: string, quoteId: string, create: boolean) {
  phoneActor(actor);
  const [account, snapshot] = await db.getAll(profileRef(actor.uid), visitRef(visitId));
  requireAccount(account);
  const visit = record<Visit>(snapshot);
  if (!visit || visit.customerId !== actor.uid || !visit.quote) return fail(404, "Quote not found.");
  if (visit.quote.id !== quoteId) return fail(409, "Open the current quote and try again.");
  if (visit.quote.paidAt) return { paid: true };
  const config = await credentials();
  if (!config) return fail(503, "Online payment is unavailable. Contact reception to pay.");
  if (create && !visit.onlineCheckoutStarted) {
    const paid = await db.runTransaction(async (tx) => {
      const [freshAccount, freshVisit] = await tx.getAll(profileRef(actor.uid), visitRef(visitId));
      requireAccount(freshAccount);
      const current = record<Visit>(freshVisit);
      if (!current || current.customerId !== actor.uid || current.quote?.id !== quoteId) return fail(404, "Quote not found.");
      if (current.quote.paidAt) return true;
      if (!current.onlineCheckoutStarted) tx.update(freshVisit.ref, { onlineCheckoutStarted: true });
      return false;
    });
    if (paid) return { paid: true };
  }
  const quoted = { ...visit, quote: visit.quote };
  const suffix = "?reference_id=" + encodeURIComponent(quoteId);
  const findLink = async () => (await razorpay<{ payment_links: PaymentLink[] }>(config, suffix))
    .payment_links?.find((item) => item.reference_id === quoteId);
  let link = await findLink();
  if (!link && create) {
    try {
      link = await razorpay<PaymentLink>(config, "", {
        amount: quoted.quote.totalPaise, currency: "INR", accept_partial: false, reference_id: quoteId,
        description: "RK Motors Service " + visit.reference, notify: { sms: false, email: false },
        reminder_enable: false, notes: { visitId },
        callback_url: customerSite + "?visit=" + encodeURIComponent(visitId), callback_method: "get",
      });
    } catch (error) {
      // Razorpay enforces reference uniqueness, even across concurrent create attempts.
      link = await findLink();
      if (!link) throw error;
    }
  }
  if (!link) return { paid: false };
  if (!matches(link, quoted)) return fail(502, "Checkout could not be verified. Contact reception.");
  if (await markPaid(quoted, link)) return { paid: true };
  if (!create) return { paid: false };
  if (link.status !== "created" || !/^https:\/\/rzp\.io\/[a-zA-Z0-9/_-]+$/.test(link.short_url)) {
    return fail(409, "This payment link is unavailable. Contact reception.");
  }
  return { paid: false, url: link.short_url };
}

export async function paymentWebhook(raw: Buffer | undefined, signature: string, body: unknown) {
  const config = await credentials();
  if (!config) return fail(503, "Checkout is unavailable.");
  if (!raw || !/^[0-9a-f]{64}$/i.test(signature)) return fail(401, "Invalid webhook signature.");
  const expected = createHmac("sha256", config.webhookSecret).update(raw).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return fail(401, "Invalid webhook signature.");
  const event = body as { event?: string; payload?: { payment_link?: { entity?: PaymentLink } } };
  const link = event?.payload?.payment_link?.entity;
  if (event?.event !== "payment_link.paid" || !link || !/^plink_[a-zA-Z0-9]+$/.test(link.id)) return;
  const id = link.notes?.visitId;
  if (!id || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return;
  const visit = record<Visit>(await visitRef(id).get());
  if (!visit?.quote || visit.quote.paidAt || !matches(link, { ...visit, quote: visit.quote })) return;
  const verifiedLink = await razorpay<PaymentLink>(config, "/" + link.id);
  if (!await markPaid({ ...visit, quote: visit.quote }, verifiedLink)) return fail(409, "The payment could not be verified.");
}
