// @vitest-environment jsdom
/**
 * @file speedtestView.test.ts - Unit Tests for Speedtest & iPerf Diagnostic View Module
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  extractIperfParams,
  updateIperfVersionUI,
  updateGaugeProgress,
  updateQualityStats,
  resetGaugeUIBeforeStart,
  resetSpeedtestUI,
  resetIperfUI,
  setTemporaryButtonFeedback,
} from "./speedtestView";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

describe("speedtestView Module", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  describe("extractIperfParams", () => {
    it("returns default values when HTML form elements are missing", () => {
      const params = extractIperfParams(document);
      expect(params).toEqual({
        mode: "client",
        version: "3",
        host: "",
        port: "5201",
        protocol: "TCP",
        duration: "10",
        parallel: "1",
        buffer: "128K",
        bandwidth: "0",
        reverse: false,
        bidir: false,
        jsonOut: false,
        omit: "0",
      });
    });

    it("extracts populated iPerf3 client params correctly", () => {
      document.body.innerHTML = `
        <input type="radio" name="iperf-mode" value="client" checked />
        <select id="iperf-version"><option value="3" selected>3</option></select>
        <input type="text" id="iperf-host" value="192.168.1.100" />
        <input type="text" id="iperf-port" value="5202" />
        <input type="radio" name="iperf-proto" value="UDP" checked />
        <input type="text" id="iperf-duration" value="30" />
        <input type="text" id="iperf-parallel" value="4" />
        <select id="iperf-buffer"><option value="256K" selected>256K</option></select>
        <input type="text" id="iperf-bandwidth" value="100M" />
        <input type="checkbox" id="iperf-reverse" checked />
        <label id="bidir-label"><input type="checkbox" id="iperf-bidir" checked /></label>
        <label id="json-label"><input type="checkbox" id="iperf-json" checked /></label>
        <div class="control-group"><input type="text" id="iperf-omit" value="3" /></div>
      `;

      const params = extractIperfParams(document);
      expect(params.mode).toBe("client");
      expect(params.version).toBe("3");
      expect(params.host).toBe("192.168.1.100");
      expect(params.port).toBe("5202");
      expect(params.protocol).toBe("UDP");
      expect(params.duration).toBe("30");
      expect(params.parallel).toBe("4");
      expect(params.buffer).toBe("256K");
      expect(params.bandwidth).toBe("100M");
      expect(params.reverse).toBe(true);
      expect(params.bidir).toBe(true);
      expect(params.jsonOut).toBe(true);
      expect(params.omit).toBe("3");
    });

    it("ignores v3-only options when iPerf version is 2", () => {
      document.body.innerHTML = `
        <select id="iperf-version"><option value="2" selected>2</option></select>
        <input type="checkbox" id="iperf-bidir" checked />
        <input type="checkbox" id="iperf-json" checked />
        <input type="text" id="iperf-omit" value="5" />
      `;

      const params = extractIperfParams(document);
      expect(params.version).toBe("2");
      expect(params.bidir).toBe(false);
      expect(params.jsonOut).toBe(false);
      expect(params.omit).toBe("0");
    });
  });

  describe("updateIperfVersionUI", () => {
    it("shows v3 options when version is 3 and hides them when version is 2", () => {
      document.body.innerHTML = `
        <label id="bidir-label"><input type="checkbox" id="iperf-bidir" /></label>
        <label id="json-label"><input type="checkbox" id="iperf-json" /></label>
        <div class="control-group"><input type="text" id="iperf-omit" /></div>
      `;

      updateIperfVersionUI("2", document);
      expect((document.getElementById("bidir-label") as HTMLElement | null)?.style.display).toBe(
        "none"
      );
      expect((document.getElementById("json-label") as HTMLElement | null)?.style.display).toBe(
        "none"
      );
      expect((document.querySelector(".control-group") as HTMLElement | null)?.style.display).toBe(
        "none"
      );

      updateIperfVersionUI("3", document);
      expect((document.getElementById("bidir-label") as HTMLElement | null)?.style.display).toBe(
        ""
      );
      expect((document.getElementById("json-label") as HTMLElement | null)?.style.display).toBe("");
      expect((document.querySelector(".control-group") as HTMLElement | null)?.style.display).toBe(
        ""
      );
    });
  });

  describe("updateGaugeProgress & updateQualityStats", () => {
    it("updates progress fill width and gauge labels accurately", () => {
      document.body.innerHTML = `
        <span id="speed-gauge-val">0.0</span>
        <div id="speed-progress-fill" style="width: 0%"></div>
        <span id="speed-gauge-status"></span>
        <span id="speed-gauge-unit"></span>
      `;

      updateGaugeProgress({ speed_mbps: 150.45, progress: 0.5, phase: "download" }, document);

      expect(document.getElementById("speed-gauge-val")?.textContent).toBe("150.4");
      expect((document.getElementById("speed-progress-fill") as HTMLElement)?.style.width).toBe(
        "50%"
      );
      expect(document.getElementById("speed-gauge-status")?.textContent).toBe(
        "Messung Download..."
      );
      expect(document.getElementById("speed-gauge-unit")?.textContent).toBe("Download");
    });

    it("updates quality stat elements", () => {
      document.body.innerHTML = `
        <span id="speed-stat-ping">-</span>
        <span id="speed-stat-jitter">-</span>
        <span id="speed-stat-loss">-</span>
        <span id="speed-stat-loaded-ping">-</span>
        <span id="speed-stat-upload">-</span>
      `;

      updateQualityStats(
        { ping: 12.34, jitter: 1.2, loss: 0.0, loaded_ping: 18.7, upload: 45.2 },
        document
      );

      expect(document.getElementById("speed-stat-ping")?.textContent).toBe("12.3");
      expect(document.getElementById("speed-stat-jitter")?.textContent).toBe("1.2");
      expect(document.getElementById("speed-stat-loss")?.textContent).toBe("0");
      expect(document.getElementById("speed-stat-loaded-ping")?.textContent).toBe("18.7");
      expect(document.getElementById("speed-stat-upload")?.textContent).toBe("45.2");
    });
  });

  describe("resetGaugeUIBeforeStart & UI resets", () => {
    it("resets speedtest gauge and stat values to defaults", () => {
      document.body.innerHTML = `
        <span id="speed-gauge-val">100.0</span>
        <span id="speed-gauge-status">Running</span>
        <div id="speed-progress-fill" style="width: 80%"></div>
        <span id="speed-stat-ping">15.0</span>
        <span id="speed-stat-loaded-ping">20.0</span>
        <span id="speed-stat-jitter">2.0</span>
        <span id="speed-stat-loss">1</span>
        <span id="speed-stat-upload">50.0</span>
      `;

      resetGaugeUIBeforeStart(document);

      expect(document.getElementById("speed-gauge-val")?.textContent).toBe("0.0");
      expect(document.getElementById("speed-gauge-status")?.textContent).toBe("Initialisiere...");
      expect((document.getElementById("speed-progress-fill") as HTMLElement)?.style.width).toBe(
        "0%"
      );
      expect(document.getElementById("speed-stat-ping")?.textContent).toBe("-");
      expect(document.getElementById("speed-stat-upload")?.textContent).toBe("-");
    });

    it("resets speedtest controls state in resetSpeedtestUI and resetIperfUI", () => {
      document.body.innerHTML = `
        <button id="speed-btn-start" disabled>Start</button>
        <button id="speed-btn-stop">Stop</button>
        <select id="speed-select-server" disabled><option>Server</option></select>
        <select id="speed-select-size" disabled><option>100M</option></select>
        <div class="speed-gauge-card active"></div>

        <button id="iperf-btn-start" disabled>Start iPerf</button>
        <button id="iperf-btn-stop">Stop iPerf</button>
      `;

      resetSpeedtestUI();
      expect((document.getElementById("speed-btn-start") as HTMLButtonElement).disabled).toBe(
        false
      );
      expect((document.getElementById("speed-btn-stop") as HTMLButtonElement).disabled).toBe(true);
      expect((document.getElementById("speed-select-server") as HTMLSelectElement).disabled).toBe(
        false
      );
      expect(
        (document.querySelector(".speed-gauge-card") as HTMLElement).classList.contains("active")
      ).toBe(false);

      resetIperfUI();
      expect((document.getElementById("iperf-btn-start") as HTMLButtonElement).disabled).toBe(
        false
      );
      expect((document.getElementById("iperf-btn-stop") as HTMLButtonElement).disabled).toBe(true);
    });
  });

  describe("setTemporaryButtonFeedback", () => {
    it("sets button success message temporarily", () => {
      const btn = document.createElement("button");
      btn.innerHTML = "<span>Copy</span>";

      setTemporaryButtonFeedback(btn, "Kopiert!", 100);

      expect(btn.innerHTML).toBe("<span>Kopiert!</span>");
      expect(btn.style.color).toBe("var(--success)");
    });
  });
});
