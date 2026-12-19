/**
 * @file views/index.ts - Mounts the view markup into the app shell
 *
 * index.html only carries the shell (sidebar, header, status bar, drawer) and
 * one empty container per view. Each view's markup lives in
 * src/views/<view>.html and is inserted here synchronously, before any other
 * module runs: main.ts imports this module first, and module scripts execute
 * only after the document has been parsed, so every view element exists by
 * the time the view modules look for it.
 */

import dashboard from "./dashboard.html?raw";
import disk from "./disk.html?raw";
import ipprofile from "./ipprofile.html?raw";
import links from "./links.html?raw";
import maintenance from "./maintenance.html?raw";
import network from "./network.html?raw";
import optimizer from "./optimizer.html?raw";
import secureboot from "./secureboot.html?raw";
import settings from "./settings.html?raw";
import software from "./software.html?raw";
import speedtest from "./speedtest.html?raw";
import system from "./system.html?raw";
import tools from "./tools.html?raw";
import unifi from "./unifi.html?raw";
import updates from "./updates.html?raw";

/** Container id in index.html → markup of that view. */
export const VIEW_TEMPLATES: Readonly<Record<string, string>> = {
  "dashboard-view": dashboard,
  "disk-view": disk,
  "system-view": system,
  "ipprofile-view": ipprofile,
  "network-view": network,
  "unifi-view": unifi,
  "speedtest-view": speedtest,
  "software-view": software,
  "updates-view": updates,
  "secureboot-view": secureboot,
  "optimizer-view": optimizer,
  "maintenance-view": maintenance,
  "tools-view": tools,
  "links-view": links,
  "settings-view": settings,
};

/** Fills every view container; containers missing from `root` are skipped. */
export function mountViews(root: Document = document): void {
  for (const [id, html] of Object.entries(VIEW_TEMPLATES)) {
    const container = root.getElementById(id);
    // Static markup shipped with the app, never user data.
    if (container) container.innerHTML = html;
  }
}

mountViews();
