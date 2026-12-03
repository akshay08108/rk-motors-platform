import { Bell, CalendarDays, CarFront, ChevronRight, ClipboardList, DoorOpen, IndianRupee, LayoutDashboard, Menu, Plus, Settings2, Shield, Users, Wrench, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { collection, doc, onSnapshot, or, query, where, type Query } from "firebase/firestore";
import { errorMessage } from "../../../shared/client";
import { localDateInput, localDay, longDate, minute, parseLocalDateInput, plusDays, timeRange, visitWhen } from "../../../shared/calendar";
import {
  collectionMethodLabels, emergencyBays, initialSettings, isClosed, nextStages, quoteStages, regularBays, rupees, stageLabel,
  type AlertView, type Bay, type BookingSlot, type EmergencyBay, type RegularBay, type Settings, type StaffAccess, type Visit,
} from "../../../shared/domain";
import { auth, connected, firestore, send, staffSignIn } from "./firebase";
import { Brand } from "./public";
import { QuoteEditor, QuoteSummary } from "./quote";
import { CollectVehicle } from "./collection-payment";

type Member = StaffAccess & { uid: string };
type Screen = "Overview" | "Calendar" | "Vehicle jobs" | "Payments" | "WhatsApp" | "Settings" | "Staff";
const links = [
  { label: "Overview", icon: LayoutDashboard }, { label: "Calendar", icon: CalendarDays },
  { label: "Vehicle jobs", icon: ClipboardList }, { label: "Payments", icon: IndianRupee }, { label: "WhatsApp", icon: Bell },
  { label: "Settings", icon: Settings2 }, { label: "Staff", icon: Users },
] as const;

export function StaffApp() {
  const [user, setUser] = useState<User | null | undefined>();
  const [session, setSession] = useState<Member>();
  const [message, setMessage] = useState("");
  useEffect(() => auth ? onAuthStateChanged(auth, setUser) : undefined, []);
  useEffect(() => {
    let live = true;
    setSession(undefined); setMessage("");
    if (user) void send<Member>(user, "staff-join", {}).then(
      (member) => { if (live) setSession(member); },
      (error) => { if (live) setMessage(errorMessage(error)); },
    );
    return () => { live = false; };
  }, [user]);
  if (user && session) return <Dashboard user={user} member={session} />;
  return <main className="signin"><section className="plain-page">
    <Brand /><Shield size={28} className="signin-icon" /><h1>Workshop sign-in</h1>
    <p>{!connected ? "The workshop dashboard will open when the shared backend is enabled." : "Use your invited workshop Google account."}</p>
    {message && <p className="error" role="alert">{message}</p>}
    {!connected && <a className="button" href="/demo#workshop">Try the workshop demo</a>}
    {connected && (user ? <button className="button" onClick={() => void auth?.signOut()}>Sign out</button>
      : <button className="primary button" disabled={user === undefined} onClick={() => void staffSignIn().catch((error) => setMessage(errorMessage(error)))}>Continue with Google</button>)}
  </section></main>;
}

function listen<T>(source: Query, set: (rows: T[]) => void, error: (message: string) => void) {
  return onSnapshot(source, (data) => set(data.docs.map((row) => row.data() as T)), (err) => error(errorMessage(err)));
}

function Dashboard({ user, member }: { user: User; member: Member }) {
  const [screen, setScreen] = useState<Screen>("Overview");
  const [visitList, setVisits] = useState<Visit[]>([]);
  const [settings, setSettings] = useState(initialSettings);
  const [occupancy, setOccupancy] = useState<Partial<Record<EmergencyBay, string>>>({});
  const [staff, setStaff] = useState<StaffAccess[]>([]);
  const [alerts, setAlerts] = useState<AlertView[]>([]);
  const [selected, select] = useState("");
  const [date, setDate] = useState(() => localDay(Date.now()));
  const [newMode, setNewMode] = useState<"book" | "walk-in">();
  const [menu, setMenu] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const manager = member.role === "owner";
  const desk = member.role !== "technician";
  const selectedVisit = visitList.find((visit) => visit.id === selected);

  useEffect(() => {
    if (!firestore) return;
    const database = firestore;
    const visits = collection(database, "visits");
    const assignedVisits = desk ? visits : query(visits, or(
      where("technicianUid", "==", member.uid),
      where("technicianEmail", "==", member.email.toLowerCase()),
    ));
    const dispose = [listen<Visit>(assignedVisits, setVisits, setError)];
    if (desk) dispose.push(
      listen<StaffAccess>(collection(database, "staffAccess"), setStaff, setError),
      listen<AlertView>(collection(database, "notifications"), setAlerts, setError),
      onSnapshot(doc(database, "workshop/settings"), (data) => setSettings((data.data() as Settings | undefined) ?? initialSettings), (err) => setError(errorMessage(err))),
      onSnapshot(doc(database, "workshop/emergency"), (data) => setOccupancy(data.get("occupancy") ?? {}), (err) => setError(errorMessage(err))),
    );
    return () => { for (const unsubscribe of dispose) unsubscribe(); };
  }, [desk, member.uid, member.email]);

  const active = visitList.filter(({ stage }) => stage !== "booked" && !isClosed(stage));
  const booked = visitList.filter(({ stage, startAt }) => stage === "booked" && startAt !== null).sort((a, b) => a.startAt! - b.startAt!);
  const visible = [...visitList].filter((visit) => (showClosed || !isClosed(visit.stage))
    && [visit.vehicle, visit.reference, visit.registration, visit.customerName].some((value) => value.toLowerCase().includes(search.toLowerCase().trim())))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const dayVisits = visitList.filter(({ startAt, stage }) => startAt !== null && localDay(startAt) === date && stage !== "cancelled");
  const collectedPayments = visitList.filter((visit) => visit.stage === "collected" && visit.collection)
    .sort((a, b) => b.collection!.collectedAt - a.collection!.collectedAt);
  const bayJobs = Object.keys(occupancy).length;
  const go = (value: Screen) => { setScreen(value); setMenu(false); setError(""); };

  return <div className="staff-layout">
    {menu && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setMenu(false)} />}
    <aside className={"staff-side" + (menu ? " menu-open" : "")}>
      <div className="side-title"><Brand /><small>Workshop</small></div>
      <nav aria-label="Workshop">{links.filter(({ label }) => (desk || ["Overview", "Vehicle jobs"].includes(label))
        && (manager || !["Settings", "Staff"].includes(label))).map(({ label, icon: Icon }) =>
        <button key={label} type="button" aria-current={screen === label ? "page" : undefined} onClick={() => go(label)}><Icon size={19} />{label}</button>)}</nav>
      <div className="side-account"><small>{member.role}</small><strong>{member.name}</strong><button onClick={() => void auth?.signOut()}><DoorOpen size={17} /> Sign out</button></div>
    </aside>
    <main className="staff-main">
      <header className="staff-top"><button className="menu-button button" aria-label="Open navigation" onClick={() => setMenu(true)}><Menu size={20} /></button>
        <strong>Workshop / {screen}</strong><span className="live-chip">Live workspace</span></header>
      <div className="staff-content">
        <div className="screen-heading"><div><h1>{screen === "Overview" ? "Workshop overview" : screen}</h1>
          <p>{screen === "Overview" ? "See arrivals, repair progress, and bay availability." : screen === "Calendar" ? "Scheduled work and emergency bay occupancy." : ""}</p></div>
          {desk && ["Overview", "Calendar", "Vehicle jobs"].includes(screen) && <div className="actions">
            <button className="button" onClick={() => setNewMode("walk-in")}><CarFront size={18} /> Walk-in</button>
            <button className="button primary" onClick={() => setNewMode("book")}><Plus size={18} /> Appointment</button>
          </div>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {screen === "Overview" && <>
          <div className="stats">
            <Stat title="Vehicles in progress" value={active.length} icon={<CarFront size={21} />} />
            <Stat title="Today’s appointments" value={booked.filter(({ startAt }) => localDay(startAt!) === localDay(Date.now())).length} icon={<CalendarDays size={21} />} />
            <Stat title="Ready for pickup" value={active.filter(({ stage }) => stage === "ready").length} icon={<ClipboardList size={21} />} />
            {desk && <Stat title="Emergency bays used" value={bayJobs + " / 3"} icon={<Wrench size={21} />} />}
          </div>
          <div className="staff-grid"><Panel title="Workshop jobs">
            {active.length ? active.slice(0, 6).map((visit) => <VisitRow key={visit.id} visit={visit} choose={select} />) : <p>No active jobs.</p>}
          </Panel><Panel title="Upcoming appointments">
            {booked.length ? booked.slice(0, 6).map((visit) => <VisitRow key={visit.id} visit={visit} choose={select} />) : <p>No scheduled arrivals.</p>}
          </Panel></div>
        </>}
        {screen === "Vehicle jobs" && <Panel title="Visits">
          <div className="list-filter"><input aria-label="Search visits" placeholder="Search vehicle, registration or reference" value={search} onChange={(event) => setSearch(event.target.value)} />
            <label className="checkbox"><input type="checkbox" checked={showClosed} onChange={(event) => setShowClosed(event.target.checked)} /> Include closed visits</label></div>
          {visible.length ? visible.map((visit) => <VisitRow key={visit.id} visit={visit} choose={select} />) : <p>No matching visits.</p>}
        </Panel>}
        {screen === "Calendar" && <><Panel title="Regular bays"><label className="date-control">Appointment date <input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
          <div className="bay-grid">{regularBays.map((bay) => <article key={bay}><strong>Bay {bay}</strong>
            {settings.disabledBays.includes(bay) && <span className="stage-chip">Offline</span>}
            {!dayVisits.some((visit) => visit.regularBay === bay) && <p>No reservations</p>}
            {dayVisits.filter((visit) => visit.regularBay === bay).sort((a,b) => a.startAt! - b.startAt!).map((visit) =>
              <button key={visit.id} onClick={() => select(visit.id)}><span>{timeRange(visit.startAt!, visit.startAt! + visit.durationMinutes * minute)}</span>{visit.vehicle}</button>)}
          </article>)}</div>
        </Panel><Panel title="Emergency bays"><div className="bay-grid emergency-grid">{emergencyBays.map((bay) => <article key={bay}>
          <strong>Bay {bay}</strong>{occupancy[bay] ? <button onClick={() => select(occupancy[bay]!)}>{visitList.find((visit) => visit.id === occupancy[bay])?.vehicle ?? "Occupied"}</button>
            : <p>{settings.disabledBays.includes(bay) ? "Offline" : "Available for urgent jobs"}</p>}
        </article>)}</div></Panel></>}
        {screen === "Payments" && desk && <Panel title="Collected vehicles">
          {collectedPayments.length ? collectedPayments.map((visit) => {
            const payment = visit.collection!;
            return <button key={visit.id} type="button" className="visit-row" onClick={() => select(visit.id)}>
              <span><strong>{visit.vehicle} · {visit.reference}</strong><small>{visit.registration} · {visitWhen(payment.collectedAt)}</small></span>
              <span className="payment-amount"><strong>{rupees(payment.paidPaise)} paid</strong><small>{payment.outstandingPaise ? rupees(payment.outstandingPaise) + " outstanding" : collectionMethodLabels[payment.method]}</small></span>
              <ChevronRight size={16} />
            </button>;
          }) : <p>Payment records appear here after a vehicle is marked collected.</p>}
        </Panel>}
        {screen === "Settings" && manager && <SettingsPanel key={JSON.stringify(settings)} initial={settings} user={user} />}
        {screen === "Staff" && manager && <StaffPanel list={staff} user={user} />}
        {screen === "WhatsApp" && <Panel title="Delivery status">
          {!alerts.length && <p>No WhatsApp alerts have been queued.</p>}
          {[...alerts].sort((a, b) => b.createdAt - a.createdAt).map((alert) => <div className="alert-row" key={alert.id}>
            <strong>{alert.type}</strong><span>{visitList.find(({ id }) => id === alert.visitId)?.reference ?? "Visit"}</span><span className="stage-chip">{alert.status}</span>
            {alert.status === "failed" && <button className="button" onClick={() => void send(user, "staff-retry-alert", { alertId: alert.id }).catch((err) => setError(errorMessage(err)))}>Retry</button>}
          </div>)}
        </Panel>}
      </div>
    </main>
    {selectedVisit && <VisitDialog key={selected} visit={selectedVisit} user={user} desk={desk} staff={staff} occupancy={occupancy} close={() => select("")}
      openStaff={manager ? () => { select(""); go("Staff"); } : undefined} />}
    {newMode && <NewVisitDialog mode={newMode} settings={settings} occupancy={occupancy} user={user} close={() => setNewMode(undefined)} />}
  </div>;
}

function Stat({ title, value, icon }: { title: string; value: number | string; icon: ReactNode }) {
  return <article className="stat"><span>{icon}</span><p>{title}</p><strong>{value}</strong></article>;
}
export function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="panel"><h2>{title}</h2>{children}</section>;
}
function VisitRow({ visit, choose }: { visit: Visit; choose: (id: string) => void }) {
  return <button className="visit-row" onClick={() => choose(visit.id)}><CarFront size={22} />
    <span><strong>{visit.vehicle}</strong><small>{visit.registration} · {visit.reference}</small></span>
    <span className="stage-chip">{stageLabel[visit.stage]}</span><ChevronRight size={16} /></button>;
}

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <dialog className="edit-dialog" aria-labelledby="dialog-title" ref={(element) => { if (element && !element.open) element.showModal(); }} onCancel={(event) => { event.preventDefault(); close(); }}>
    <header><h2 id="dialog-title">{title}</h2><button className="button" aria-label="Close" type="button" onClick={close}><X size={20} /></button></header>
    {children}
  </dialog>;
}
function useAction() {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState("");
  async function go<T>(operation: () => Promise<T>, success?: string) {
    setBusy(true); setError(""); setMessage("");
    try { const value = await operation(); if (success) setMessage(success); return value; }
    catch (error) { setError(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return { busy, go, feedback: <>{error && <p role="alert" className="error">{error}</p>}{message && <p role="status" className="notice">{message}</p>}</> };
}

function VisitDialog({ visit, desk, user, staff, occupancy, close, openStaff }: {
  visit: Visit; desk: boolean; user: User; staff: StaffAccess[]; occupancy: Partial<Record<EmergencyBay, string>>; close: () => void; openStaff?: () => void;
}) {
  const action = useAction();
  const [claimCode, setClaimCode] = useState("");
  const [cancel, setCancel] = useState(false);
  const [reschedule, setReschedule] = useState(false);
  const [assignmentChoice, setAssignmentChoice] = useState<string | null>(null);
  const technicians = staff.filter(({ enabled, role }) => enabled && role === "technician");
  const assignedStaff = staff.find((person) => visit.technicianEmail
    ? person.email === visit.technicianEmail : Boolean(visit.technicianUid) && person.uid === visit.technicianUid);
  const currentAssignment = visit.technicianEmail ?? assignedStaff?.email ?? (visit.technicianUid ? "_unavailable" : "");
  const technicianChoice = assignmentChoice ?? currentAssignment;
  const unavailableAssignment = currentAssignment && !technicians.some((person) => person.email === currentAssignment);
  const canSaveAssignment = !action.busy && technicianChoice !== currentAssignment
    && (!technicianChoice || technicians.some((person) => person.email === technicianChoice));
  useEffect(() => { setAssignmentChoice(null); }, [currentAssignment]);
  const next = nextStages[visit.stage].filter((stage) => !["cancelled", "collected"].includes(stage) && (desk || stage !== "checked-in"));
  const operate = <T,>(op: string, body: object, confirmed?: string) => action.go(
    () => send<T>(user, op, { visitId: visit.id, ...body }), confirmed,
  );
  return <Dialog title={visit.vehicle + " · " + visit.reference} close={close}>
    <div className="visit-summary"><span className="stage-chip">{stageLabel[visit.stage]}</span><p>{visit.registration} · {visit.serviceName}</p>
      {visit.startAt && <p>Appointment {longDate(visit.startAt)} · {timeRange(visit.startAt, visit.startAt + visit.durationMinutes * minute)} IST{visit.regularBay && " · Bay " + visit.regularBay}</p>}{visit.pickupAt && <p>Estimated pickup {visitWhen(visit.pickupAt)}</p>}</div>
    {action.feedback}
    {desk && !isClosed(visit.stage) && <section><h3>Assignment</h3>
      {!!(technicians.length || currentAssignment) && <form className="form compact" onSubmit={(event) => {
        event.preventDefault();
        if (canSaveAssignment) void operate("staff-details", { technicianEmail: technicianChoice || null }, "Assignment saved.");
      }}>
        <label>Technician<select name="technician" value={technicianChoice} onChange={(event) => setAssignmentChoice(event.target.value)}>
          <option value="">Unassigned</option>
          {unavailableAssignment && <option value={currentAssignment} disabled>{assignedStaff?.name ?? "Previous technician"} (unavailable)</option>}
          {technicians.map((person) => <option key={person.email} value={person.email}>{person.name}{person.uid ? "" : " (invited)"}</option>)}
        </select></label>
        <button className="button primary" disabled={!canSaveAssignment}>Save assignment</button>
      </form>}
      {!technicians.length && <div className="actions">
        <p>{openStaff ? "Add a technician in Staff to assign this job." : "Ask the workshop owner to add a technician."}</p>
        {openStaff && <button className="button" type="button" onClick={openStaff}>Open Staff</button>}
      </div>}
    </section>}
    {!!next.length && <section><h3>Update stage</h3><div className="actions">{next.map((stage) => <button className="button primary" disabled={action.busy} key={stage}
      onClick={() => void operate("staff-stage", { stage }, "Stage saved.")}>{stage === "checked-in" ? "Check in vehicle" : "Mark " + stageLabel[stage].toLowerCase()}</button>)}</div></section>}
    {desk && visit.stage === "ready" && <section><h3>Vehicle collection</h3>
      <CollectVehicle visit={visit} busy={action.busy} save={(details) => void operate("staff-stage", details, "Vehicle collected and payment recorded.")} />
    </section>}
    {desk && visit.collection && <section><h3>Collection record</h3>
      <p>{visitWhen(visit.collection.collectedAt)} · {collectionMethodLabels[visit.collection.method]}</p>
      <p>{rupees(visit.collection.paidPaise)} paid · {rupees(visit.collection.outstandingPaise)} outstanding</p>
      {visit.collection.invoice && <p>External invoice {visit.collection.invoice}</p>}
    </section>}
    {(visit.quote || quoteStages.includes(visit.stage)) && <section><h3>Final quote</h3>
      {visit.quote ? <><QuoteSummary quote={visit.quote} />{!visit.customerId && <p>The customer can see this quote after adding the visit to their account.</p>}</>
        : <QuoteEditor busy={action.busy} send={(items) => operate("staff-send-quote", { items }, "Final quote saved.")} />}
    </section>}
    {desk && visit.stage === "booked" && <section><h3>Manage appointment</h3><div className="actions">
      <button className="button" disabled={action.busy} onClick={() => setReschedule(!reschedule)}>Reschedule</button>
      <button className="button" disabled={action.busy} onClick={() => setCancel(!cancel)}>Cancel appointment</button>
      {cancel && <button className="button danger" disabled={action.busy} onClick={() => void operate("staff-cancel", { confirmed: true }, "Appointment cancelled.")}>Confirm cancellation</button>}
    </div>{reschedule && <form className="form compact" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void operate("staff-reschedule", { startAt: parseLocalDateInput(String(data.get("time"))) }, "Appointment rescheduled.");
    }}><label>New hourly start (IST)<input name="time" type="datetime-local" step={3600} required /></label><button className="button primary" disabled={action.busy}>Save new time</button></form>}</section>}
    {desk && visit.stage !== "booked" && !isClosed(visit.stage) && <section><h3>Emergency bay and tracking</h3><div className="actions">
      {emergencyBays.map((bay) => <button className="button" key={bay} disabled={action.busy || Boolean(occupancy[bay])} onClick={() => void operate("staff-emergency", { bay }, "Emergency bay assigned.")}>Assign {bay}</button>)}
      {visit.emergencyBay && <button className="button" disabled={action.busy} onClick={() => void operate("staff-emergency", { bay: null }, "Emergency bay released.")}>Release {visit.emergencyBay}</button>}
      {!visit.customerId && <button className="button" disabled={action.busy} onClick={async () => {
        const result = await operate<{ code: string }>("staff-claim-code", {});
        if (result) setClaimCode(result.code);
      }}>Issue claim code</button>}
    </div>{claimCode && <p className="notice" role="status">One-time claim code <strong>{claimCode}</strong> · Valid for 24 hours</p>}</section>}
    {desk && !isClosed(visit.stage) && <section><h3>Pickup and staff notes</h3><form className="form" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget), pickup = String(data.get("pickup") ?? "");
      void operate("staff-details", { pickupAt: pickup ? parseLocalDateInput(pickup) : null, note: data.get("note") }, "Job details saved.");
    }}><label>Estimated pickup (IST)<input type="datetime-local" name="pickup" defaultValue={visit.pickupAt ? localDateInput(visit.pickupAt) : ""} /></label>
      <label>Staff notes<textarea name="note" defaultValue={visit.note} maxLength={1600} rows={2} /></label><button className="button primary" disabled={action.busy}>Save job details</button>
    </form></section>}
    {!desk && visit.note && <p>{visit.note}</p>}
  </Dialog>;
}

