import { createRoot } from "react-dom/client";
import { lazy, Suspense } from "react";
const StaffApp = lazy(() => import("./workshop").then(({StaffApp}) => ({default: StaffApp})));
const BookingDemo = lazy(() => import("./booking-demo"));
const CustomerService = lazy(() => import("./customer-service"));
import { PublicSite } from "./public";
import "./styles.css";

const path = location.pathname.replace(/\/$/, "");
createRoot(document.getElementById("root")!).render(
  <Suspense fallback={<p role="status">Opening RK Motors…</p>}>
    {path === "/workshop" ? <StaffApp /> : (path === "/service" || path === "/service/account") ? <CustomerService />
      : path === "/demo" ? <BookingDemo /> : <PublicSite path={path} />}
  </Suspense>,
);
