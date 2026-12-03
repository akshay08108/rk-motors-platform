import { onAuthStateChanged, RecaptchaVerifier, signInWithPhoneNumber, type ConfirmationResult, type User } from "firebase/auth";
import { collection, onSnapshot } from "firebase/firestore";
import { ArrowLeft, CalendarDays, CheckCircle2, ChevronRight, ClipboardList, Clock3, Smartphone } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { customerCanCancel, localDay, longDate, plusDays, shortTime, timeRange, visitWhen } from "../../../shared/calendar";
import { cancellationNotice, isClosed, latePickupPhone, stageLabel, type BookingSlot, type Service, type VisitView } from "../../../shared/domain";
import { ApiError, errorMessage } from "../../../shared/client";
import { connected, customerFirebase, emulator, publicServiceRequest, send } from "./firebase";
import { Brand } from "./public";
import { QuoteSummary } from "./quote";
import "./customer-service.css";

type Catalog = { open: boolean; services: Pick<Service, "id" | "name" | "durationMinutes">[] };
type Receipt = { id: string; reference: string; startAt: number };
type Screen = "book" | "visits" | "verify";
type VisitState = { uid: string; rows: VisitView[]; status: "loading" | "live" | "cached" | "error" };
const emptyVehicle = { customerName: "", vehicle: "", registration: "" };
const { auth, firestore } = customerFirebase();
const accountPage = location.pathname.replace(/\/$/, "") === "/service/account";
const returnVisit = new URLSearchParams(location.search).get("visit");
const paymentReturn = Boolean(returnVisit && new URLSearchParams(location.search).has("razorpay_payment_link_id"));

function authMessage(error: unknown) {
  switch ((error as { code?: string })?.code) {
    case "auth/invalid-verification-code": return "That code is incorrect. Check the SMS and try again.";
    case "auth/code-expired":
    case "auth/session-expired": return "That code has expired. Request a new one.";
    case "auth/too-many-requests": return "There have been too many attempts. Wait a few minutes before trying again.";
    case "auth/captcha-check-failed": return "Phone verification couldn’t start. Please try again.";
    case "auth/network-request-failed": return "Check your internet connection and try again.";
    default: return "Phone verification could not finish. Check your number and try again.";
  }
}

