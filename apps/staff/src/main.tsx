import { createRoot } from "react-dom/client";
import { lazy, Suspense } from "react";
const StaffApp = lazy(() => import("./workshop").then(({StaffApp}) => ({default: StaffApp})));
import { PublicSite } from "./public";
import "./styles.css";

const path = location.pathname.replace(/\/$/, "");
createRoot(document.getElementById("root")!).render(path === "/workshop" ? <Suspense fallback={<p role="status">Opening the workshop…</p>}><StaffApp /></Suspense> : <PublicSite path={path} />);
