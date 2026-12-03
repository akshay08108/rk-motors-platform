import { useState } from "react";
import { rupees, type QuoteLine, type ServiceQuote } from "../../../shared/domain";

export function QuoteSummary({ quote }: { quote: ServiceQuote }) {
  return <div className="quote-summary">
    <ul>{quote.items.map((line, index) => <li key={index}><span>{line.description} <small>× {line.quantity}</small></span><strong>{rupees(line.unitPaise * line.quantity)}</strong></li>)}</ul>
    <p><strong>Total</strong><strong>{rupees(quote.totalPaise)}</strong></p>
    <span className="stage-chip">{quote.paidAt ? "Paid" : "Awaiting payment"}</span>
  </div>;
}

type DraftLine = { id: string; description: string; quantity: string; price: string };
const emptyLine = (): DraftLine => ({ id: crypto.randomUUID(), description: "", quantity: "1", price: "" });

export function QuoteEditor({ busy, send }: { busy: boolean; send: (items: QuoteLine[]) => Promise<unknown> }) {
  const [lines, setLines] = useState<DraftLine[]>(() => [emptyLine()]);
  const [review, setReview] = useState<QuoteLine[]>();
  const update = (id: string, change: Partial<DraftLine>) => setLines((current) =>
    current.map((line) => line.id === id ? { ...line, ...change } : line));
  return <form className="form compact" onSubmit={(event) => {
    event.preventDefault();
    if (review) void send(review);
    else setReview(lines.map(({ description, quantity, price }) => ({
      description: description.trim(), quantity: Number(quantity), unitPaise: Math.round(Number(price) * 100),
    })));
  }}>
    {review ? <>
      <QuoteSummary quote={{ id: "", items: review, totalPaise: review.reduce((total, line) => total + line.unitPaise * line.quantity, 0), sentAt: 0, paidAt: null }} />
      <p>The final quote will appear in the customer’s My Visits. Check all prices before sending.</p>
      <div className="actions"><button className="button" type="button" disabled={busy} onClick={() => setReview(undefined)}>Edit quote</button>
        <button className="button primary" disabled={busy}>Send final quote</button></div>
    </> : <>
      {lines.map((line, index) => <fieldset key={line.id} className="quote-line">
        <legend>Item {index + 1}</legend>
        <label>Work or part<input value={line.description} onChange={(event) => update(line.id, { description: event.target.value })} maxLength={120} required /></label>
        <div className="form-row">
          <label>Quantity<input type="number" value={line.quantity} onChange={(event) => update(line.id, { quantity: event.target.value })} min="1" max="1000" required /></label>
          <label>Unit price (₹)<input type="number" inputMode="decimal" value={line.price} onChange={(event) => update(line.id, { price: event.target.value })} min="0.01" max="1000000" step="0.01" required /></label>
        </div>
        {lines.length > 1 && <button className="button" type="button" onClick={() => setLines((current) => current.filter(({ id }) => id !== line.id))}>Remove item {index + 1}</button>}
      </fieldset>)}
      <div className="actions">
        <button className="button" type="button" disabled={lines.length >= 20} onClick={() => setLines((current) => [...current, emptyLine()])}>Add item</button>
        <button className="button primary" disabled={busy}>Review quote</button>
      </div>
    </>}
  </form>;
}