function PhoneVerification({ onVerified, onBack, account }: {
  account?: boolean;
  onVerified: (user: User) => void;
  onBack: () => void;
}) {
  const [phone, setPhone] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationResult>();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const captcha = useRef<RecaptchaVerifier | null>(null);
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => () => { captcha.current?.clear(); }, []);
  useEffect(() => {
    if (!resendAt) return;
    const timeout = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= resendAt) window.clearInterval(timeout);
    }, 1000);
    return () => window.clearInterval(timeout);
  }, [resendAt]);

  async function requestCode() {
    if (!auth || !container.current || busy) return;
    const digits = phone.trim().replace(/[ ()-]/g, "");
    const number = /^[6-9]\d{9}$/.test(digits) ? "+91" + digits : digits;
    if (!/^\+91[6-9]\d{9}$/.test(number)) {
      setMessage("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      if (emulator) auth.settings.appVerificationDisabledForTesting = true;
      captcha.current?.clear();
      captcha.current = new RecaptchaVerifier(auth, container.current, { size: "invisible" });
      const next = await signInWithPhoneNumber(auth, number, captcha.current);
      setConfirmation(next);
      setCode("");
      setNow(Date.now());
      setResendAt(Date.now() + 60_000);
    } catch (error) {
      setMessage(authMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!confirmation) return requestCode();
    setBusy(true);
    setMessage("");
    try {
      const result = await confirmation.confirm(code);
      onVerified(result.user);
    } catch (error) {
      setMessage(authMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const remaining = Math.max(0, Math.ceil((resendAt - now) / 1000));
  return <section className="service-card service-verify" aria-labelledby="verify-title">
    <button className="service-back" type="button" onClick={onBack} disabled={busy}><ArrowLeft size={17} /> Back</button>
    <div className="service-icon"><Smartphone size={23} /></div>
    <h2 id="verify-title">{confirmation ? "Enter your SMS code" : account ? "Sign in or sign up" : "Verify your mobile number"}</h2>
    <p className="service-muted">{confirmation ? "Use the six-digit code sent to " + phone + "." : account ? "Enter your mobile number. We’ll text you a code to sign in or create your account." : "Use the same number you gave the workshop."}</p>
    <form className="service-form" onSubmit={(event) => void submit(event)}>
      {confirmation ? <label>SMS code<input key="otp" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
        autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoFocus required /></label>
        : <label>Mobile number<input key="phone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)}
          autoComplete="tel" placeholder="10-digit Indian number" maxLength={20} autoFocus required /></label>}
      {message && <p className="error" role="alert">{message}</p>}
      <button className="primary button" disabled={!connected || busy}>{busy ? "Please wait…" : confirmation ? "Verify code" : "Send SMS code"}</button>
    </form>
    {confirmation && <div className="service-actions">
      <button className="button" type="button" disabled={busy || remaining > 0} onClick={() => void requestCode()}>
        {remaining ? "Resend in " + remaining + "s" : "Resend code"}
      </button>
      <button className="button" type="button" disabled={busy} onClick={() => { setConfirmation(undefined); setMessage(""); setResendAt(0); }}>
        Change number
      </button>
    </div>}
    <div ref={container} />
  </section>;
}

function VisitDetails({ visit, user, online, busy, cancel }: {
  visit: VisitView; user: User; online: boolean; busy: boolean; cancel: (visit: VisitView) => Promise<boolean>;
}) {
  const [confirm, setConfirm] = useState(false);
  return <article className="service-visit" aria-labelledby="service-vehicle-title">
    <div className="service-visit-head">
      <div><h3 id="service-vehicle-title">{visit.vehicle}</h3><p>{visit.registration} · {visit.reference}</p></div>
      <strong className="stage-chip" aria-live="polite">{stageLabel[visit.stage]}</strong>
    </div>
    <dl className="service-details">
      <div><dt>Service</dt><dd>{visit.serviceName}</dd></div>
      {visit.startAt && <div><dt>Appointment</dt><dd>{visitWhen(visit.startAt)}</dd></div>}
      {visit.stage !== "booked" && !isClosed(visit.stage) && <div><dt>Estimated pickup</dt><dd>{visit.pickupAt ? visitWhen(visit.pickupAt) : "Pending"}</dd></div>}
      <div><dt>Last updated</dt><dd>{visitWhen(visit.updatedAt)}</dd></div>
    </dl>
    {visit.stage === "ready" && <div className="service-pickup-contact">
      <p>Running late for pickup?</p>
      <a className="button" href={latePickupPhone.uri}>Call mechanic · {latePickupPhone.label}</a>
    </div>}
    {visit.quote && <CustomerQuote key={visit.quote.id} visit={visit} user={user} online={online} />}
    <h4>Visit timeline</h4>
    <ol className="service-timeline">
      {[...visit.timeline].reverse().map(({ stage, at }, index) => <li key={at + "-" + index}>
        <span>{stageLabel[stage]}</span><time dateTime={new Date(at).toISOString()}>{visitWhen(at)}</time>
      </li>)}
    </ol>
    {customerCanCancel(visit) && (confirm ? <div className="service-cancellation">
      <p>{cancellationNotice}</p>
      <div className="service-actions">
        <button type="button" className="button" disabled={busy} onClick={() => setConfirm(false)}>Keep appointment</button>
        <button type="button" className="button danger" disabled={busy} onClick={() => void cancel(visit).then((done) => { if (done) setConfirm(false); })}>Cancel appointment</button>
      </div>
    </div> : <button type="button" className="button" onClick={() => setConfirm(true)}>Cancel appointment</button>)}
  </article>;
}

function CustomerQuote({ visit, user, online }: { visit: VisitView; user: User; online: boolean }) {
  const quote = visit.quote!;
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!online || quote.paidAt) return;
    let active = true;
    void publicServiceRequest<{ enabled: boolean }>("payment-config").then(
      (result) => { if (active) setEnabled(result.enabled); },
      () => { if (active) setEnabled(false); },
    );
    return () => { active = false; };
  }, [online, quote.paidAt]);

  useEffect(() => {
    if (!enabled || !online || !paymentReturn || returnVisit !== visit.id || quote.paidAt) return;
    const check = () => send<{ paid: boolean }>(user, "quote-payment-status", { visitId: visit.id, quoteId: quote.id });
    void check().catch(() => {});
    const timer = window.setInterval(() => { void check().catch(() => {}); }, 5000);
    const stop = window.setTimeout(() => window.clearInterval(timer), 60_000);
    return () => { window.clearInterval(timer); window.clearTimeout(stop); };
  }, [enabled, online, user, visit.id, quote.id, quote.paidAt]);

  async function checkout(create: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const result = await send<{ paid: boolean; url?: string }>(user, create ? "quote-checkout" : "quote-payment-status", {
        visitId: visit.id, quoteId: quote.id,
      });
      if (result.url) location.assign(result.url);
      else setMessage(result.paid ? "Payment confirmed." : "Payment is still pending.");
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="Final quote" className="service-quote">
    <h4>Final quote</h4>
    <QuoteSummary quote={quote} />
    {!quote.paidAt && (!online ? <p>Reconnect to pay online.</p> : enabled === false
      ? <p>Online payment is unavailable. Contact reception to pay.</p>
      : enabled && <div className="service-actions">
        <button type="button" className="button primary" disabled={busy} onClick={() => void checkout(true)}>Pay by UPI</button>
        <button type="button" className="button" disabled={busy} onClick={() => void checkout(false)}>Check payment status</button>
      </div>)}
    {!quote.paidAt && message && <p role="status">{message}</p>}
  </section>;
}

export default function CustomerService() {
  const [screen, setScreen] = useState<Screen>(() => accountPage ? "verify" : location.hash === "#visits" || returnVisit ? "visits" : "book");
  const [authTarget, setAuthTarget] = useState<"book" | "visits">(accountPage ? "visits" : "book");
  const [user, setUser] = useState<User | null | undefined>(auth ? undefined : null);
  const [catalog, setCatalog] = useState<Catalog>();
  const [catalogError, setCatalogError] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [date, setDate] = useState(() => localDay(Date.now()));
  const [slots, setSlots] = useState<BookingSlot[]>();
  const [slotError, setSlotError] = useState("");
  const [startAt, setStartAt] = useState<number>();
  const [vehicle, setVehicle] = useState(emptyVehicle);
  const [refresh, setRefresh] = useState(0);
  const [visitState, setVisitState] = useState<VisitState>();
  const [selectedVisitId, setSelectedVisitId] = useState(returnVisit ?? "");
  const [receipt, setReceipt] = useState<(Receipt & { vehicle: string })>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimCode, setClaimCode] = useState("");
  const bookingAttempt = useRef<{ fingerprint: string; id: string } | null>(null);
  const uid = user?.uid;
  const today = localDay(Date.now());
  const rows = visitState?.uid === uid ? visitState?.rows ?? [] : [];
  const visit = rows.find((item) => item.id === selectedVisitId) ?? rows[0];
  const stageSync = visitState?.uid === uid ? visitState?.status ?? "loading" : "loading";
  const service = catalog?.services.find((item) => item.id === serviceId);
  const slot = slots?.find((item) => item.startAt === startAt);

  useEffect(() => auth ? onAuthStateChanged(auth, (next) => setUser(next?.phoneNumber ? next : null)) : undefined, []);
  useEffect(() => {
    if (accountPage && user && screen === "verify") chooseScreen("visits");
  }, [screen, user]);

  useEffect(() => {
    if (!uid || !firestore) return;
    setVisitState((state) => ({ uid, rows: state?.uid === uid ? state.rows : [], status: "loading" }));
    return onSnapshot(collection(firestore, "customerAccounts", uid, "visits"), { includeMetadataChanges: true }, (snapshot) => {
      const rows = snapshot.docs.map((document) => document.data() as VisitView).sort((a, b) =>
        Number(isClosed(a.stage)) - Number(isClosed(b.stage)) || b.updatedAt - a.updatedAt,
      );
      setVisitState({ uid, rows, status: snapshot.metadata.fromCache ? "cached" : "live" });
    }, () => {
      setVisitState((state) => ({ uid, rows: state?.uid === uid ? state.rows : [], status: "error" }));
    });
  }, [uid, refresh]);

  useEffect(() => {
    if (screen !== "book" || !connected) return;
    let current = true;
    setCatalogError("");
    void publicServiceRequest<Catalog>("catalog").then((result) => {
      if (!current) return;
      setCatalog(result);
      setServiceId((old) => result.services.some((entry) => entry.id === old) ? old : result.services[0]?.id ?? "");
    }, () => { if (current) setCatalogError("Couldn’t load workshop services. Try again."); });
    return () => { current = false; };
  }, [screen, refresh]);

  useEffect(() => {
    if (screen !== "book" || !serviceId || !catalog?.open || !date) return;
    let current = true;
    setSlots(undefined);
    setSlotError("");
    void publicServiceRequest<{ slots: BookingSlot[] }>("slots", { service: serviceId, date }).then((result) => {
      if (current) setSlots(result.slots);
    }, (failure) => { if (current) setSlotError(errorMessage(failure)); });
    return () => { current = false; };
  }, [screen, serviceId, date, refresh, catalog?.open]);

  useEffect(() => {
    const reconnect = () => setRefresh((old) => old + 1);
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);

  function chooseScreen(target: "book" | "visits") {
    if (location.pathname === "/service/account") history.replaceState(null, "", "/service" + (target === "visits" ? "#visits" : ""));
    setScreen(target);
    setError("");
    setNotice("");
    setReceipt(undefined);
  }

  function verifyFor(target: "book" | "visits") {
    setAuthTarget(target);
    setScreen("verify");
    setError("");
    setNotice("");
  }

  async function action<T>(work: () => Promise<T>): Promise<T | undefined> {
    if (busy) return;
    setError("");
    setNotice("");
    setBusy(true);
    try { return await work(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }

  async function book(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!slot || !catalog?.open || user === undefined) return;
    const details = { ...vehicle, serviceId, startAt: slot.startAt };
    if (!details.customerName.trim() || !details.vehicle.trim() || details.registration.trim().length < 2) {
      setError("Enter your name, vehicle model, and registration number.");
      return;
    }
    if (!user) return verifyFor("book");
    await action(async () => {
      const fingerprint = JSON.stringify(details);
      if (bookingAttempt.current?.fingerprint !== fingerprint) {
        bookingAttempt.current = { fingerprint, id: crypto.randomUUID() };
      }
      try {
        const result = await send<Receipt>(user, "book", { ...details, requestId: bookingAttempt.current.id });
        setReceipt({ ...result, vehicle: vehicle.vehicle.trim() });
        setSelectedVisitId(result.id);
        setVehicle(emptyVehicle);
        setStartAt(undefined);
        setScreen("visits");
        bookingAttempt.current = null;
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 409) {
          setStartAt(undefined);
          setRefresh((old) => old + 1);
        }
        throw failure;
      }
    });
  }

  async function claim(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    const result = await action(() => send<{ id: string }>(user, "claim", { code: claimCode }));
    if (result) {
      setSelectedVisitId(result.id);
      setClaimCode("");
      setClaiming(false);
      setNotice("Your walk-in has been added to My Visits.");
    }
  }

  async function cancel(item: VisitView) {
    if (!user) return false;
    return Boolean(await action(async () => {
      await send(user, "cancel", { visitId: item.id, confirmed: true });
      setNotice("Your appointment was cancelled.");
      return true;
    }));
  }

  return <div className="public-site service-site">
    <header className="public-top">
      <Brand />
      {user ? <button className="button" disabled={busy} onClick={() => void action(async () => {
        await auth?.signOut();
        setReceipt(undefined);
        setVisitState(undefined);
        setSelectedVisitId("");
        setClaiming(false);
        setClaimCode("");
      })}>Sign out</button> : screen !== "verify" && <a className="button" href="/service/account">Sign in / Sign up</a>}
    </header>
    <main className="service-main">
      <div className="service-hero">
        <p>RK Motors Service</p>
        <h1>Book a service.<br />Track your car.</h1>
        <nav aria-label="Customer service">
          <button type="button" aria-current={screen === "book" ? "page" : undefined} onClick={() => chooseScreen("book")}><CalendarDays size={19} /> Book a service</button>
          <button type="button" aria-current={screen === "visits" ? "page" : undefined} onClick={() => chooseScreen("visits")}><ClipboardList size={19} /> My Visits</button>
        </nav>
      </div>
      {!connected && <p className="error" role="alert">The workshop service is temporarily unavailable.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}

      {screen === "verify" && <PhoneVerification account={accountPage && authTarget === "visits"} onBack={() => chooseScreen(accountPage ? "book" : authTarget)} onVerified={(verified) => {
        setUser(verified);
        chooseScreen(authTarget);
        if (authTarget === "book") setNotice("Mobile number verified. Confirm your appointment below.");
      }} />}

      {screen === "book" && <section className="service-card" aria-labelledby="book-title">
        <h2 id="book-title">Book a service</h2>
        {catalogError ? <div className="service-empty"><p role="alert">{catalogError}</p><button className="button" type="button" onClick={() => setRefresh((old) => old + 1)}>Try again</button></div>
          : connected && !catalog ? <p role="status">Loading workshop availability…</p>
          : catalog && !catalog.open ? <div className="service-empty">
            <span className="service-icon"><Clock3 size={23} /></span>
            <p>Online booking is currently closed.</p>
            {import.meta.env.VITE_WORKSHOP_PHONE && <a className="button" href={"tel:" + import.meta.env.VITE_WORKSHOP_PHONE}>Call reception</a>}
            <button className="button" type="button" onClick={() => setRefresh((old) => old + 1)}>Check availability</button>
          </div> : catalog && !catalog.services.length ? <p className="service-muted">No services are available for online booking.</p>
          : catalog?.open && <form className="service-form" onSubmit={(event) => void book(event)}>
            <div className="service-grid">
              <label>Service<select value={serviceId} onChange={(event) => { setServiceId(event.target.value); setSlots(undefined); setStartAt(undefined); }} required>
                {catalog.services.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.durationMinutes} min</option>)}
              </select></label>
              <label>Appointment date<input type="date" min={today} max={plusDays(today, 29)} value={date}
                onChange={(event) => { setDate(event.target.value); setSlots(undefined); setStartAt(undefined); }} required /></label>
            </div>
            <fieldset>
              <legend>Available times <small>IST</small></legend>
              {slotError ? <div className="service-empty"><p role="alert">{slotError}</p><button className="button" type="button" onClick={() => setRefresh((old) => old + 1)}>Refresh times</button></div>
                : !date ? <p className="service-muted">Choose a date to see its available times.</p>
                : !slots ? <p role="status">Checking available times…</p>
                : !slots.length ? <p className="service-muted">No available times on this date. Try another day.</p>
                : <div className="service-slots">{slots.map((entry) =>
                  <button className="button" type="button" key={entry.startAt} aria-pressed={entry.startAt === startAt}
                    disabled={busy} onClick={() => setStartAt(entry.startAt)}>{shortTime(entry.startAt)}</button>
                )}</div>}
            </fieldset>
            {slot && <>
              <p className="service-summary"><CalendarDays size={19} /><span><strong>{service?.name}</strong>{longDate(slot.startAt)} · {timeRange(slot.startAt, slot.endAt)} IST</span></p>
              <label>Your name<input value={vehicle.customerName} onChange={(event) => setVehicle({ ...vehicle, customerName: event.target.value })}
                autoComplete="name" maxLength={100} required /></label>
              <div className="service-grid">
                <label>Vehicle model<input value={vehicle.vehicle} onChange={(event) => setVehicle({ ...vehicle, vehicle: event.target.value })}
                  maxLength={80} required /></label>
                <label>Registration number<input value={vehicle.registration} onChange={(event) => setVehicle({ ...vehicle, registration: event.target.value })}
                  autoCapitalize="characters" maxLength={20} required /></label>
              </div>
              <button className="primary button" disabled={busy || user === undefined}>{busy ? "Confirming…" : user ? "Confirm appointment" : "Verify mobile number"}</button>
            </>}
          </form>}
      </section>}

      {screen === "visits" && <section className="service-card" aria-labelledby="visits-title">
        <div className="service-section-heading"><h2 id="visits-title">My Visits</h2>{user && stageSync === "live" && <span className="service-live">Live updates</span>}</div>
        {receipt && <p className="service-receipt" role="status"><CheckCircle2 size={23} /><span><strong>Appointment confirmed</strong>
          {receipt.vehicle} · {receipt.reference}<br />{visitWhen(receipt.startAt)}</span></p>}
        {user === undefined ? <p role="status">Checking sign-in…</p> : !user ? <div className="service-empty">
          <p>Verify your mobile number to see your appointments and repair updates.</p>
          <button className="primary button" type="button" disabled={!connected} onClick={() => verifyFor("visits")}>Verify mobile number</button>
        </div> : <>
          {stageSync === "loading" && <p role="status">Looking up your visits…</p>}
          {stageSync === "cached" && <p className="notice" role="status">Connection unavailable. Showing the last known updates.</p>}
          {stageSync === "error" && <div className="service-empty">
            <p role="alert">Couldn’t get live updates.</p><button className="button" type="button" onClick={() => setRefresh((old) => old + 1)}>Try again</button>
          </div>}
          {!rows.length && stageSync === "live" && <p className="service-muted">You don’t have any visits yet.</p>}
          {rows.length > 1 && <label className="service-select-visit">Select a visit<select value={visit?.id ?? ""} onChange={(event) => setSelectedVisitId(event.target.value)}>
            {rows.map((row) => <option key={row.id} value={row.id}>{row.vehicle} · {row.reference}</option>)}
          </select></label>}
          {visit && <VisitDetails key={visit.id} visit={visit} user={user} online={stageSync === "live"} busy={busy} cancel={cancel} />}
          {!claiming ? <button className="button" type="button" onClick={() => { setClaiming(true); setError(""); }}>Add a walk-in visit <ChevronRight size={16} /></button>
            : <form className="service-form service-claim" onSubmit={(event) => void claim(event)}>
              <label>One-time code from reception<input value={claimCode} onChange={(event) => setClaimCode(event.target.value.toUpperCase())}
                autoCapitalize="characters" maxLength={12} required /></label>
              <div className="service-actions">
                <button className="primary button" disabled={busy}>Add visit</button>
                <button className="button" type="button" disabled={busy} onClick={() => { setClaiming(false); setClaimCode(""); setError(""); }}>Back</button>
              </div>
            </form>}
        </>}
      </section>}
    </main>
    <footer className="public-footer"><span>RK Motors Service</span><nav aria-label="Account information">
      <a href="/privacy">Privacy</a><a href="/delete-account">Delete account</a>
    </nav></footer>
  </div>;
}
