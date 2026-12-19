/**
 * @file status.ts - Status Bar Notification Utilities
 *
 * Displays temporary status messages in the application footer status bar.
 */

/**
 * Displays a temporary message in the status bar for 2 seconds,
 * then restores the original status text.
 */
export function showStatusMsg(msg: string): void {
  const statusTextEl = document.getElementById("status-text");
  if (statusTextEl) {
    const original = statusTextEl.textContent;
    statusTextEl.textContent = msg;
    setTimeout(() => {
      statusTextEl.textContent = original;
    }, 2000);
  }
}
