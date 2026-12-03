import { randomUUID } from "node:crypto";
import { quoteStages, type QuoteLine, type ServiceQuote, type StaffAccess, type Visit } from "../../shared/domain";
import { canWorkOnVisit, db, fail, record, saveVisit, str, visitRef } from "./storage";

function quoteLines(value: unknown): QuoteLine[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 20) fail(422, "Add between one and 20 quote items.");
  return value.map((item: unknown) => {
    if (!item || typeof item !== "object") fail(422, "Check the quote items.");
    const { description, quantity, unitPaise } = item as QuoteLine;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) fail(422, "Use whole quantities between 1 and 1,000.");
    if (!Number.isSafeInteger(unitPaise) || unitPaise < 1 || unitPaise > 100_000_000) fail(422, "Enter a valid price for each item.");
    return { description: str(description, "item description", 120), quantity, unitPaise };
  });
}

export async function sendQuote(id: string, items: unknown, member: StaffAccess & { uid: string }) {
  const lines = quoteLines(items);
  const totalPaise = lines.reduce((sum, line) => sum + line.quantity * line.unitPaise, 0);
  if (totalPaise < 100 || totalPaise > 100_000_000) fail(422, "The total must be between ₹1 and ₹10,00,000.");
  const quote: ServiceQuote = { id: randomUUID(), items: lines, totalPaise, sentAt: Date.now(), paidAt: null };
  return db.runTransaction(async (tx) => {
    const visit = record<Visit>(await tx.get(visitRef(id)));
    if (!visit || !canWorkOnVisit(visit, member)) return fail(404, "Job not found.");
    if (visit.quote) {
      if (JSON.stringify(visit.quote.items.map(({ description, quantity, unitPaise }) => [description, quantity, unitPaise]))
          === JSON.stringify(lines.map(({ description, quantity, unitPaise }) => [description, quantity, unitPaise]))) return visit.quote;
      return fail(409, "A final quote has already been sent for this visit.");
    }
    if (!quoteStages.includes(visit.stage)) return fail(409, "Send the final quote during quality check or when the car is ready.");
    saveVisit(tx, { ...visit, quote, updatedAt: quote.sentAt }, "quote-sent", quote.id);
    return quote;
  });
}
