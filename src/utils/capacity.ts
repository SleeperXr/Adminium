/**
 * @file capacity.ts - Capacity calculation & software filtering utilities
 */

export interface CapacityPercentages {
  pScanned: number;
  pOther: number;
  other: number;
}

export function calculateCapacityPercentages(
  scanned: number,
  free: number,
  total: number
): CapacityPercentages {
  if (total <= 0) {
    return { pScanned: 0, pOther: 0, other: 0 };
  }

  const actualUsed = total - free;
  const other = Math.max(0, actualUsed - scanned);

  const pScanned = Math.min(100, Math.max(0, (scanned / total) * 100));
  const pOther = Math.min(100, Math.max(0, (other / total) * 100));

  return { pScanned, pOther, other };
}

export interface SoftwareFilterable {
  name: string;
  publisher?: string;
  version?: string;
  size_raw?: number;
}

export function filterSoftwareList<T extends SoftwareFilterable>(
  items: T[],
  query: string,
  sortCol: string = "name",
  sortAsc: boolean = true
): T[] {
  const q = query.trim().toLowerCase();

  let filtered = items;
  if (q.length > 0) {
    filtered = items.filter((item) => {
      const name = item.name ? item.name.toLowerCase() : "";
      const pub = item.publisher ? item.publisher.toLowerCase() : "";
      const ver = item.version ? item.version.toLowerCase() : "";
      return name.includes(q) || pub.includes(q) || ver.includes(q);
    });
  }

  return [...filtered].sort((a, b) => {
    const valA = getSortValue(a, sortCol);
    const valB = getSortValue(b, sortCol);

    if (valA < valB) return sortAsc ? -1 : 1;
    if (valA > valB) return sortAsc ? 1 : -1;
    return 0;
  });
}

function getSortValue<T extends SoftwareFilterable>(item: T, sortCol: string): string | number {
  switch (sortCol) {
    case "size":
      return item.size_raw || 0;
    case "publisher":
      return (item.publisher || "").toLowerCase();
    case "version":
      return (item.version || "").toLowerCase();
    default:
      return (item.name || "").toLowerCase();
  }
}
