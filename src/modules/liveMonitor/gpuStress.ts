/**
 * @file gpuStress.ts - Independent WebGL2 Raymarching GPU Stress Engine
 *
 * Employs heavy volumetric raymarching distance fields over WebGL2 (Direct3D/ANGLE)
 * to generate controlled, high-intensity 3D shader loads (85-100% on active GPU)
 * with TDR driver-reset protection and adaptive multi-pass throughput scaling.
 */

export type GpuStressIntensity = "standard" | "max";
export type GpuStressResolution = "1080p" | "1440p" | "4k" | "8k" | "16k";

let activeCanvas: HTMLCanvasElement | null = null;
let glContext: WebGL2RenderingContext | WebGLRenderingContext | null = null;
let shaderProgram: WebGLProgram | null = null;
let quadBuffer: WebGLBuffer | null = null;
let animationFrameId: number | null = null;
let isRunning = false;
let currentIntensity: GpuStressIntensity = "max";
let currentResolution: GpuStressResolution = "1080p";
let activeRenderWidth = 1920;
let activeRenderHeight = 1080;
let currentPasses = 2;
let unmaskedRendererName = "Grafikkarte";

export function getGpuResolutionLabel(res: GpuStressResolution): string {
  switch (res) {
    case "1080p":
      return "FHD (1920×1080 • 2.1 MP)";
    case "1440p":
      return "2K QHD (2560×1440 • 3.7 MP)";
    case "4k":
      return "4K UHD (3840×2160 • 8.3 MP)";
    case "8k":
      return "8K FUHD (7680×4320 • 33.2 MP)";
    case "16k":
      return "16K Extreme (15360×8640 • 132.7 MP)";
    default:
      return "Full HD";
  }
}

export function getTargetDimensions(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  res: GpuStressResolution
): [number, number] {
  let w = 1920;
  let h = 1080;
  switch (res) {
    case "1080p":
      w = 1920;
      h = 1080;
      break;
    case "1440p":
      w = 2560;
      h = 1440;
      break;
    case "4k":
      w = 3840;
      h = 2160;
      break;
    case "8k":
      w = 7680;
      h = 4320;
      break;
    case "16k":
      w = 15360;
      h = 8640;
      break;
  }

  try {
    const maxRenderbuffer =
      typeof gl.getParameter === "function"
        ? gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 16384
        : 16384;
    const maxViewportArr =
      typeof gl.getParameter === "function"
        ? (gl.getParameter(gl.MAX_VIEWPORT_DIMS) as [number, number] | null)
        : null;
    const maxViewport = maxViewportArr?.[0] || 16384;
    const maxAllowed = Math.min(maxRenderbuffer, maxViewport);
    if (w > maxAllowed) {
      const scale = maxAllowed / w;
      w = maxAllowed;
      h = Math.floor(h * scale);
    }
  } catch {
    // Keep fallback
  }

  return [w, h];
}

// Uniform locations
let uResolutionLoc: WebGLUniformLocation | null = null;
let uTimeLoc: WebGLUniformLocation | null = null;
let uMaxStepsLoc: WebGLUniformLocation | null = null;

const VS_SOURCE_WEBGL2 = `#version 300 es
in vec2 a_position;
void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FS_SOURCE_WEBGL2 = `#version 300 es
precision highp float;
out vec4 fragColor;
uniform vec2 u_resolution;
uniform float u_time;
uniform int u_max_steps;

float map(vec3 p) {
    vec3 q = p;
    float d = length(p) - 1.15;
    for (int i = 0; i < 6; i++) {
        float fi = float(i) + 1.0;
        d += sin(q.x * 2.5 * fi + u_time * 0.7) * cos(q.y * 2.5 * fi + u_time * 0.7) * sin(q.z * 2.5 * fi) * (0.22 / fi);
        q = q.yzx * 1.35 + vec3(0.4, 0.25, 0.15);
    }
    return d * 0.45;
}

