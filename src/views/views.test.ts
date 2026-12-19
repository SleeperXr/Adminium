// @vitest-environment jsdom
/**
 * @file views.test.ts - View partials: completeness, unique ids, inline-style ratchet
 */

import { describe, it, expect } from "vitest";
import shell from "../../index.html?raw";
import { VIEW_TEMPLATES, mountViews } from "./index";

const partials = import.meta.glob<string>("./*.html", {
  query: "?raw",
  import: "default",
  eager: true,
});
const sources = import.meta.glob<string>(["../**/*.ts", "!../**/*.test.ts", "!../bindings/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/**
 * Inline style attributes still left in markup and TS templates. The CSP can
 * only drop `style-src 'unsafe-inline'` once both reach zero, so the counts may
 * only go down: lower the baseline whenever a change removes some.
 */
const INLINE_STYLE_BASELINE = { html: 865, ts: 186 };

function count(texts: string[], pattern: RegExp): number {
  return texts.reduce((sum, text) => sum + (text.match(pattern) || []).length, 0);
}

function parseShell(): Document {
  return new DOMParser().parseFromString(shell, "text/html");
}

describe("view partials", () => {
  it("provides one template per view container, and the shell keeps them empty", () => {
    const containers = [...parseShell().querySelectorAll(".view-panel")];

    expect(Object.keys(VIEW_TEMPLATES).sort()).toEqual(containers.map((el) => el.id).sort());
    for (const el of containers) expect(el.childElementCount, el.id).toBe(0);
  });

  it("mounts every view and keeps element ids unique across shell and views", () => {
    const doc = parseShell();
    mountViews(doc);

    for (const id of Object.keys(VIEW_TEMPLATES)) {
      expect(doc.getElementById(id)?.childElementCount, id).toBeGreaterThan(0);
    }
    const ids = [...doc.querySelectorAll("[id]")].map((el) => el.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it("does not add inline style attributes (CSP style-src ratchet)", () => {
    const html = count([shell, ...Object.values(partials)], /\sstyle="/g);
    const ts = count(Object.values(sources), /style="/g);

    expect(html).toBeLessThanOrEqual(INLINE_STYLE_BASELINE.html);
    expect(ts).toBeLessThanOrEqual(INLINE_STYLE_BASELINE.ts);
  });
});
