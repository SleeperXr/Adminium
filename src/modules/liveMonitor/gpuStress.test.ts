// @vitest-environment jsdom
/**
 * @file gpuStress.test.ts - Unit Tests for WebGL2 Raymarching GPU Stress Engine
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  startGpuStress,
  stopGpuStress,
  isGpuStressRunning,
  getActiveGpuRenderer,
} from "./gpuStress";

describe("gpuStress module", () => {
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    canvas = document.createElement("canvas");
    canvas.width = 320;
    canvas.height = 180;
    stopGpuStress();
  });

  afterEach(() => {
    stopGpuStress();
    vi.restoreAllMocks();
  });

  it("handles absence of WebGL context gracefully without throwing", () => {
    vi.spyOn(canvas, "getContext").mockReturnValue(null);

    const started = startGpuStress(canvas, "standard");
    expect(started).toBe(false);
    expect(isGpuStressRunning()).toBe(false);
  });

  it("starts and stops the GPU stress loop when WebGL context is present", () => {
    const mockGl = {
      createShader: vi.fn().mockReturnValue({}),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn().mockReturnValue(true),
      deleteShader: vi.fn(),
      createProgram: vi.fn().mockReturnValue({}),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn().mockReturnValue(true),
      deleteProgram: vi.fn(),
      useProgram: vi.fn(),
      getUniformLocation: vi.fn().mockReturnValue({}),
      createBuffer: vi.fn().mockReturnValue({}),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      deleteBuffer: vi.fn(),
      getAttribLocation: vi.fn().mockReturnValue(0),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      viewport: vi.fn(),
      uniform2f: vi.fn(),
      uniform1f: vi.fn(),
      uniform1i: vi.fn(),
      drawArrays: vi.fn(),
      getExtension: vi.fn().mockReturnValue({
        UNMASKED_RENDERER_WEBGL: 0x9246,
      }),
      getParameter: vi.fn().mockReturnValue("NVIDIA GeForce RTX 4080 (Mock)"),
    };

    vi.spyOn(canvas, "getContext").mockReturnValue(mockGl as any);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(1234);
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    const started = startGpuStress(canvas, "max");
    expect(started).toBe(true);
    expect(isGpuStressRunning()).toBe(true);
    expect(getActiveGpuRenderer()).toBe("NVIDIA GeForce RTX 4080 (Mock)");

    stopGpuStress();
    expect(isGpuStressRunning()).toBe(false);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(1234);
    expect(mockGl.deleteProgram).toHaveBeenCalled();
    expect(mockGl.deleteBuffer).toHaveBeenCalled();
  });

  it("stops stress loop immediately on webglcontextlost event", () => {
    const mockGl = {
      createShader: vi.fn().mockReturnValue({}),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn().mockReturnValue(true),
      createProgram: vi.fn().mockReturnValue({}),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn().mockReturnValue(true),
      useProgram: vi.fn(),
      getUniformLocation: vi.fn().mockReturnValue({}),
      createBuffer: vi.fn().mockReturnValue({}),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      getAttribLocation: vi.fn().mockReturnValue(0),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      getExtension: vi.fn().mockReturnValue(null),
      deleteProgram: vi.fn(),
      deleteBuffer: vi.fn(),
    };

    vi.spyOn(canvas, "getContext").mockReturnValue(mockGl as any);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(999);

    startGpuStress(canvas, "standard");
    expect(isGpuStressRunning()).toBe(true);

    const lostEvent = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lostEvent);

    expect(isGpuStressRunning()).toBe(false);
  });

  it("scales internal render resolution according to selected preset (4k, 8k, 16k)", () => {
    const mockGl = {
      createShader: vi.fn().mockReturnValue({}),
      shaderSource: vi.fn(),
      compileShader: vi.fn(),
      getShaderParameter: vi.fn().mockReturnValue(true),
      createProgram: vi.fn().mockReturnValue({}),
      attachShader: vi.fn(),
      linkProgram: vi.fn(),
      getProgramParameter: vi.fn().mockReturnValue(true),
      useProgram: vi.fn(),
      getUniformLocation: vi.fn().mockReturnValue({}),
      createBuffer: vi.fn().mockReturnValue({}),
      bindBuffer: vi.fn(),
      bufferData: vi.fn(),
      getAttribLocation: vi.fn().mockReturnValue(0),
      enableVertexAttribArray: vi.fn(),
      vertexAttribPointer: vi.fn(),
      viewport: vi.fn(),
      uniform2f: vi.fn(),
      uniform1f: vi.fn(),
      uniform1i: vi.fn(),
      drawArrays: vi.fn(),
      getExtension: vi.fn().mockReturnValue(null),
      getParameter: vi.fn().mockImplementation((param: number) => {
        // MAX_RENDERBUFFER_SIZE = 0x84E8, MAX_VIEWPORT_DIMS = 0x0D3A
        if (param === 0x84e8) return 16384;
        if (param === 0x0d3a) return [16384, 16384];
        return 16384;
      }),
      deleteProgram: vi.fn(),
      deleteBuffer: vi.fn(),
    };

    vi.spyOn(canvas, "getContext").mockReturnValue(mockGl as any);
    vi.spyOn(window, "requestAnimationFrame").mockReturnValue(100);

    // Test 4K
    startGpuStress(canvas, "4k");
    expect(canvas.width).toBe(3840);
    expect(canvas.height).toBe(2160);
    stopGpuStress();

    // Test 8K
    startGpuStress(canvas, "8k");
    expect(canvas.width).toBe(7680);
    expect(canvas.height).toBe(4320);
    stopGpuStress();

    // Test 16K
    startGpuStress(canvas, "16k");
    expect(canvas.width).toBe(15360);
    expect(canvas.height).toBe(8640);
    stopGpuStress();
  });
});