vec3 calcNormal(vec3 p) {
    float h = 0.001;
    vec2 k = vec2(1.0, -1.0);
    return normalize(k.xyy * map(p + k.xyy * h) +
                     k.yyx * map(p + k.yyx * h) +
                     k.yxy * map(p + k.yxy * h) +
                     k.xxx * map(p + k.xxx * h));
}

float calcAO(vec3 p, vec3 n) {
    float occ = 0.0;
    float sca = 1.0;
    for (int i = 0; i < 4; i++) {
        float h = 0.01 + 0.08 * float(i);
        float d = map(p + h * n);
        occ += (h - d) * sca;
        sca *= 0.75;
    }
    return clamp(1.0 - 2.0 * occ, 0.0, 1.0);
}

void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
    vec3 ro = vec3(2.6 * sin(u_time * 0.4), 1.6 * cos(u_time * 0.3), 2.6 * cos(u_time * 0.4));
    vec3 ta = vec3(0.0);
    vec3 ww = normalize(ta - ro);
    vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
    vec3 vv = normalize(cross(uu, ww));
    vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.5 * ww);

    float t = 0.0;
    float d = 0.0;
    for (int i = 0; i < 220; i++) {
        if (i >= u_max_steps) break;
        vec3 p = ro + rd * t;
        d = map(p);
        if (d < 0.001 || t > 8.0) break;
        t += d;
    }

    vec3 col = vec3(0.02, 0.05, 0.1);
    if (t < 8.0) {
        vec3 p = ro + rd * t;
        vec3 n = calcNormal(p);
        float ao = calcAO(p, n);
        vec3 light = normalize(vec3(1.2, 2.0, -1.0));
        float diff = max(dot(n, light), 0.0);
        float spec = pow(max(dot(reflect(-light, n), -rd), 0.0), 16.0);
        col = (vec3(0.0, 0.72, 0.9) * diff + vec3(1.0, 0.45, 0.2) * spec + vec3(0.08, 0.15, 0.25)) * ao;
    }
    fragColor = vec4(col, 1.0);
}
`;

const VS_SOURCE_WEBGL1 = `
attribute vec2 a_position;
void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const FS_SOURCE_WEBGL1 = `
precision highp float;
uniform vec2 u_resolution;
uniform float u_time;
uniform int u_max_steps;

float map(vec3 p) {
    vec3 q = p;
    float d = length(p) - 1.15;
    for (int i = 0; i < 6; i++) {
        float fi = float(i) + 1.0;
        d += sin(q.x * 2.5 * fi + u_time * 0.7) * cos(q.y * 2.5 * fi + u_time * 0.7) * sin(q.z * 2.5 * fi) * (0.22 / fi);
        q = q.yzx * 1.35 + vec3(0.4, 0.25, 0.15);
    }
    return d * 0.45;
}

vec3 calcNormal(vec3 p) {
    float h = 0.001;
    vec2 k = vec2(1.0, -1.0);
    return normalize(k.xyy * map(p + k.xyy * h) +
                     k.yyx * map(p + k.yyx * h) +
                     k.yxy * map(p + k.yxy * h) +
                     k.xxx * map(p + k.xxx * h));
}

float calcAO(vec3 p, vec3 n) {
    float occ = 0.0;
    float sca = 1.0;
    for (int i = 0; i < 4; i++) {
        float h = 0.01 + 0.08 * float(i);
        float d = map(p + h * n);
        occ += (h - d) * sca;
        sca *= 0.75;
    }
    return clamp(1.0 - 2.0 * occ, 0.0, 1.0);
}

void main() {
    vec2 uv = (gl_FragCoord.xy - 0.5 * u_resolution) / u_resolution.y;
    vec3 ro = vec3(2.6 * sin(u_time * 0.4), 1.6 * cos(u_time * 0.3), 2.6 * cos(u_time * 0.4));
    vec3 ta = vec3(0.0);
    vec3 ww = normalize(ta - ro);
    vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
    vec3 vv = normalize(cross(uu, ww));
    vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.5 * ww);

    float t = 0.0;
    float d = 0.0;
    for (int i = 0; i < 220; i++) {
        if (i >= u_max_steps) break;
        vec3 p = ro + rd * t;
        d = map(p);
        if (d < 0.001 || t > 8.0) break;
        t += d;
    }

    vec3 col = vec3(0.02, 0.05, 0.1);
    if (t < 8.0) {
        vec3 p = ro + rd * t;
        vec3 n = calcNormal(p);
        float ao = calcAO(p, n);
        vec3 light = normalize(vec3(1.2, 2.0, -1.0));
        float diff = max(dot(n, light), 0.0);
        float spec = pow(max(dot(reflect(-light, n), -rd), 0.0), 16.0);
        col = (vec3(0.0, 0.72, 0.9) * diff + vec3(1.0, 0.45, 0.2) * spec + vec3(0.08, 0.15, 0.25)) * ao;
    }
    gl_FragColor = vec4(col, 1.0);
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function initGpuProgram(gl: WebGLRenderingContext, isV2: boolean): boolean {
  const vsSrc = isV2 ? VS_SOURCE_WEBGL2 : VS_SOURCE_WEBGL1;
  const fsSrc = isV2 ? FS_SOURCE_WEBGL2 : FS_SOURCE_WEBGL1;

  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return false;

  const program = gl.createProgram();
  if (!program) return false;

  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return false;
  }

  shaderProgram = program;
  gl.useProgram(program);

  uResolutionLoc = gl.getUniformLocation(program, "u_resolution");
  uTimeLoc = gl.getUniformLocation(program, "u_time");
  uMaxStepsLoc = gl.getUniformLocation(program, "u_max_steps");

  // Quad vertices (-1..1)
  const vertices = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]);
  quadBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);

  const posAttr = gl.getAttribLocation(program, "a_position");
  if (posAttr >= 0) {
    gl.enableVertexAttribArray(posAttr);
    gl.vertexAttribPointer(posAttr, 2, gl.FLOAT, false, 0, 0);
  }

  return true;
}

function queryUnmaskedRenderer(gl: WebGLRenderingContext): string {
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (ext) {
      const renderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      if (typeof renderer === "string" && renderer.trim().length > 0) {
        return renderer.trim();
      }
    }
  } catch {
    // Ignore sandbox restriction
  }
  return "Grafikkarte (WebGL2)";
}

function handleContextLost(e: Event): void {
  e.preventDefault();
  stopGpuStress();
}

function handleContextRestored(): void {
  // Re-initialization if re-triggered
}

export function getActiveGpuRenderer(): string {
  return unmaskedRendererName;
}

export function getCurrentGpuIntensity(): GpuStressIntensity {
  return currentIntensity;
}

export function getCurrentGpuResolution(): GpuStressResolution {
  return currentResolution;
}

export function getActiveRenderDimensions(): { width: number; height: number } {
  return { width: activeRenderWidth, height: activeRenderHeight };
}

export function isGpuStressRunning(): boolean {
  return isRunning;
}

export function startGpuStress(
  canvas: HTMLCanvasElement,
  resolutionOrIntensity: GpuStressResolution | GpuStressIntensity = "1080p",
  optionalIntensity: GpuStressIntensity = "max"
): boolean {
  stopGpuStress();

  let resolution: GpuStressResolution;
  let intensity: GpuStressIntensity;

  if (resolutionOrIntensity === "standard" || resolutionOrIntensity === "max") {
    intensity = resolutionOrIntensity;
    resolution = "1080p";
  } else {
    resolution = resolutionOrIntensity;
    intensity = optionalIntensity;
  }

  activeCanvas = canvas;
  currentResolution = resolution;
  currentIntensity = intensity;

  let isV2 = true;
  let gl: any = canvas.getContext("webgl2", {
    powerPreference: "high-performance",
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
  });

  if (!gl) {
    isV2 = false;
    gl = canvas.getContext("webgl", {
      powerPreference: "high-performance",
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
  }

  if (!gl) {
    return false;
  }

  glContext = gl;
  unmaskedRendererName = queryUnmaskedRenderer(gl);

  canvas.addEventListener("webglcontextlost", handleContextLost, false);
  canvas.addEventListener("webglcontextrestored", handleContextRestored, false);

  if (!initGpuProgram(gl, isV2)) {
    return false;
  }

  isRunning = true;
  const [targetWidth, targetHeight] = getTargetDimensions(gl, resolution);
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  activeRenderWidth = gl.drawingBufferWidth || targetWidth;
  activeRenderHeight = gl.drawingBufferHeight || targetHeight;

  if (resolution === "16k" || resolution === "8k") {
    currentPasses = 1;
  } else if (resolution === "4k") {
    currentPasses = intensity === "max" ? 3 : 1;
  } else if (resolution === "1440p") {
    currentPasses = intensity === "max" ? 6 : 2;
  } else {
    currentPasses = intensity === "max" ? 12 : 5;
  }

  const maxSteps = intensity === "max" ? 200 : 100;
  const targetGpuMs = intensity === "max" ? 14.8 : 9.5;

  const startTime = performance.now();
  let lastFrameTime = startTime;
  let frameCount = 0;

  const renderFrame = (now: number) => {
    if (!isRunning || !glContext || !shaderProgram) return;

    const frameDelta = now - lastFrameTime;
    lastFrameTime = now;

    // TDR Protection: If frame took > 40ms, immediately cut passes to prevent OS lag
    if (frameDelta > 40 && currentPasses > 2) {
      currentPasses = Math.max(1, Math.floor(currentPasses * 0.75));
    }

    const gl = glContext;
    gl.viewport(0, 0, activeRenderWidth, activeRenderHeight);
    gl.useProgram(shaderProgram);

    const elapsedSecs = (now - startTime) / 1000.0;
    if (uResolutionLoc) gl.uniform2f(uResolutionLoc, activeRenderWidth, activeRenderHeight);
    if (uTimeLoc) gl.uniform1f(uTimeLoc, elapsedSecs);
    if (uMaxStepsLoc) gl.uniform1i(uMaxStepsLoc, maxSteps);

    frameCount++;
    // Calibration on frame 1 and every 60 frames (~1 sec):
    // Measures the exact GPU time of a single pass to calibrate pass count
    // so that the GPU hardware execution pipeline is 85-95% saturated.
    if (frameCount % 60 === 1) {
      const t0 = performance.now();
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (typeof gl.finish === "function") {
        gl.finish();
      }
      const singlePassMs = performance.now() - t0;
      if (singlePassMs > 0.05) {
        const calibrated = Math.round(targetGpuMs / singlePassMs);
        const maxPassesForRes = resolution === "16k" ? 1 : resolution === "8k" ? 3 : 45;
        currentPasses = Math.min(maxPassesForRes, Math.max(1, calibrated));
      }
    } else {
      // High-throughput multi-pass draw loop to maintain 85-95% continuous 3D engine saturation
      for (let p = 0; p < currentPasses; p++) {
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }
    }

    animationFrameId = requestAnimationFrame(renderFrame);
  };

  animationFrameId = requestAnimationFrame(renderFrame);
  return true;
}

export function stopGpuStress(): void {
  isRunning = false;

  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
    animationFrameId = null;
  }

  if (activeCanvas) {
    activeCanvas.removeEventListener("webglcontextlost", handleContextLost);
    activeCanvas.removeEventListener("webglcontextrestored", handleContextRestored);
  }

  if (glContext) {
    try {
      if (shaderProgram) {
        glContext.deleteProgram(shaderProgram);
        shaderProgram = null;
      }
      if (quadBuffer) {
        glContext.deleteBuffer(quadBuffer);
        quadBuffer = null;
      }
    } catch {
      // Ignore cleanup error
    }
    glContext = null;
  }

  activeCanvas = null;
}
