import { lazy, Suspense } from "react";
const DeleteAccount = lazy(() => import("./delete-account"));
import { ArrowRight, CalendarDays, CarFront, Smartphone } from "lucide-react";

export function Brand() { return <a href="/" className="brand"><span className="brand-icon">RK</span><span>RK Motors</span></a>; }
const env = import.meta.env;
export function PublicSite({ path }: { path: string }) {
  const apple = env.VITE_APP_STORE_URL;
  const android = env.VITE_GOOGLE_PLAY_URL;
  return <div className="public-site">
    <header className="public-top"><Brand /><a className="quiet-link" href="/service/account">Sign in / Sign up <ArrowRight size={16} /></a></header>
    <main className="public-content" id="main">
      {path === "/delete-account" ? <Suspense fallback={<p role="status">Opening account deletion…</p>}><DeleteAccount /></Suspense> : path === "/privacy" ? <section className="plain-page">
        <h1>Privacy</h1>
        <p>RK Motors uses your verified mobile number, name, and vehicle details to manage your visits and show their progress on the website and in the app.</p>
        <p>Firebase provides sign-in and data storage. Razorpay processes online payments when checkout is available. If you opt in to WhatsApp updates, we send booking and pickup details through WhatsApp. You can change that preference in the app or reply STOP.</p>
        <p>Account deletion removes access and recordings tied to your customer account. The workshop retains details needed to finish open visits and keep required business records.</p>
        <a className="quiet-link" href="/delete-account">Delete your customer account</a>
      </section> : <>
        <section className="public-hero">
          <div className="public-copy">
            <p className="eyebrow">RK Motors Service</p><h1>Book your service.<br /><em>Follow your visit.</em></h1>
            <p>Choose an available time and see where your car is from check-in through pickup.</p>
            <div className="store-actions">
              <a className="primary button" href="/service">Book or track a visit <ArrowRight size={17} /></a>
              {android && <a className="button light" href={android}><Smartphone size={19} /> Google Play</a>}
              {apple && <a className="button light" href={apple}>App Store <ArrowRight size={18} /></a>}
            </div>
            <p className="availability-note"><a href="/demo">Try the demo</a></p>
          </div>
          <img src="/workshop.webp" alt="Vehicle in a workshop service bay" width="1536" height="1024" />
        </section>
        <div className="public-cards">
          <section><CalendarDays size={23} /><h2>Book a service</h2><p>Find an available time and confirm it with your mobile number.</p></section>
          <section><CarFront size={23} /><h2>See your visit</h2><p>Open My Visits for the current repair stage and estimated pickup time.</p></section>
        </div>
        {(env.VITE_WORKSHOP_PHONE || env.VITE_WORKSHOP_EMAIL || env.VITE_WORKSHOP_ADDRESS) && <section className="plain-page contact">
          <h2>Workshop contact</h2>{env.VITE_WORKSHOP_ADDRESS && <p>{env.VITE_WORKSHOP_ADDRESS}</p>}
          {env.VITE_WORKSHOP_PHONE && <a href={"tel:" + env.VITE_WORKSHOP_PHONE}>{env.VITE_WORKSHOP_PHONE}</a>}
          {env.VITE_WORKSHOP_EMAIL && <a href={"mailto:" + env.VITE_WORKSHOP_EMAIL}>{env.VITE_WORKSHOP_EMAIL}</a>}
        </section>}
      </>}
    </main>
    <footer className="public-footer"><span>RK Motors Service</span><nav><a href="/privacy">Privacy</a><a href="/delete-account">Delete account</a></nav></footer>
  </div>;
}
