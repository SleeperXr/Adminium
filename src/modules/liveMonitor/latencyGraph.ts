/**
 * @file latencyGraph.ts - Canvas 2D Live Telemetry & Latency Graph Component (Facade)
 */

export * from "./latencyGraph/types";
export * from "./latencyGraph/sparklineRenderer";
export * from "./latencyGraph/heroRenderer";
export * from "./latencyGraph/eventHandler";

import { LatencyGraphOptions } from "./latencyGraph/types";
import { drawSparkline } from "./latencyGraph/sparklineRenderer";
import { drawHeroGraph } from "./latencyGraph/heroRenderer";
import { bindGraphEvents } from "./latencyGraph/eventHandler";

export class LatencyGraph {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private samples: (number | null)[] = [];
  private options: LatencyGraphOptions;

  // Panning & Navigation
  private scrollOffset = 20; // horizontal panning offset in pixels
  private isDragging = false;
  private dragStartX = 0;
  private dragStartScrollOffset = 0;
  private autoScroll = true;
  private dx = 35; // distance between points in pixels

  // Threshold & Spikes
  private threshold: number | null = null;
  private spikeIndices: number[] = [];
  private activeSpikeIndex = -1;
  /** Called after every change of the samples or the threshold. */
  public onSpikesChanged: ((count: number) => void) | null = null;

  // Interactive Hover Tooltip
  private mouseX: number | null = null;
  private mouseY: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private cleanupEvents: (() => void) | null = null;
  /** Kept so destroy() can remove exactly this listener from `window`. */
  private readonly onWindowResize = () => this.resize();
  private windowResizeBound = false;

  constructor(canvasId: string, options: LatencyGraphOptions = {}) {
    this.canvas = document.getElementById(canvasId) as HTMLCanvasElement;
    this.options = {
      unit: "ms",
      minVal: 0,
      maxVal: 80,
      fixedMax: false,
      sparkline: false,
      ...options,
    };
    if (this.canvas) {
      this.ctx = this.canvas.getContext("2d")!;
      this.resize();

      const parent = this.canvas.parentElement;
      if (parent && typeof ResizeObserver !== "undefined") {
        this.resizeObserver = new ResizeObserver(() => {
          this.resize();
        });
        this.resizeObserver.observe(parent);
      }

      window.addEventListener("resize", this.onWindowResize);
      this.windowResizeBound = true;
      if (!this.options.sparkline) {
        this.initEvents();
      }
    } else {
      this.ctx = null as any;
    }
  }

  public setOptions(opts: Partial<LatencyGraphOptions>) {
    this.options = { ...this.options, ...opts };
    this.draw();
  }

  public setSamples(samples: (number | null)[]) {
    this.samples = [...samples];
    this.updateSpikes();
    if (this.autoScroll) {
      this.scrollToLatest();
    }
    this.draw();
  }

  private resize() {
    if (!this.canvas) return;
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();

    const newWidth = Math.floor(rect.width * window.devicePixelRatio);
    const newHeight = Math.floor(rect.height * window.devicePixelRatio);

    if (this.canvas.width !== newWidth || this.canvas.height !== newHeight) {
      this.canvas.width = newWidth;
      this.canvas.height = newHeight;
      this.draw();
    }
  }

  private initEvents() {
    if (!this.canvas) return;

    this.cleanupEvents = bindGraphEvents(this.canvas, {
      onDragStart: (clientX) => {
        this.isDragging = true;
        this.dragStartX = clientX;
        this.dragStartScrollOffset = this.scrollOffset;
        this.autoScroll = false;
      },
      onDragMove: (clientX) => {
        if (this.isDragging) {
          const deltaX = clientX - this.dragStartX;
          this.scrollOffset = this.dragStartScrollOffset - deltaX;
          this.clampScrollOffset();
          this.draw();
        }
      },
      onDragEnd: () => {
        if (this.isDragging) {
          this.isDragging = false;
        }
      },
      onMouseMove: (clientX, clientY, rect) => {
        if (this.isDragging) {
          const deltaX = clientX - this.dragStartX;
          this.scrollOffset = this.dragStartScrollOffset - deltaX;
          this.clampScrollOffset();
          this.draw();
        } else {
          this.mouseX = (clientX - rect.left) * window.devicePixelRatio;
          this.mouseY = (clientY - rect.top) * window.devicePixelRatio;
          this.draw();
        }
      },
      onMouseLeave: () => {
        if (!this.isDragging) {
          this.mouseX = null;
          this.mouseY = null;
          this.draw();
        }
      },
      onWheel: (deltaY) => {
        this.autoScroll = false;
        this.scrollOffset += deltaY;
        this.clampScrollOffset();
        this.draw();
      },
    });
  }

