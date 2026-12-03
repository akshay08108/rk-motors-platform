import { test } from "node:test";
import assert from "node:assert/strict";
import { initialSettings, regularBays } from "../shared/domain";
import { availability, chooseRegularBay, customerCanCancel, dayMs, midnight, minute } from "../shared/calendar";
const now = Date.parse("2026-12-03T07:00:00+05:30");
const date = "2026-12-03";
const nine = midnight(date) + 9 * 60 * minute;
const ten = nine + 60 * minute;
const settings = { ...initialSettings, bookingOpen: true };
const durationMinutes = 90;
const service = { id: "one", name: "One bay", durationMinutes, enabled: true, bayIds: ["R1"] as ["R1"] };
test("hourly starts reserve the full duration and fit within opening hours", () => {
  const used = [{ bayId: "R1" as const, visitId: "x", startAt: nine, endAt: nine + 90 * minute }];
  const slots = availability(date, service, settings, used, now);
  assert.equal(slots[0].startAt, nine + 120 * minute);
  assert.ok(!slots.some((slot) => slot.startAt === ten));
  assert.equal(slots.at(-1)?.startAt, midnight(date) + 16 * 60 * minute);
});
test("five overlapping reservations use all public capacity", () => {
  const occupied = regularBays.map((bayId) => ({ bayId, visitId: bayId, startAt: nine, endAt: nine + 90 * minute }));
  assert.equal(chooseRegularBay(settings.services[0], settings, occupied, { startAt: ten, endAt: ten + 90 * minute }), undefined);
});
test("disabled bays, closures and booking switch control public availability", () => {
  assert.deepEqual(availability(date, service, initialSettings, [], now), []);
  assert.deepEqual(availability(date, service, { ...settings, disabledBays: ["R1"] }, [], now), []);
  assert.deepEqual(availability(date, service, { ...settings, closures: [date] }, [], now), []);
});
test("customer cancellation is allowed exactly until the cutoff", () => {
  assert.ok(customerCanCancel({ stage: "booked", startAt: now + dayMs }, now));
  assert.ok(!customerCanCancel({ stage: "booked", startAt: now + dayMs - 1 }, now));
  assert.ok(!customerCanCancel({ stage: "checked-in", startAt: now + dayMs }, now));
});
