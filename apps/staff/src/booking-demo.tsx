import { useState, useSyncExternalStore } from "react";
import { ArrowLeft, CalendarDays, ChevronRight, ClipboardList, Clock3, Wrench } from "lucide-react";
import { availability, chooseRegularBay, localDay, longDate, midnight, plusDays, shortTime, visitWhen } from "../../../shared/calendar";
import { initialSettings, isClosed, nextStages, stageLabel, type RegularBay, type Stage } from "../../../shared/domain";
import { Brand } from "./public";
import "./booking-demo.css";

const storageKey = "rk-motors-booking-demo-v1";
const settings = { ...initialSettings, bookingOpen: true, days: [0, 1, 2, 3, 4, 5, 6] };
const vehicles = ["Sample hatchback", "Sample SUV", "Sample saloon"];

type DemoVisit = {
  id: string;
  reference: string;
  vehicle: string;
  serviceName: string;
  bayId: RegularBay;
  startAt: number;
  endAt: number;
  stage: Stage;
  updatedAt: number;
  history: { stage: Stage; at: number }[];
};

function snapshot() {
  try {
    return localStorage.getItem(storageKey) ?? "[]";
  } catch {
    return "[]";
  }
}

function readVisits(value: string): DemoVisit[] {
  try {
    const visits = JSON.parse(value);
    return Array.isArray(visits) ? visits : [];
  } catch {
    return [];
  }
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) listener();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(storageKey, listener);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(storageKey, listener);
  };
}

async function changeVisits(change: (visits: DemoVisit[]) => DemoVisit[]) {
  const save = () => {
    localStorage.setItem(storageKey, JSON.stringify(change(readVisits(snapshot()))));
    window.dispatchEvent(new Event(storageKey));
  };
  if (navigator.locks) await navigator.locks.request(storageKey, save);
  else save();
}

function reservations(visits: DemoVisit[]) {
  return visits.filter(({ stage }) => !isClosed(stage)).map(({ id, bayId, startAt, endAt }) => ({ visitId: id, bayId, startAt, endAt }));
}

