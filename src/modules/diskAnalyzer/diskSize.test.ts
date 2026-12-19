import { describe, it, expect } from "vitest";
import { getDiskSize, getSizeTooltip } from "./diskSize";

describe("diskSize", () => {
  it("prefers allocated_size over logical size", () => {
    expect(getDiskSize({ size: 4 * 1024 ** 3, allocated_size: 0 })).toBe(0);
    expect(getDiskSize({ size: 1000, allocated_size: 4096 })).toBe(4096);
  });

  it("falls back to logical size when allocated_size is missing", () => {
    expect(getDiskSize({ size: 1000 })).toBe(1000);
  });

  it("explains online-only files in the tooltip", () => {
    expect(getSizeTooltip({ size: 4 * 1024 ** 3, allocated_size: 0 })).toContain("OneDrive");
    expect(getSizeTooltip({ size: 1000, allocated_size: 4096 })).toBe("");
    expect(getSizeTooltip({ size: 1000 })).toBe("");
  });
});
