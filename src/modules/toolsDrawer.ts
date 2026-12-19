/**
 * @file toolsDrawer.ts - Slide-out Tools Drawer Widget Hub Module (Facade)
 *
 * Coordinates the slide-out widget hub containing quick IP address profile switcher,
 * custom quick shortcuts grid, precision stopwatch, one-click system reboot trigger,
 * and draggable drawer resizer.
 */

export * from "./toolsDrawer/stopwatch";
export * from "./toolsDrawer/shortcuts";
export * from "./toolsDrawer/drawerLayout";
export * from "./toolsDrawer/adapterWidget";
export * from "./toolsDrawer/drawerEvents";

import { initializeToolsDrawer } from "./toolsDrawer/drawerEvents";
import { renderDrawerAdapters } from "./toolsDrawer/adapterWidget";

export const setupToolsDrawer = initializeToolsDrawer;
export const loadWidgetAdapters = renderDrawerAdapters;