export default function BookingDemo() {
  const visits = readVisits(useSyncExternalStore(subscribe, snapshot));
  const today = localDay(Date.now());
  const [serviceId, setService] = useState(settings.services[0].id);
  const [date, setDate] = useState(() => plusDays(today, 1));
  const [startAt, setStartAt] = useState<number>();
  const [vehicle, setVehicle] = useState(vehicles[0]);
  const [selectedId, setSelectedId] = useState("");
  const [bookingMessage, setBookingMessage] = useState("");
  const [workshopMessage, setWorkshopMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const service = settings.services.find(({ id }) => id === serviceId) ?? settings.services[0];
  const slots = availability(date, service, settings, reservations(visits), Date.now());
  const slot = slots.find((entry) => entry.startAt === startAt);
  const selected = visits.find(({ id }) => id === selectedId) ?? visits[0];

  async function book() {
    if (!slot || saving) return;
    setSaving(true);
    setBookingMessage("");
    try {
      const id = crypto.randomUUID();
      const reference = "DEMO-" + id.slice(0, 6).toUpperCase();
      await changeVisits((current) => {
        const used = reservations(current);
        const stillAvailable = availability(date, service, settings, used, Date.now()).find((entry) => entry.startAt === slot.startAt);
        const bayId = stillAvailable && chooseRegularBay(service, settings, used, stillAvailable);
        if (!bayId) throw new Error("That time just filled up. Choose another.");
        const now = Date.now();
        return [{ id, reference, vehicle, serviceName: service.name, bayId, ...slot, stage: "booked", updatedAt: now, history: [{ stage: "booked", at: now }] }, ...current];
      });
      setSelectedId(id);
      setBookingMessage("Appointment confirmed · " + reference);
      setStartAt(undefined);
    } catch (error) {
      setBookingMessage(error instanceof Error ? error.message : "Couldn’t save this appointment.");
    } finally {
      setSaving(false);
    }
  }

  async function updateStage(id: string, stage: Stage) {
    setWorkshopMessage("");
    try {
      await changeVisits((current) => current.map((visit) => {
        if (visit.id !== id || !nextStages[visit.stage].includes(stage)) return visit;
        const at = Date.now();
        return { ...visit, stage, updatedAt: at, history: [...visit.history, { stage, at }] };
      }));
    } catch {
      setWorkshopMessage("Couldn’t update the sample visit. Check your browser’s storage settings.");
    }
  }

  return <div className="public-site">
    <header className="public-top"><Brand /><a className="quiet-link" href="/"><ArrowLeft size={17} /> Back to RK Motors</a></header>
    <main className="public-content demo-shell">
      <header className="demo-heading">
        <p className="demo-tag">Interactive demo</p>
        <h1>Book a service and track your visit</h1>
        <p>Choose a sample vehicle, reserve a time, then change its status in the workshop view. Visits are saved in this browser.</p>
        <nav aria-label="Demo views" className="demo-nav">
          <a href="#booking">Book a service</a><a href="#visits">My Visits</a><a href="#workshop">Workshop view</a>
        </nav>
      </header>
      <div className="demo-grid">
        <div className="demo-column">
          <section className="demo-panel" id="booking" aria-labelledby="demo-book-title">
            <div className="demo-title"><CalendarDays size={23} /><h2 id="demo-book-title">Book a service</h2></div>
            <form onSubmit={(event) => { event.preventDefault(); void book(); }}>
              <div className="demo-fields">
                <label>Service<select value={serviceId} onChange={(event) => { setService(event.target.value); setStartAt(undefined); }}>
                  {settings.services.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.durationMinutes} min</option>)}
                </select></label>
                <label>Appointment date<select value={date} onChange={(event) => { setDate(event.target.value); setStartAt(undefined); }}>
                  {Array.from({ length: 30 }, (_, offset) => plusDays(today, offset)).map((day) => <option key={day} value={day}>{longDate(midnight(day))}</option>)}
                </select></label>
              </div>
              <fieldset><legend><Clock3 size={16} /> Available times (IST)</legend>
                <div className="demo-slots">{slots.map((entry) =>
                  <button type="button" className="button" key={entry.startAt} aria-pressed={entry.startAt === startAt} onClick={() => setStartAt(entry.startAt)}>{shortTime(entry.startAt)}</button>
                )}</div>
                {!slots.length && <p className="demo-muted">No times are left on this date. Choose another day.</p>}
              </fieldset>
              <label>Vehicle<select value={vehicle} onChange={(event) => setVehicle(event.target.value)}>
                {vehicles.map((item) => <option key={item}>{item}</option>)}
              </select></label>
              {slot && <p className="demo-summary">{service.name} · {visitWhen(slot.startAt)}</p>}
              <button className="primary button" disabled={!slot || saving}>{saving ? "Confirming…" : "Confirm demo booking"} <ChevronRight size={16} /></button>
              {bookingMessage && <p role="status" className="demo-feedback">{bookingMessage}</p>}
            </form>
          </section>
          <section className="demo-panel" id="visits" aria-labelledby="demo-visits-title">
            <div className="demo-title"><ClipboardList size={23} /><h2 id="demo-visits-title">My Visits</h2></div>
            {!selected ? <p className="demo-muted">Your first appointment will appear here.</p> : <>
              <div className="demo-visit-links" aria-label="Your sample visits">
                {visits.map((visit) => <button type="button" className="button" key={visit.id} aria-pressed={selected.id === visit.id} onClick={() => setSelectedId(visit.id)}>{visit.reference}</button>)}
              </div>
              <article className="demo-visit" aria-live="polite">
                <h3>{selected.vehicle}</h3><p>{selected.serviceName} · {visitWhen(selected.startAt)}</p>
                <strong className="stage-chip">{stageLabel[selected.stage]}</strong>
                <p className="demo-muted">Last updated {visitWhen(selected.updatedAt)}</p>
                <ol className="demo-timeline">{[...selected.history].reverse().map(({ stage, at }, index) =>
                  <li key={at + "-" + index}><span>{stageLabel[stage]}</span><time dateTime={new Date(at).toISOString()}>{shortTime(at)}</time></li>
                )}</ol>
              </article>
            </>}
          </section>
        </div>
        <section className="demo-panel demo-workshop" id="workshop" aria-labelledby="demo-workshop-title">
          <div className="demo-title"><Wrench size={23} /><h2 id="demo-workshop-title">Workshop view</h2></div>
          <p className="demo-muted">Update a sample job here to see it change in My Visits.</p>
          {!visits.length && <p className="demo-empty">No appointments yet. Book a sample visit to get started.</p>}
          <div className="demo-jobs">{visits.map((visit) => <article key={visit.id} className="demo-visit">
            <div className="demo-visit-top"><h3>{visit.vehicle}</h3><span className="stage-chip">{stageLabel[visit.stage]}</span></div>
            <p>{visit.reference} · Bay {visit.bayId}</p>
            <p className="demo-muted">{visitWhen(visit.startAt)}</p>
            <div className="demo-job-actions">{nextStages[visit.stage].map((stage) =>
              <button key={stage} type="button" className={stage === "cancelled" ? "button danger" : "button"}
                onClick={() => void updateStage(visit.id, stage)}>{stage === "checked-in" ? "Check in vehicle" : stage === "cancelled" ? "Cancel demo appointment" : "Mark " + stageLabel[stage].toLowerCase()}</button>
            )}</div>
          </article>)}</div>
          {workshopMessage && <p role="alert" className="error">{workshopMessage}</p>}
        </section>
      </div>
    </main>
  </div>;
}