type StaffBookingReceipt = { id: string; reference: string; bayId: RegularBay; startAt: number; endAt: number };
type StaffSlot = BookingSlot & { nextBay: RegularBay; remainingBays: number };

function NewVisitDialog({ mode, settings, occupancy, user, close }: { mode: "book" | "walk-in"; settings: Settings; occupancy: Partial<Record<EmergencyBay, string>>; user: User; close: () => void }) {
  const action = useAction();
  const [requestId] = useState(() => crypto.randomUUID());
  const [date, setDate] = useState(() => localDay(Date.now()));
  const [serviceId, setServiceId] = useState(() => settings.services.find(({ enabled }) => enabled)?.id ?? "");
  const [slots, setSlots] = useState<StaffSlot[]>();
  const [start, setStart] = useState("");
  const [slotError, setSlotError] = useState("");
  const [reload, setReload] = useState(0);
  const [receipt, setReceipt] = useState<StaffBookingReceipt>();
  const today = localDay(Date.now());
  const chosen = slots?.find((slot) => String(slot.startAt) === start);
  useEffect(() => {
    if (mode !== "book" || receipt || !date || !serviceId) return;
    let active = true;
    void send<{ slots: StaffSlot[] }>(user, "staff-slots", undefined, { service: serviceId, date })
      .then((result) => { if (active) setSlots(result.slots); },
        (error) => { if (active) setSlotError(errorMessage(error)); });
    return () => { active = false; };
  }, [mode, receipt, user, date, serviceId, reload]);
  function reloadSlots() { setSlots(undefined); setStart(""); setSlotError(""); setReload((value) => value + 1); }

  return <Dialog title={mode === "book" ? "New appointment" : "Check in a walk-in"} close={close}>
    {receipt ? <><p className="notice" role="status">Appointment {receipt.reference} confirmed.</p>
      <p>Bay {receipt.bayId} · {timeRange(receipt.startAt, receipt.endAt)} IST</p>
      <button type="button" className="button primary" onClick={close}>Done</button></> : <>
    {action.feedback}<form className="form" onSubmit={async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget));
      if (mode === "book") {
        if (!chosen) return;
        const result = await action.go(() => send<StaffBookingReceipt>(user, "staff-book", { ...data, requestId, startAt: chosen.startAt }));
        if (result) setReceipt(result);
        else reloadSlots();
      } else if (await action.go(() => send(user, "staff-walk-in", data))) close();
    }}>
      <div className="form-row"><label>Customer name<input name="customerName" required maxLength={100} /></label><label>Mobile<input name="phone" type="tel" required /></label></div>
      <div className="form-row"><label>Vehicle model<input name="vehicle" required maxLength={80} /></label><label>Registration<input name="registration" required maxLength={20} /></label></div>
      <label>Service<select name="serviceId" required value={serviceId} onChange={(event) => { setServiceId(event.target.value); reloadSlots(); }}>{settings.services.filter(({ enabled }) => enabled).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
      {mode === "book" ? <>
        <label>Appointment date<input type="date" min={today} max={plusDays(today, 29)} required value={date}
          onChange={(event) => { setDate(event.target.value); reloadSlots(); }} /></label>
        {slotError ? <p role="alert">{slotError} <button type="button" className="button" onClick={reloadSlots}>Refresh times</button></p>
          : <label>Available times (IST)<select required value={start} disabled={!slots?.length} onChange={(event) => setStart(event.target.value)}>
            <option value="">{!date || !serviceId ? "Choose a date and service" : !slots ? "Checking times…" : slots.length ? "Choose a time" : "No times available"}</option>
            {slots?.map((slot) => <option key={slot.startAt} value={slot.startAt}>{timeRange(slot.startAt, slot.endAt)} · Next bay {slot.nextBay} · {slot.remainingBays} free</option>)}
          </select></label>}
      </>
        : <><label>Regular bay<select name="regularBay"><option value="">Unassigned</option>{regularBays.filter((bay) => !settings.disabledBays.includes(bay)).map((bay) => <option key={bay}>{bay}</option>)}</select></label><label>Urgent job bay<select name="emergencyBay"><option value="">No emergency bay assigned</option>
          {emergencyBays.filter((bay) => !occupancy[bay] && !settings.disabledBays.includes(bay)).map((bay) => <option key={bay}>{bay}</option>)}</select></label></>}
      <button type="submit" className="button primary" disabled={action.busy || (mode === "book" && !chosen)}>{mode === "book" ? "Create appointment" : "Check in vehicle"}</button>
    </form></>}
  </Dialog>;
}

