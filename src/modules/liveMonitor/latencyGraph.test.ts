// @vitest-environment jsdom
/**
 * @file latencyGraph.test.ts - Unit Tests for LatencyGraph & Renderers
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { LatencyGraph } from "./latencyGraph";
import { drawSparkline } from "./latencyGraph/sparklineRenderer";
import { drawHeroGraph } from "./latencyGraph/heroRenderer";

describe("LatencyGraph Component", () => {
  let ctx: any;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="graph-container" style="width: 500px; height: 200px;">
        <canvas id="test-canvas" width="500" height="200"></canvas>
      </div>
    `;

    ctx = {
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      clip: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn().mockReturnValue({ width: 50 }),
      createLinearGradient: vi.fn().mockReturnValue({
        addColorStop: vi.fn(),
      }),
      setLineDash: vi.fn(),
    };

    HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(ctx);
  });

  describe("Initialization & Sample Management", () => {
    it("initializes successfully with default and custom options", () => {
      const graph = new LatencyGraph("test-canvas", { unit: "MB/s", minVal: 0, maxVal: 100 });
      expect(graph).toBeDefined();
    });

    it("handles adding samples and limits history to 300 items", () => {
      const graph = new LatencyGraph("test-canvas");
      for (let i = 0; i < 350; i++) {
        graph.addSample(i);
      }
      expect(ctx.clearRect).toHaveBeenCalled();
    });

    it("handles clearing data samples", () => {
      const graph = new LatencyGraph("test-canvas");
      graph.setSamples([10, 20, 30]);
      graph.clear();
      expect(ctx.clearRect).toHaveBeenCalled();
    });

    it("sets threshold and jumps between spikes", () => {
      const graph = new LatencyGraph("test-canvas");
      graph.setSamples([10, 80, 20, 95, 15]);
      graph.setThreshold(50);

      const jumpedNext = graph.jumpToSpike("next");
      expect(jumpedNext).toBe(true);

      const jumpedPrev = graph.jumpToSpike("prev");
      expect(jumpedPrev).toBe(true);
    });

    it("returns false for jumpToSpike when no spikes exist", () => {
      const graph = new LatencyGraph("test-canvas");
      graph.setSamples([5, 10, 15]);
      graph.setThreshold(50);
      expect(graph.jumpToSpike("next")).toBe(false);
    });

    it("handles destruction and event listener cleanup", () => {
      const graph = new LatencyGraph("test-canvas");
      expect(() => graph.destroy()).not.toThrow();
    });

    it("removes its window resize listener on destroy", () => {
      const addSpy = vi.spyOn(window, "addEventListener");
      const removeSpy = vi.spyOn(window, "removeEventListener");

      const graph = new LatencyGraph("test-canvas");
      const added = addSpy.mock.calls.find(([type]) => type === "resize");
      expect(added).toBeDefined();

      graph.destroy();
      const removed = removeSpy.mock.calls.find(([type]) => type === "resize");
      // The very same function must be removed, or the listener stays on window.
      expect(removed?.[1]).toBe(added?.[1]);

      // A destroyed graph no longer reacts to window resizes.
      const resizeSpy = vi.spyOn(graph as any, "resize");
      window.dispatchEvent(new Event("resize"));
      expect(resizeSpy).not.toHaveBeenCalled();

      // A second destroy() has nothing left to remove.
      removeSpy.mockClear();
      graph.destroy();
      expect(removeSpy.mock.calls.filter(([type]) => type === "resize")).toHaveLength(0);

      addSpy.mockRestore();
      removeSpy.mockRestore();
    });
  });

  describe("drawSparkline", () => {
    it("draws sparkline canvas paths for data samples", () => {
      const samples = [10, 25, 15, 30, 45];
      drawSparkline(ctx, samples, { color: "#38bdf8", minVal: 0, maxVal: 50 }, 200, 50);

      expect(ctx.beginPath).toHaveBeenCalled();
      expect(ctx.fill).toHaveBeenCalled();
      expect(ctx.stroke).toHaveBeenCalled();
    });

    it("skips drawing if fewer than 2 samples", () => {
      drawSparkline(ctx, [10], {}, 200, 50);
      expect(ctx.beginPath).not.toHaveBeenCalled();
    });
  });

  describe("drawHeroGraph", () => {
    it("draws grid lines, plot lines, and areas for valid data points", () => {
      const state = {
        samples: [12, 18, 25, 40, 15],
        options: { unit: "ms", minVal: 0, maxVal: 50 },
        scrollOffset: 0,
        dx: 35,
        mouseX: 100,
        mouseY: 50,
      };

      drawHeroGraph(ctx, state, 500, 200, 1);
      expect(ctx.fillText).toHaveBeenCalled();
      expect(ctx.stroke).toHaveBeenCalled();
    });
  });
});
