import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider, createHashHistory } from "@tanstack/react-router";
import { getRouter } from "./router";
import { setupMobileApiBridge, initNativeMobileServices } from "./lib/mobile-bridge";
import { updateManager } from "./lib/updater/update-manager";
import "./styles.css";

// 1. Enable network redirection to production backend for native execution
setupMobileApiBridge();

// React 19 listens for selectionchange on `document`, but this bundle mounts at
// #root. React's event ancestor walk compares the event's document container
// with the root container and spins forever in getClosestInstanceFromNode
// (getParentHydrationBoundary) the first time an input is focused. We have no
// React onSelect handlers, so stop this notification before React sees it;
// native caret movement, typing, pasting and selection still work normally.
document.addEventListener(
  "selectionchange",
  (event) => {
    event.stopImmediatePropagation();
  },
  true,
);

// 2. Use hash history for bulletproof mobile routing without web server dependencies
const history = createHashHistory();
const router = getRouter(history);

// 3. Initialize hardware back button, native status bar, and connection observers
void initNativeMobileServices(router);

// 4. Initialize OTA and native auto-updater with boot health signaling
void updateManager.initialize();

// 4. Mount application
const rootElement = document.getElementById("root");
if (rootElement) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
}
