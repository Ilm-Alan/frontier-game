export interface MapPoint { x: number; y: number }
interface MapViewportOptions {
  zoomIn: HTMLButtonElement | null;
  zoomOut: HTMLButtonElement | null;
  overview: HTMLButtonElement | null;
  zoomStep: number;
  enabled?(): boolean;
  /** Capture the initial projection; subsequent deltas are client pixels from the drag's origin. */
  beginDrag(): ((x: number, y: number) => void) | null;
  /** A factor greater than one zooms in; the optional anchor is in client pixels. */
  zoom(factor: number, anchor?: MapPoint): void;
  resetView(): void;
  hover(event: PointerEvent | null): void;
  click(event: MouseEvent): void;
}

/** Shared input policy only: each map owns its projection, bounds, drawing and selection. */
export function createMapViewport(svg: SVGSVGElement, options: MapViewportOptions) {
  const events = new AbortController(), listener = { signal: events.signal };
  let drag: { id: number; x: number; y: number; move: (x: number, y: number) => void } | null = null;
  let dragged = false;
  const enabled = () => options.enabled?.() ?? true;
  const zoomIn = () => { if (enabled()) options.zoom(options.zoomStep); };
  const zoomOut = () => { if (enabled()) options.zoom(1 / options.zoomStep); };
  const overview = () => { if (enabled()) options.resetView(); };
  options.zoomIn?.addEventListener("click", zoomIn, listener);
  options.zoomOut?.addEventListener("click", zoomOut, listener);
  options.overview?.addEventListener("click", overview, listener);
  svg.addEventListener("wheel", event => {
    if (!enabled() || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    options.zoom(Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * 0.003), { x: event.clientX, y: event.clientY });
  }, { ...listener, passive: false });
  svg.addEventListener("contextmenu", event => {
    if (!enabled()) return;
    event.preventDefault();
    event.stopPropagation();
  }, listener);
  svg.addEventListener("pointerdown", event => {
    if (!enabled() || (event.button !== 0 && event.button !== 2) || drag) return;
    const move = options.beginDrag();
    if (!move) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, move };
    dragged = false;
    // Do not steal a destination/facet click with capture, or inherit a keyboard focus ring.
    event.preventDefault();
  }, listener);
  svg.addEventListener("pointermove", event => {
    if (!enabled()) return;
    if (drag) {
      if (drag.id !== event.pointerId) return;
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (!dragged && Math.hypot(x, y) < 5) return;
      if (!dragged) svg.setPointerCapture(event.pointerId);
      dragged = true;
      options.hover(null);
      drag.move(-x, -y);
    } else options.hover(event);
  }, listener);
  function endDrag(event: PointerEvent) {
    if (drag?.id !== event.pointerId) return;
    if (event.type !== "pointerup") dragged = true;
    drag = null;
  }
  svg.addEventListener("pointerup", endDrag, listener);
  svg.addEventListener("pointercancel", endDrag, listener);
  svg.addEventListener("lostpointercapture", endDrag, listener);
  svg.addEventListener("pointerleave", () => {
    if (drag && !dragged) reset();
    else options.hover(null);
  }, listener);
  function click(event: MouseEvent) {
    if (event.button !== 0 && event.button !== 2) return;
    if (enabled() && !dragged) options.click(event);
    dragged = false;
  }
  svg.addEventListener("click", click, listener);
  svg.addEventListener("auxclick", click, listener);
  function reset() {
    const id = drag?.id;
    dragged ||= drag !== null;
    drag = null;
    if (id !== undefined && svg.hasPointerCapture(id)) svg.releasePointerCapture(id);
    options.hover(null);
  }
  return {
    reset,
    dispose() { reset(); events.abort(); },
  };
}
