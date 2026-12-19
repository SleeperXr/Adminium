// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { getPublicIp, setPublicIp } from "./publicIp";

describe("publicIp", () => {
  it("updates every card showing the public IP and caches the value", () => {
    document.body.innerHTML = `
      <span id="db-public-ip-val">LADE...</span>
      <span id="public-ip-val">Lade...</span>`;
    setPublicIp("203.0.113.7");
    expect(document.getElementById("db-public-ip-val")?.textContent).toBe("203.0.113.7");
    expect(document.getElementById("public-ip-val")?.textContent).toBe("203.0.113.7");
    expect(getPublicIp()).toBe("203.0.113.7");
  });

  it("shows N/A when the lookup failed", () => {
    document.body.innerHTML = `<span id="public-ip-val">Lade...</span>`;
    setPublicIp("");
    expect(document.getElementById("public-ip-val")?.textContent).toBe("N/A");
  });
});
