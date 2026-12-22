// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LatencyGraph } from "../liveMonitor";
import { bindPingGraphControls } from "./eventBindings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

describe("bindPingGraphControls", () => {
  let graph: LatencyGraph;

  beforeEach(() => {
    document.body.innerHTML = `
      <button id="ping-graph-pan-left"></button>
      <button id="ping-graph-pan-right"></button>
      <button id="ping-graph-pan-reset"></button>
      <input id="ping-threshold-input" type="number" />
      <button id="ping-spike-prev" disabled></button>
      <button id="ping-spike-next" disabled></button>
      <span id="ping-spike-count"></span>`;
    graph = new LatencyGraph("no-canvas");
    bindPingGraphControls(graph);
  });

  function setThreshold(value: string): void {
    byId<HTMLInputElement>("ping-threshold-input").value = value;
    byId("ping-threshold-input").dispatchEvent(new Event("input"));
  }

  it("counts samples above the threshold and enables the jump buttons", () => {
    graph.setSamples([10, 80, null, 120]);
    expect(byId("ping-spike-count").textContent).toBe("");

    setThreshold("50");
    expect(byId("ping-spike-count").textContent).toBe("2 Spitzen");
    expect(byId<HTMLButtonElement>("ping-spike-next").disabled).toBe(false);

    graph.addSample(90);
    expect(byId("ping-spike-count").textContent).toBe("3 Spitzen");

    graph.clear();
    expect(byId("ping-spike-count").textContent).toBe("0 Spitzen");
    expect(byId<HTMLButtonElement>("ping-spike-next").disabled).toBe(true);

    setThreshold("");
    expect(byId("ping-spike-count").textContent).toBe("");
  });

  it("forwards the buttons to the graph", () => {
    graph.setSamples([10, 80]);
    setThreshold("50");
    const pan = vi.spyOn(graph, "pan");
    const jump = vi.spyOn(graph, "jumpToSpike");
    const latest = vi.spyOn(graph, "scrollToLatest");
    byId("ping-graph-pan-left").click();
    byId("ping-graph-pan-right").click();
    byId("ping-graph-pan-reset").click();
    byId("ping-spike-prev").click();
    byId("ping-spike-next").click();
    expect(pan.mock.calls).toEqual([[-5], [5]]);
    expect(latest).toHaveBeenCalledOnce();
    expect(jump.mock.calls).toEqual([["prev"], ["next"]]);
  });
});
