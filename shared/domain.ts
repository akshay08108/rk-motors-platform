export const regularBays = ["R1", "R2", "R3", "R4", "R5"] as const;
export const emergencyBays = ["E1", "E2", "E3"] as const;
export type RegularBay = typeof regularBays[number];
export type EmergencyBay = typeof emergencyBays[number];
export type Bay = RegularBay | EmergencyBay;
export type StaffRole = "owner" | "reception" | "technician";
export type StaffAccess = { email: string; name: string; role: StaffRole; enabled: boolean; uid?: string };

export const stages = ["booked", "checked-in", "inspection", "in-progress", "waiting-parts", "on-hold", "quality-check", "ready", "collected", "cancelled"] as const;
export type Stage = typeof stages[number];
export const stageLabel: Record<Stage, string> = {
  booked: "Appointment confirmed", "checked-in": "Checked in", inspection: "Inspection",
  "in-progress": "In progress", "waiting-parts": "Waiting for parts", "on-hold": "On hold",
  "quality-check": "Quality check", ready: "Ready for pickup", collected: "Collected", cancelled: "Cancelled",
};
export const nextStages: Record<Stage, readonly Stage[]> = {
  booked: ["checked-in", "cancelled"], "checked-in": ["inspection"], inspection: ["in-progress", "on-hold"],
  "in-progress": ["waiting-parts", "on-hold", "quality-check"], "waiting-parts": ["in-progress"],
  "on-hold": ["in-progress"], "quality-check": ["in-progress", "ready"], ready: ["collected"], collected: [], cancelled: [],
};
export const isClosed = (stage: Stage) => stage === "collected" || stage === "cancelled";
export type Service = { id: string; name: string; durationMinutes: number; bayIds: RegularBay[]; enabled: boolean };
export type Settings = {
  bookingOpen: boolean; days: number[]; opens: string; closes: string; closures: string[];
  disabledBays: Bay[]; services: Service[];
};
export const initialSettings: Settings = {
  bookingOpen: false, days: [1, 2, 3, 4, 5, 6], opens: "09:00", closes: "18:00", closures: [], disabledBays: [],
  services: [
    { id: "general", name: "General service", durationMinutes: 90, bayIds: [...regularBays], enabled: true },
    { id: "diagnostics", name: "Diagnostics", durationMinutes: 60, bayIds: ["R1", "R2", "R3"], enabled: true },
    { id: "brakes", name: "Brake service", durationMinutes: 120, bayIds: ["R2", "R3", "R4"], enabled: true },
    { id: "ac", name: "Air conditioning", durationMinutes: 60, bayIds: ["R4", "R5"], enabled: true },
  ],
};
export type Reservation = { visitId: string; bayId: RegularBay; startAt: number; endAt: number };
export type BookingSlot = { startAt: number; endAt: number };
export const latePickupPhone = { label: "99494 15312", uri: "tel:+919949415312" };
export const collectionMethods = ["cash", "card", "upi", "outstanding", "no-charge"] as const;
export type CollectionMethod = typeof collectionMethods[number] | "upi-online";
export const collectionMethodLabels: Record<CollectionMethod, string> = {
  cash: "Cash", card: "Card", upi: "UPI at workshop", outstanding: "Outstanding",
  "no-charge": "No charge", "upi-online": "Paid online",
};
export type CollectionRecord = {
  method: CollectionMethod; paidPaise: number; outstandingPaise: number; invoice: string;
  collectedAt: number; collectedBy: string;
};
export type QuoteLine = { description: string; quantity: number; unitPaise: number };
export type ServiceQuote = {
  id: string; items: QuoteLine[]; totalPaise: number; sentAt: number; paidAt: number | null;
};
export const quoteStages: readonly Stage[] = ["quality-check", "ready"];
export const rupees = (paise: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);
export type VisitView = {
  id: string; reference: string; vehicle: string; registration: string; serviceName: string; stage: Stage;
  startAt: number | null; pickupAt: number | null; createdAt: number; updatedAt: number;
  timeline: { stage: Stage; at: number }[];
  quote?: ServiceQuote;
};
export type Visit = VisitView & {
  customerId: string | null; customerName: string; phone: string; serviceId: string;
  durationMinutes: number; regularBay: RegularBay | null; emergencyBay: EmergencyBay | null;
  collection?: CollectionRecord; onlineCheckoutStarted?: boolean;
  technicianUid: string | null; technicianEmail?: string | null; note: string; source: "app" | "staff" | "walk-in";
};
export type AlertType = "confirmed" | "rescheduled" | "cancelled" | "ready";
export type AlertStatus = "queued" | "sending" | "sent" | "delivered" | "read" | "failed" | "unknown" | "skipped";
export type AlertView = { id: string; visitId: string; type: AlertType; status: AlertStatus; createdAt: number; updatedAt: number };
export const cancellationNotice = "Once you cancel, this booking can’t be restored. Your slot will be released.";
