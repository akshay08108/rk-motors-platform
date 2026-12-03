import { RecaptchaVerifier, signInWithPhoneNumber, type ConfirmationResult } from "firebase/auth";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../../../shared/client";
import { connected, customerFirebase, send } from "./firebase";
export default function DeleteAccount() {
  const { auth } = customerFirebase();
  const [step, setStep] = useState<ConfirmationResult>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const captcha = useRef<RecaptchaVerifier | undefined>(undefined);
  useEffect(() => () => { captcha.current?.clear(); }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!auth || busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true); setMessage("");
    try {
      if (!step) {
        const phone = String(data.get("phone")).trim().replace(/[\s()-]/g, "");
        if (!/^\+91[6-9]\d{9}$/.test(phone)) throw new Error("Enter your Indian mobile number with +91.");
        captcha.current ??= new RecaptchaVerifier(auth, "delete-recaptcha", { size: "invisible" });
        setStep(await signInWithPhoneNumber(auth, phone, captcha.current));
      } else {
        const result = await step.confirm(String(data.get("otp")));
        await send(result.user, "delete-account", { confirmed: true });
        await auth.signOut().catch(() => {});
        setDone(true);
      }
    } catch (error) {
      if (!step) { captcha.current?.clear(); captcha.current = undefined; }
      setMessage(errorMessage(error));
    } finally { setBusy(false); }
  }
  return <section className="plain-page delete-page">
    <h1>Delete your customer account</h1>
    <p>Verify the mobile number you used in RK Motors Service. Deleting your account removes your app access and stops WhatsApp updates.</p>
    {done ? <p role="status">Your customer account was deleted.</p> : connected ? <form className="form" onSubmit={(event) => void submit(event)}>
      {step ? <><label>SMS code<input name="otp" autoComplete="one-time-code" inputMode="numeric" required pattern="[0-9]{6}" /></label>
        <label className="checkbox"><input name="confirm" type="checkbox" required /> I want to delete my customer account.</label></>
        : <label>Mobile number<input name="phone" type="tel" autoComplete="tel" placeholder="+91" required /></label>}
      {message && <p className="error" role="alert">{message}</p>}
      <button className="primary button" disabled={busy}>{busy ? "Please wait…" : step ? "Delete my account" : "Send verification code"}</button>
      {step && <button className="button" type="button" onClick={() => { setStep(undefined); setMessage(""); captcha.current?.clear(); captcha.current = undefined; }}>Use a different number</button>}
    </form> : <p role="status">Account verification will open with customer sign-in.</p>}
    <div id="delete-recaptcha" />
  </section>;
}