  private clampScrollOffset() {
    const minOffset = 0;
    const maxOffset = Math.max(
      0,
      this.samples.length * this.dx * window.devicePixelRatio -
        this.canvas.width +
        80 * window.devicePixelRatio
    );
    this.scrollOffset = Math.max(minOffset, Math.min(this.scrollOffset, maxOffset));
  }

  public scrollToLatest() {
    if (!this.canvas) return;
    const totalWidth = this.samples.length * this.dx * window.devicePixelRatio;
    const visibleWidth = this.canvas.width - 60 * window.devicePixelRatio;
    this.scrollOffset = Math.max(0, totalWidth - visibleWidth);
    this.autoScroll = true;
    this.draw();
  }

  /** Moves the visible section by `points` samples; negative goes back in time. */
  public pan(points: number) {
    if (!this.canvas) return;
    this.autoScroll = false;
    this.scrollOffset += points * this.dx * window.devicePixelRatio;
    this.clampScrollOffset();
    this.draw();
  }

  public addSample(val: number | null) {
    this.samples.push(val);
    if (this.samples.length > 300) {
      this.samples.shift();
    }
    this.updateSpikes();
    if (this.autoScroll) {
      this.scrollToLatest();
    } else {
      this.draw();
    }
  }

  public clear() {
    this.samples = [];
    this.spikeIndices = [];
    this.activeSpikeIndex = -1;
    this.scrollOffset = 0;
    this.autoScroll = true;
    this.onSpikesChanged?.(0);
    this.draw();
  }

  public setThreshold(val: number | null) {
    this.threshold = val;
    this.updateSpikes();
    this.draw();
  }

  private updateSpikes() {
    this.spikeIndices = [];
    if (this.threshold !== null) {
      for (let i = 0; i < this.samples.length; i++) {
        const val = this.samples[i];
        if (val !== null && val > this.threshold) {
          this.spikeIndices.push(i);
        }
      }
    }
    this.onSpikesChanged?.(this.spikeIndices.length);
  }

  public jumpToSpike(direction: "next" | "prev"): boolean {
    if (this.spikeIndices.length === 0 || !this.canvas) return false;

    if (direction === "next") {
      this.activeSpikeIndex++;
      if (this.activeSpikeIndex >= this.spikeIndices.length) {
        this.activeSpikeIndex = 0;
      }
    } else {
      this.activeSpikeIndex--;
      if (this.activeSpikeIndex < 0) {
        this.activeSpikeIndex = this.spikeIndices.length - 1;
      }
    }

    const spikeSampleIdx = this.spikeIndices[this.activeSpikeIndex];
    const spikeX = spikeSampleIdx * this.dx * window.devicePixelRatio;
    this.scrollOffset = Math.max(0, spikeX - this.canvas.width / 2);
    this.autoScroll = false;
    this.clampScrollOffset();
    this.draw();
    return true;
  }

  private draw() {
    if (!this.ctx || !this.canvas) return;

    const width = this.canvas.width;
    const height = this.canvas.height;
    const dpr = window.devicePixelRatio || 1;

    this.ctx.clearRect(0, 0, width, height);

    if (this.options.sparkline) {
      drawSparkline(this.ctx, this.samples, this.options, width, height);
      return;
    }

    drawHeroGraph(
      this.ctx,
      {
        samples: this.samples,
        options: this.options,
        scrollOffset: this.scrollOffset,
        dx: this.dx,
        mouseX: this.mouseX,
        mouseY: this.mouseY,
        threshold: this.threshold,
      },
      width,
      height,
      dpr
    );
  }

  public destroy() {
    if (this.cleanupEvents) {
      this.cleanupEvents();
      this.cleanupEvents = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    // An anonymous listener here kept every destroyed graph (and its canvas)
    // alive through `window` and redrew it on each resize.
    if (this.windowResizeBound) {
      window.removeEventListener("resize", this.onWindowResize);
      this.windowResizeBound = false;
    }
  }
}
