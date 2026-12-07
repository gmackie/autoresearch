import React, { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "@cloudflare/kumo/styles/standalone";
import "./styles.css";
const App = lazy(() =>
  import("./App").then((module) => ({ default: module.App })),
);
const PrototypeApp = lazy(() =>
  import("./prototype/PrototypeApp").then((module) => ({
    default: module.PrototypeApp,
  })),
);

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Suspense
      fallback={
        <div className="workspace-loading" role="status">
          Opening your research workspace…
        </div>
      }
    >
      {new URLSearchParams(window.location.search).get("mode") === "live" ? (
        <>
          <div className="pr-live-banner">
            <span>Connected runtime · real campaign records</span>
            <a href="/">Return to the Autoresearch prototype →</a>
          </div>
          <App />
        </>
      ) : (
        <PrototypeApp />
      )}
    </Suspense>
  </React.StrictMode>,
);
