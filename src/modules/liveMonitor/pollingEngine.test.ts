// @vitest-environment jsdom
/**
 * @file pollingEngine.test.ts - Dashboard gauge rendering against the real view markup
 */

import { describe, it, expect, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import dashboard from "../../views/dashboard.html?raw";
import { liveGpuForSysRow, updateOverviewAndDashboardGauges } from "./pollingEngine";

function cardValue(valueId: string): string {
  const card = document.getElementById(valueId)?.closest(".stat-card-value");
  return (card?.textContent ?? "").replace(/\s+/g, "");
}

describe("updateOverviewAndDashboardGauges", () => {
  it("shows a single % on the dashboard cards, whose markup already carries the unit", () => {
    document.body.innerHTML = dashboard;

    updateOverviewAndDashboardGauges(57.4, 86.2, 0, {}, null);

    expect(cardValue("db-cpu-usage-val")).toBe("57%");
    expect(cardValue("db-ram-usage-val")).toBe("86%");
    expect(document.getElementById("db-cpu-progress-fill")?.style.width).toBe("57%");
  });
});

describe("per-GPU rows on the system info card", () => {
  const sysInfo = {
    gpus: [{ name: "Intel(R) UHD Graphics 770" }, { name: "AMD Radeon RX 7800 XT" }],
  };
  const data = {
    gpu_usage: 64,
    gpu_temp: 58,
    gpus: [
      { name: "AMD Radeon RX 7800 XT", usage: 64, temp: 58 },
      { name: "Intel(R) UHD Graphics 770", usage: 12, temp: 0 },
    ],
  };

  it("matches each row to its own live GPU by name", () => {
    expect(liveGpuForSysRow(sysInfo, 0, data)?.usage).toBe(12);
    expect(liveGpuForSysRow(sysInfo, 1, data)?.usage).toBe(64);
  });

  it("falls back to the primary GPU fields when the backend sends no list", () => {
    const legacy = { gpu_usage: 30, gpu_temp: 50 };
    expect(liveGpuForSysRow({ gpus: [{ name: "X" }] }, 0, legacy)).toEqual({ usage: 30, temp: 50 });
    expect(liveGpuForSysRow({ gpus: [{ name: "X" }, { name: "Y" }] }, 1, legacy)).toBeUndefined();
  });

  it("renders usage and N/A temperature for an iGPU", () => {
    document.body.innerHTML = `
      <span id="gpu-usage-val-0"></span><span id="gpu-temp-val-0"></span>
      <span id="gpu-usage-val-1"></span><span id="gpu-temp-val-1"></span>`;
    updateOverviewAndDashboardGauges(10, 20, 64, data, sysInfo);
    expect(document.getElementById("gpu-usage-val-0")?.textContent).toBe("12%");
    expect(document.getElementById("gpu-temp-val-0")?.textContent).toBe("N/A");
    expect(document.getElementById("gpu-usage-val-1")?.textContent).toBe("64%");
    expect(document.getElementById("gpu-temp-val-1")?.textContent).toBe("58 °C");
  });
});
