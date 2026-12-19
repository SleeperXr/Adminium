/**
 * @file html.ts - HTML escaping for template-string rendering
 */

/**
 * Escapes a value for interpolation into an HTML template string, both in
 * text positions and inside quoted attribute values.
 *
 * Network scan results carry data the customer network controls - hostnames
 * from reverse DNS, vendor strings from the MAC lookup - and those values end
 * up in `innerHTML`. Unlike a `textContent`/`innerHTML` round-trip this also
 * escapes quotes; without that an attribute value can be broken out of.
 */
export function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
