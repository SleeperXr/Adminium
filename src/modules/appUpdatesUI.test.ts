// @vitest-environment jsdom
/**
 * @file appUpdatesUI.test.ts - Unit Tests for App Updates UI Controller
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  formatSpeed,
  getAppUpdateInfo,
  setAppUpdateInfo,
  checkForAppUpdatesSilent,
  triggerAppUpdate,
  resetDownloadProgressUi,
  bindUpdateChoiceButtons,
  handleDownloadErrorUi,
  startAppDownload,
} from "./appUpdatesUI";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

describe("appUpdatesUI Module", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.alert = vi.fn();
    setAppUpdateInfo(null);

    document.body.innerHTML = `
      <div id="status-text"></div>
      <div id="app-update-modal" class="hidden">
        <button id="app-update-modal-close"></button>
        <span id="app-update-modal-new-version"></span>
        <div id="app-update-changelog-text"></div>
        <button id="btn-start-app-download"></button>
        <div id="app-update-status-section"></div>
        <div id="app-update-progress-section" class="hidden">
          <div id="app-update-progress-text"></div>
          <div id="app-update-progress-bar" style="width: 0%"></div>
          <div id="app-update-progress-speed"></div>
        </div>
        <div id="app-update-choice-section" class="hidden">
          <button id="btn-app-update-choice-a"></button>
          <button id="btn-app-update-choice-b"></button>
        </div>
      </div>
    `;
  });

  describe("formatSpeed", () => {
    it("formats 0 bytes per sec correctly", () => {
      expect(formatSpeed(0)).toBe("0 B/s");
    });

    it("formats KB/s and MB/s correctly", () => {
      expect(formatSpeed(1024)).toBe("1 KB/s");
      expect(formatSpeed(1024 * 1024 * 2.5)).toBe("2.5 MB/s");
    });
  });

  describe("checkForAppUpdatesSilent", () => {
    it("queries check_app_update IPC and triggers callback when update is available", async () => {
      const callback = vi.fn();
      vi.mocked(invoke).mockResolvedValueOnce({
        update_available: true,
        latest_version: "2.0.0",
        filename: "AdminTool_v2.0.0.exe",
        sha256: "abc123sha",
        changelog: "New Features Added",
      });

      await checkForAppUpdatesSilent(callback);

      expect(invoke).toHaveBeenCalledWith("check_app_update");
      expect(callback).toHaveBeenCalled();
      expect(getAppUpdateInfo()?.latest_version).toBe("2.0.0");
    });

    it("does nothing when no update is available", async () => {
      const callback = vi.fn();
      vi.mocked(invoke).mockResolvedValueOnce({
        update_available: false,
      });

      await checkForAppUpdatesSilent(callback);

      expect(callback).not.toHaveBeenCalled();
    });
  });

  describe("triggerAppUpdate", () => {
    it("populates modal fields and displays update dialog", async () => {
      setAppUpdateInfo({
        update_available: true,
        latest_version: "1.9.0",
        filename: "AdminTool_v1.9.0.exe",
        sha256: "hash123",
        changelog: "Fix bug #123",
      } as any);

      await triggerAppUpdate();

      const modal = document.getElementById("app-update-modal");
      const versionSpan = document.getElementById("app-update-modal-new-version");
      const changelog = document.getElementById("app-update-changelog-text");

      expect(modal?.classList.contains("hidden")).toBe(false);
      expect(versionSpan?.textContent).toBe("v1.9.0");
      expect(changelog?.textContent).toBe("Fix bug #123");
    });
  });

  describe("resetDownloadProgressUi", () => {
    it("resets progress section and status elements to initial download state", () => {
      const statusSec = document.createElement("div");
      const progressSec = document.createElement("div");
      const choiceSec = document.createElement("div");
      const progressText = document.createElement("div");
      const progressBar = document.createElement("div");
      const progressSpeed = document.createElement("div");

      resetDownloadProgressUi(
        statusSec,
        progressSec,
        choiceSec,
        progressText,
        progressBar,
        progressSpeed
      );

      expect(statusSec.classList.contains("hidden")).toBe(true);
      expect(progressSec.classList.contains("hidden")).toBe(false);
      expect(choiceSec.classList.contains("hidden")).toBe(true);
      expect(progressText.textContent).toContain("Verbindung wird hergestellt");
      expect(progressBar.style.width).toBe("0%");
    });
  });

  describe("bindUpdateChoiceButtons", () => {
    it("binds click handlers to finalize app update with and without terminating old process", () => {
      bindUpdateChoiceButtons("C:\\Old\\App.exe");

      const choiceA = document.getElementById("btn-app-update-choice-a")!;
      const choiceB = document.getElementById("btn-app-update-choice-b")!;

      choiceA.click();
      expect(invoke).toHaveBeenCalledWith("finalize_app_update", {
        oldExePath: "C:\\Old\\App.exe",
        launchNew: true,
        terminateOld: true,
      });

      choiceB.click();
      expect(invoke).toHaveBeenCalledWith("finalize_app_update", {
        oldExePath: "C:\\Old\\App.exe",
        launchNew: true,
        terminateOld: false,
      });
    });
  });

  describe("handleDownloadErrorUi", () => {
    it("renders error message and displays close button", () => {
      const text = document.createElement("div");
      const bar = document.createElement("div");
      const close = document.createElement("button");

      handleDownloadErrorUi("Timeout 504", text, bar, close);

      expect(text.textContent).toBe("Fehler: Timeout 504");
      expect(bar.style.backgroundColor).toBe("var(--error)");
      expect(close.style.display).toBe("inline-flex");
    });
  });

  describe("startAppDownload", () => {
    it("orchestrates download start and handles success flow", async () => {
      setAppUpdateInfo({
        update_available: true,
        latest_version: "2.0.1",
        filename: "AdminTool.exe",
        sha256: "abc",
      } as any);

      vi.mocked(listen).mockResolvedValueOnce(vi.fn() as any);
      vi.mocked(invoke).mockResolvedValueOnce("C:\\Program Files\\AdminTool.exe");

      await startAppDownload();

      expect(invoke).toHaveBeenCalledWith("start_app_update", {
        filename: "AdminTool.exe",
        sha256: "abc",
      });

      const choiceSec = document.getElementById("app-update-choice-section")!;
      expect(choiceSec.classList.contains("hidden")).toBe(false);
    });
  });
});