function SettingsPanel({ initial, user }: { initial: Settings; user: User }) {
  const [settings, setSettings] = useState(initial);
  const [closures, setClosures] = useState(initial.closures.join(", "));
  const action = useAction();
  const toggle = <T,>(list: T[], value: T) => list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  return <Panel title="Online booking settings"><form className="form" onSubmit={(event) => {
    event.preventDefault(); void action.go(() => send(user, "staff-save-settings", { ...settings, closures: closures.split(",").map((day) => day.trim()).filter(Boolean) }), "Booking settings saved.");
  }}>
    {action.feedback}<label className="checkbox"><input type="checkbox" checked={settings.bookingOpen} onChange={(event) => setSettings({ ...settings, bookingOpen: event.target.checked })} /> Accept online appointments</label>
    <div className="form-row"><label>Opens (IST)<input type="time" value={settings.opens} required onChange={(event) => setSettings({ ...settings, opens: event.target.value })} /></label>
      <label>Closes (IST)<input type="time" value={settings.closes} required onChange={(event) => setSettings({ ...settings, closes: event.target.value })} /></label></div>
    <fieldset><legend>Working days</legend><div className="actions">{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, index) => <label className="checkbox" key={day}><input type="checkbox" checked={settings.days.includes(index)}
      onChange={() => setSettings({ ...settings, days: toggle(settings.days, index) })} />{day}</label>)}</div></fieldset>
    <label>Closure dates (YYYY-MM-DD, separated by commas)<input value={closures} onChange={(event) => setClosures(event.target.value)} /></label>
    <fieldset><legend>Bays offline</legend><div className="actions">{[...regularBays, ...emergencyBays].map((bay) => <label className="checkbox" key={bay}><input type="checkbox" checked={settings.disabledBays.includes(bay)}
      onChange={() => setSettings({ ...settings, disabledBays: toggle<Bay>(settings.disabledBays, bay) })} />{bay}</label>)}</div></fieldset>
    <h3>Services</h3>{settings.services.map((service) => {
      const update = (fields: Partial<typeof service>) => setSettings({ ...settings, services: settings.services.map((item) => item.id === service.id ? { ...item, ...fields } : item) });
      return <fieldset key={service.id}><legend>{service.name || "New service"}</legend>
        <div className="form-row"><label>Service name<input value={service.name} required maxLength={65} onChange={(event) => update({ name: event.target.value })} /></label>
          <label>Minutes<input value={service.durationMinutes} type="number" min={1} max={720} required onChange={(event) => update({ durationMinutes: Number(event.target.value) })} /></label></div>
        <label className="checkbox"><input type="checkbox" checked={service.enabled} onChange={(event) => update({ enabled: event.target.checked })} /> Available for booking</label>
        <div className="actions">{regularBays.map((bay) => <label className="checkbox" key={bay}><input type="checkbox" checked={service.bayIds.includes(bay)} onChange={() => update({ bayIds: toggle(service.bayIds, bay) })} />{bay}</label>)}</div>
      </fieldset>;
    })}
    <div className="actions"><button type="button" className="button" onClick={() => setSettings({ ...settings, services: [...settings.services, { id: crypto.randomUUID(), name: "", durationMinutes: 60, enabled: true, bayIds: [...regularBays] }] })}>Add service</button>
      <button className="button primary" disabled={action.busy}>Save settings</button></div>
  </form></Panel>;
}

function StaffPanel({ list, user }: { list: StaffAccess[]; user: User }) {
  const action = useAction();
  return <Panel title="Workshop access">{action.feedback}
    {list.map((person) => <div key={person.email} className="alert-row"><strong>{person.name}</strong><span>{person.email} · {person.role}</span>
      {person.role !== "owner" && <button className="button" disabled={action.busy} onClick={() => void action.go(() => send(user, "staff-access", { ...person, enabled: !person.enabled }), "Access updated.")}>{person.enabled ? "Disable" : "Enable"}</button>}
    </div>)}
    <form className="form compact" onSubmit={(event) => {
      event.preventDefault();
      void action.go(() => send(user, "staff-access", { ...Object.fromEntries(new FormData(event.currentTarget)), enabled: true }), "Staff access saved.");
    }}><div className="form-row"><label>Name<input name="name" required /></label><label>Google email<input type="email" name="email" required /></label></div>
      <label>Role<select name="role"><option value="reception">Reception</option><option value="technician">Technician</option></select></label>
      <button className="button primary" disabled={action.busy}>Save staff access</button></form>
  </Panel>;
}
