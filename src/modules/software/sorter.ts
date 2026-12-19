/**
 * @file sorter.ts - Software Inventory Filtering, Sorting & Context Menu positioning
 */

import type { SoftwareInfo } from "../../types";

export function filterSoftwareList(list: SoftwareInfo[], filterQuery: string): SoftwareInfo[] {
  if (!filterQuery || !filterQuery.trim()) return [...list];
  const query = filterQuery.toLowerCase().trim();
  return list.filter((sw) => {
    return (
      (sw.name && sw.name.toLowerCase().includes(query)) ||
      (sw.publisher && sw.publisher.toLowerCase().includes(query))
    );
  });
}

export function sortSoftwareList(
  list: SoftwareInfo[],
  sortCol: string = "name",
  sortAsc: boolean = true
): SoftwareInfo[] {
  const result = [...list];
  result.sort((a, b) => {
    let comparison: number;
    if (sortCol === "size") {
      comparison = (a.size_raw || 0) - (b.size_raw || 0);
    } else {
      const valA = ((a as any)[sortCol] || "").toString().toLowerCase();
      const valB = ((b as any)[sortCol] || "").toString().toLowerCase();
      comparison = valA.localeCompare(valB, "de", { sensitivity: "base" });
    }
    return sortAsc ? comparison : -comparison;
  });
  return result;
}

export function calculateContextMenuPosition(
  clientX: number,
  clientY: number,
  winWidth: number,
  winHeight: number,
  menuWidth = 180,
  menuHeight = 100
): { x: number; y: number } {
  let x = clientX;
  let y = clientY;
  if (x + menuWidth > winWidth) x = Math.max(10, winWidth - menuWidth - 10);
  if (y + menuHeight > winHeight) y = Math.max(10, winHeight - menuHeight - 10);
  return { x, y };
}
