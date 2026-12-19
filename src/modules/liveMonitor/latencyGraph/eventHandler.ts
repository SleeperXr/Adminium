/**
 * @file eventHandler.ts - Mouse, Wheel and Drag Interaction Handlers for LatencyGraph
 */

export interface LatencyGraphInteractionDelegate {
  onDragStart(clientX: number): void;
  onDragMove(clientX: number): void;
  onDragEnd(): void;
  onMouseMove(clientX: number, clientY: number, rect: DOMRect): void;
  onMouseLeave(): void;
  onWheel(deltaY: number): void;
}

export function bindGraphEvents(
  canvas: HTMLCanvasElement,
  delegate: LatencyGraphInteractionDelegate
): () => void {
  const onMouseDown = (e: MouseEvent) => {
    delegate.onDragStart(e.clientX);
    canvas.style.cursor = "grabbing";
  };

  const onWindowMouseMove = (e: MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    if (
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom
    ) {
      delegate.onMouseMove(e.clientX, e.clientY, rect);
    } else {
      delegate.onMouseLeave();
    }
  };

  const onWindowMouseUp = () => {
    delegate.onDragEnd();
    canvas.style.cursor = "crosshair";
  };

  const onMouseLeave = () => {
    delegate.onMouseLeave();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    delegate.onWheel(e.deltaY);
  };

  canvas.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mousemove", onWindowMouseMove);
  window.addEventListener("mouseup", onWindowMouseUp);
  canvas.addEventListener("mouseleave", onMouseLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  return () => {
    canvas.removeEventListener("mousedown", onMouseDown);
    window.removeEventListener("mousemove", onWindowMouseMove);
    window.removeEventListener("mouseup", onWindowMouseUp);
    canvas.removeEventListener("mouseleave", onMouseLeave);
    canvas.removeEventListener("wheel", onWheel);
  };
}
