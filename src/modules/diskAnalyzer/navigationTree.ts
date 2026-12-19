/**
 * @file navigationTree.ts - Disk Storage Navigation & Hierarchy Traversal
 */

import { invoke } from "@tauri-apps/api/core";
import type { ScanNode } from "../../types";

export interface NavigationState {
  rootNode: ScanNode | null;
  currentNode: ScanNode | null;
  historyStack: ScanNode[];
}

export interface PathSegment {
  name: string;
  path: string;
}

export const navState: NavigationState = {
  rootNode: null,
  currentNode: null,
  historyStack: [],
};

export function setRootNode(node: ScanNode | null): void {
  navState.rootNode = node;
  navState.currentNode = node;
  navState.historyStack = [];
}

export function getCurrentNode(): ScanNode | null {
  return navState.currentNode;
}

export function setCurrentNode(node: ScanNode | null): void {
  navState.currentNode = node;
}

export function getHistoryStack(): ScanNode[] {
  return navState.historyStack;
}

export function getRootNode(): ScanNode | null {
  return navState.rootNode;
}

export function normalizeRootSegment(seg: string, separator: string): string {
  if (seg.endsWith(":")) {
    return seg + separator;
  }
  if (seg === "") {
    return separator;
  }
  return seg;
}

export function appendPathSegment(accumulated: string, seg: string, separator: string): string {
  if (accumulated.endsWith(separator)) {
    return accumulated + seg;
  }
  return accumulated + separator + seg;
}

export function parsePathSegments(fullPath: string): {
  segments: PathSegment[];
  separator: string;
} {
  const isWindows = fullPath.includes(":") || fullPath.startsWith("\\");
  const separator = isWindows ? "\\" : "/";
  const normalized = fullPath.replace(/[\\/]/g, separator);
  const rawSegments = normalized.split(separator);

  const segments: PathSegment[] = [];
  let currentAccumulated = "";

  for (let i = 0; i < rawSegments.length; i++) {
    let seg = rawSegments[i];
    if (i === 0) {
      seg = normalizeRootSegment(seg, separator);
      currentAccumulated = seg;
    } else {
      if (!seg) continue;
      currentAccumulated = appendPathSegment(currentAccumulated, seg, separator);
    }
    segments.push({
      name: seg,
      path: currentAccumulated,
    });
  }

  return { segments, separator };
}

export async function navigateInto(node: ScanNode, onRender: () => void): Promise<void> {
  if (node.is_dir && (!node.children || node.children.length === 0)) {
    try {
      node.children = await invoke("get_children", { path: node.path });
    } catch (err) {
      console.error("Failed to load children:", err);
    }
  }
  if (navState.currentNode) navState.historyStack.push(navState.currentNode);
  navState.currentNode = node;
  onRender();
}

export function navigateUp(onRender: () => void): void {
  if (navState.historyStack.length > 0) {
    navState.currentNode = navState.historyStack.pop() || null;
    onRender();
  }
}

export async function navigateToPath(targetPath: string, onRender: () => void): Promise<void> {
  try {
    const targetNode = await invoke<ScanNode>("get_node_by_path", { path: targetPath });
    const newHistoryStack: ScanNode[] = [];
    const { segments } = parsePathSegments(targetNode.path);

    for (let i = 0; i < segments.length - 1; i++) {
      const segPath = segments[i].path;
      try {
        const ancestorNode = await invoke<ScanNode>("get_node_by_path", {
          path: segPath,
        });
        newHistoryStack.push(ancestorNode);
      } catch (e) {
        console.error("Failed to load ancestor:", segPath, e);
      }
    }

    navState.historyStack = newHistoryStack;
    navState.currentNode = targetNode;
    onRender();
  } catch (err) {
    console.error("Navigation failed:", err);
  }
}

export function updateBreadcrumbs(onNavigateTo: (path: string) => void): void {
  const breadcrumbsContainer = document.getElementById("disk-breadcrumbs");
  const pathCard = document.getElementById("disk-path-card");
  if (!breadcrumbsContainer || !pathCard) return;

  if (!navState.currentNode) {
    pathCard.classList.add("hidden");
    return;
  }
  pathCard.classList.remove("hidden");
  breadcrumbsContainer.innerHTML = "";

  const { segments, separator } = parsePathSegments(navState.currentNode.path);

  segments.forEach((part, index) => {
    if (index > 0) {
      const sep = document.createElement("span");
      sep.className = "breadcrumb-separator";
      sep.textContent = separator;
      breadcrumbsContainer.appendChild(sep);
    }

    const btn = document.createElement("button");
    btn.className = "breadcrumb-segment-btn";
    btn.textContent = part.name;
    btn.addEventListener("click", () => {
      if (part.path.toLowerCase() !== navState.currentNode?.path.toLowerCase()) {
        onNavigateTo(part.path);
      }
    });
    breadcrumbsContainer.appendChild(btn);
  });
}
