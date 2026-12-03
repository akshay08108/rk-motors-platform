import { regularBays, type BookingSlot, type RegularBay, type Reservation, type Service, type Settings, type VisitView } from "./domain";
export const minute = 60_000;
export const dayMs = 86_400_000;
export const zone = "Asia/Kolkata";
const offset = 330 * minute;
export const localDay = (ms: number) => new Date(ms + offset).toISOString().slice(0, 10);
export function midnight(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const start = Date.parse(date + "T00:00:00+05:30");
  return Number.isFinite(start) && localDay(start) === date ? start : NaN;
}
export const plusDays = (date: string, days: number) => localDay(midnight(date) + days * dayMs);
export const clockMinutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
export const validClock = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function inBookingWindow(date: string, now: number) {
  return Number.isFinite(midnight(date)) && date >= localDay(now) && date < plusDays(localDay(now), 30);
}
export function availableRegularBays(service: Service, settings: Settings, reservations: Reservation[], slot: BookingSlot, excludeVisit?: string): RegularBay[] {
  return regularBays.filter((bayId) => service.bayIds.includes(bayId) && !settings.disabledBays.includes(bayId)
    && !reservations.some((item) => item.visitId !== excludeVisit && item.bayId === bayId
      && item.startAt < slot.endAt && item.endAt > slot.startAt));
}
export function chooseRegularBay(...args: Parameters<typeof availableRegularBays>) {
  return availableRegularBays(...args)[0];
}
export function availability(date: string, service: Service, settings: Settings, reservations: Reservation[], now: number, staff = false): BookingSlot[] {
  const start = midnight(date);
  const weekday = new Date(start + offset).getUTCDay();
  if (!inBookingWindow(date, now) || !settings.days.includes(weekday) || settings.closures.includes(date)
    || !service.enabled || (!staff && !settings.bookingOpen)) return [];
  const timeSlots: BookingSlot[] = [];
  const opening = Math.ceil(clockMinutes(settings.opens) / 60) * 60;
  const closing = clockMinutes(settings.closes);
  for (let moment = opening; moment + service.durationMinutes <= closing; moment += 60) {
    const slot = { startAt: start + moment * minute, endAt: start + (moment + service.durationMinutes) * minute };
    if (slot.startAt > now && chooseRegularBay(service, settings, reservations, slot)) timeSlots.push(slot);
  }
  return timeSlots;
}
export function customerCanCancel(visit: Pick<VisitView, "stage" | "startAt">, now = Date.now()) {
  return visit.stage === "booked" && visit.startAt !== null && visit.startAt - now >= dayMs;
}
export const shortTime = (ms: number) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(ms);
export const timeRange = (start: number, end: number) => shortTime(start) + "–" + shortTime(end);
export const longDate = (ms: number) => new Intl.DateTimeFormat("en-IN", { timeZone: zone, weekday: "short", month: "short", day: "numeric" }).format(ms);
export const visitWhen = (ms: number) => longDate(ms) + " · " + shortTime(ms) + " IST";
export function localDateInput(ms: number) {
  return new Date(ms + offset).toISOString().slice(0, 16);
}
export function parseLocalDateInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return NaN;
  const ms = Date.parse(value + ":00+05:30");
  return Number.isFinite(ms) && localDateInput(ms) === value ? ms : NaN;
}
