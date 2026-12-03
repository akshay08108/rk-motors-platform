import { useState } from "react";
import { collectionMethodLabels, collectionMethods, rupees, type Visit } from "../../../shared/domain";

export function CollectVehicle({ visit, busy, save }: {
  visit: Visit; busy: boolean; save: (details: object) => void;
}) {
  const [method, setMethod] = useState("");
  const [amount, setAmount] = useState("");
  const quote = visit.quote;
  return <form className="form compact" onSubmit={(event) => {
    event.preventDefault();
    const invoice = new FormData(event.currentTarget).get("invoice");
    save({ stage: "collected", paymentMethod: method, invoice, totalPaise: Math.round(Number(amount) * 100) });
  }}>
    {quote?.paidAt ? <p>Paid online · {rupees(quote.totalPaise)}</p> : <>
      {quote ? <p>Final quote total · {rupees(quote.totalPaise)}</p> :
        <label>Amount due (₹)<input type="number" min="0" max="1000000" step="0.01" inputMode="decimal" required
          value={amount} onChange={(event) => setAmount(event.target.value)} /></label>}
      {visit.onlineCheckoutStarted && <p>Online checkout has started. If payment is pending, record the balance as outstanding.</p>}
      <label>Payment at handover<select required value={method} onChange={(event) => setMethod(event.target.value)}>
        <option value="">Select payment status</option>
        {collectionMethods.filter((option) => (!visit.onlineCheckoutStarted || option === "outstanding") && (!quote || option !== "no-charge"))
          .map((option) => <option key={option} value={option}>{collectionMethodLabels[option]}</option>)}
      </select></label>
    </>}
    <label>External invoice number (optional)<input name="invoice" maxLength={80} /></label>
    <button className="button primary" type="submit" disabled={busy}>Record and mark collected</button>
  </form>;
}
