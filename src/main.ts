/**
 * @file main.ts - Adminium Frontend Entrypoint
 *
 * Bootstraps UI orchestration, navigation routing, system view wiring,
 * and background performance instrumentation.
 */

// Must stay the first import: it mounts the view markup that every other
// module expects to find in the DOM (see src/views/index.ts).
import "./views";
import { initApp } from "./appBootstrap";
export { openChangelogModal, closeChangelogModal } from "./appEvents";

if (document.readyState === "loading") {
  window.addEventListener("DOMContentLoaded", initApp);
} else {
  initApp();
}
