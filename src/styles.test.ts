import { describe, it, expect } from "vitest";
// @ts-expect-error -- Node builtin; the frontend tsconfig ships no @types/node
import { readFileSync } from "node:fs";

// Read from disk: Vitest's CSS handling turns style imports into empty modules.
const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

/** The declaration block of the first rule whose selector is exactly `selector`. */
function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  return match ? match[1] : "";
}

describe("styles.css", () => {
  it("keeps expandable panels from shrinking inside a fixed-height view", () => {
    // Views are flex columns of fixed height; an expandable panel has
    // overflow: hidden (min-height 0), so without flex-shrink: 0 it is squeezed
    // to its first row and loses its fields and buttons.
    const body = ruleBody(".expandable-panel");
    expect(body).toMatch(/overflow:\s*hidden/);
    expect(body).toMatch(/flex-shrink:\s*0/);
  });

  it("never transitions `all` - every transition names its properties", () => {
    // `transition: all` (or a bare duration) animates layout properties too.
    expect(css).not.toMatch(/transition:\s*all\b/);
    expect(css).not.toMatch(/transition:\s*[\d.]+m?s\s*;/);
  });

  it("honours prefers-reduced-motion", () => {
    expect(css).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  it("defines every custom property the code uses", () => {
    // An undefined var() is not an error in CSS, it just drops the
    // declaration: --danger was never defined, so the drive card of a disk
    // over 90 % full rendered an empty bar.
    const sources = import.meta.glob<string>(["./**/*.{ts,html}", "!./**/*.test.ts"], {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const missing = new Set<string>();
    for (const text of [css, ...Object.values(sources)]) {
      // Only var() without a fallback: var(--x, y) still renders without --x.
      for (const m of text.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) {
        if (!defined.has(m[1])) missing.add(m[1]);
      }
    }
    expect([...missing].sort()).toEqual([]);
  });
});
