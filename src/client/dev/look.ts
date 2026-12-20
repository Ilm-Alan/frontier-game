// The look lab (dev): the running renderer's anti-aliasing (engine/finish.ts), its bloom and
// its resolution, switched live, with two anti-aliasing finishes A and B to judge
// against each other: split down the screen at a draggable divider (A left, B right, one frame). A loupe magnifies
// the pixels under the pointer, a readout gives the frame's time (the GPU's where the renderer can time it), and
// buttons jump to the test spots. Closing it puts the player's settings back.
import { ANTIALIAS_MODES, ANTIALIAS_NAMES, type Antialias, type Finish } from "../../engine/finish";
import { Renderer } from "../../engine/renderer";
import { goAboard, takeHelm } from "./flight";
import { normalize, sub, type Vec3 } from "../../shared/flight";
import { SOL } from "../../shared/space";
import type { DevHost } from "./index";
import { button, el, row } from "./ui";

type Mode = "whole" | "split";
/** The world's render scale in place of the resolution setting (null: the setting's). */
const SCALES: readonly (number | null)[] = [null, 1, 0.75, 2 / 3, 0.5];
const LOUPE_ZOOMS = [2, 3, 4] as const;
/** The loupe's side, CSS pixels. */
const LOUPE_SIZE = 240;
/** Frames the readout's medians span. */
const READOUT_FRAMES = 30;

const SPOTS = {
  arrival: { label: "Arrivals", scenario: "arrival" },
  helm: { label: "Helm", scenario: "sol-helm" },
  cabin: { label: "Cabin", scenario: "cabin" },
} as const;
type Spot = keyof typeof SPOTS;

async function goTo(host: DevHost, spot: Spot): Promise<void> {
  if (spot === "arrival") {
    const before = window.frontierSessions ?? 0;
    await host.request("dev.goto", { address: { kind: "ZONE", id: "FARADAY_STATION" }, arrival: { kind: "NEW" } });
    await until(() => (window.frontierSessions ?? 0) > before && window.frontierReady === true, 60_000);
  } else if (spot === "helm") {
    await takeHelm(host);
    const { position } = await host.request("system.home", {}) as { position: Vec3 };
    const faraday = SOL.structures.find(structure => structure.id === "FARADAY")!;
    await host.request("system.teleport", { position, forward: normalize(sub(faraday.position, position)) });
  } else {
    await goAboard(host);
    await host.request("system.stand", { at: [-1.45, 1.4], yaw: Math.PI });
  }
}

function until(test: () => boolean, timeoutMs: number): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const start = performance.now();
  const poll = () => {
    if (test()) return resolve();
    if (performance.now() - start > timeoutMs) return reject(new Error(`timed out after ${timeoutMs / 1000} s`));
    setTimeout(poll, 100);
  };
  poll();
  return promise;
}

/** `?look[=arrival|helm|cabin]&a=<aa>&b=<aa>&split[=0.5]`: a finish is an anti-aliasing mode (taa, fxaa, off). */
function parseFinish(text: string | null, base: Finish): Finish {
  const part = (text ?? "").trim();
  return (ANTIALIAS_MODES as readonly string[]).includes(part) ? { aa: part as Antialias } : { ...base };
}

const median = (values: readonly number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[sorted.length >> 1]!;
};

/** What the lab keeps while closed, so reopening it in the same page finds A and B as they were. */
const kept: { a?: Finish; b?: Finish; mode?: Mode; at?: number; loupe?: boolean; zoom?: number; timing?: boolean } = {};

export function mountLook(host: DevHost, onClose: () => void, fromUrl: boolean): () => void {
  const engine = window.frontierEngine;
  if (!(engine instanceof Renderer)) {
    onClose();
    return () => {};
  }
  /** The player's finish (Settings › Graphics › Anti-aliasing) when the lab opened, put back when it closes. */
  const game: Finish = { ...engine.finish };
  const other = (finish: Finish): Finish => ({ aa: finish.aa === "taa" ? "off" : "taa" });
  const params = new URLSearchParams(location.search);
  const a: Finish = fromUrl && params.has("a") ? parseFinish(params.get("a"), game) : { ...(kept.a ?? game) };
  const b: Finish = fromUrl && params.has("b") ? parseFinish(params.get("b"), other(game)) : { ...(kept.b ?? other(game)) };
  let mode: Mode = fromUrl && params.has("split") ? "split" : kept.mode ?? "whole";
  let at = fromUrl && params.get("split") ? Math.min(0.95, Math.max(0.05, Number(params.get("split")) || 0.5)) : kept.at ?? 0.5;
  let loupeOn = kept.loupe ?? false;
  let zoom = kept.zoom ?? 3;
  /** The renderer's pass switches, whole frame (the bloom's is also the player's Bloom setting). */
  const passes: Record<string, boolean> = engine.enabled;
  /** What they were when the lab opened, put back when it closes. */
  const passesBefore = { ...passes };
  engine.frameTiming = kept.timing ?? true;

  // The panel: docked as the dev panels are, over every scene.
  const root = el("section", "dev-panel look-panel");
  const head = el("header", "dev-head");
  const close = button("×", onClose, "dev-close");
  head.append(el("span", "", "Look lab"), close);
  const body = el("div", "dev-body");
  const status = el("p", "dev-status");
  root.append(head, body, status);
  const say = (text: string, error = false) => {
    status.className = error ? "dev-status dev-error" : "dev-status";
    status.textContent = text;
  };
  const run = (work: () => Promise<unknown>, done: string) => {
    say("…");
    work().then(() => say(done), error => say(error instanceof Error ? error.message : String(error), true));
  };

  // Mode, and the quick comparisons.
  const modeButtons = { whole: button("A whole", () => setMode("whole")), split: button("Split A | B", () => setMode("split")) };
  body.append(row("Show", [modeButtons.whole, modeButtons.split]));
  const quick = el("div", "dev-row dev-buttons");
  quick.append(el("span", "dev-label", "Compare"));
  const pairs: [Antialias, Antialias][] = [["taa", "fxaa"], ["taa", "off"], ["fxaa", "off"]];
  for (const [left, right] of pairs) {
    quick.append(button(`${ANTIALIAS_NAMES[left]} | ${ANTIALIAS_NAMES[right]}`, () => {
      a.aa = left;
      b.aa = right;
      setMode("split");
      refresh();
    }));
  }
  body.append(quick);

  // A and B.
  const grid = el("div", "look-grid");
  grid.append(el("span", "dev-label", ""), el("span", "look-side", "A (left)"), el("span", "look-side", "B (right)"));
  const controls: { refresh(): void }[] = [];
  const aaSelect = (side: Finish) => {
    const select = el("select");
    for (const mode of ANTIALIAS_MODES) select.append(new Option(ANTIALIAS_NAMES[mode], mode));
    select.addEventListener("change", () => { side.aa = select.value as Antialias; apply(); });
    controls.push({ refresh: () => { select.value = side.aa; } });
    return select;
  };
  grid.append(el("span", "dev-label", "Anti-aliasing"), aaSelect(a), aaSelect(b));
  body.append(grid);
  body.append(row("", [
    button("Game", () => { Object.assign(a, game); Object.assign(b, other(game)); refresh(); }),
    button("Swap", () => { const t = { ...a }; Object.assign(a, b); Object.assign(b, t); refresh(); }),
    button("B = A", () => { Object.assign(b, a); refresh(); }),
  ]));

  const scale = el("select");
  SCALES.forEach((value, i) => scale.append(new Option(value === null ? "Game setting" : `${Math.round(value * 100)} %`, String(i))));
  scale.value = String(Math.max(0, SCALES.indexOf(engine.finishScale)));
  scale.addEventListener("change", () => { engine.finishScale = SCALES[Number(scale.value)] ?? null; });
  body.append(row("Resolution", [scale]));
  const bloomBox = el("input");
  bloomBox.type = "checkbox";
  bloomBox.checked = passes.bloom!;
  bloomBox.addEventListener("change", () => { passes.bloom = bloomBox.checked; });
  body.append(row("Bloom", [bloomBox]));

  // The loupe and the readout.
  const loupeBox = el("input");
  loupeBox.type = "checkbox";
  loupeBox.checked = loupeOn;
  loupeBox.addEventListener("change", () => { loupeOn = loupeBox.checked; loupe.hidden = !loupeOn; });
  const zoomSelect = el("select");
  for (const z of LOUPE_ZOOMS) zoomSelect.append(new Option(`${z}×`, String(z)));
  zoomSelect.value = String(zoom);
  zoomSelect.addEventListener("change", () => { zoom = Number(zoomSelect.value); });
  const timingBox = el("input");
  timingBox.type = "checkbox";
  timingBox.checked = engine.frameTiming;
  timingBox.addEventListener("change", () => { engine.frameTiming = timingBox.checked; });
  body.append(row("Loupe", [loupeBox, zoomSelect]), row("GPU timer", [timingBox,
    el("span", "dev-small", "timestamp queries")]));

  // The test spots, and the price command for A against B there.
  let spot: Spot = fromUrl && params.get("look") && params.get("look")! in SPOTS ? params.get("look") as Spot : "arrival";
  const spots = el("div", "dev-row dev-buttons");
  spots.append(el("span", "dev-label", "Go to"));
  for (const id of Object.keys(SPOTS) as Spot[]) {
    spots.append(button(SPOTS[id].label, () => { spot = id; run(() => goTo(host, id), `at ${SPOTS[id].label}`); }));
  }
  body.append(spots);
  body.append(row("Price", [button("Copy A → B command", () => {
    const js = (finish: Finish) => `Object.assign(engine.finish, ${JSON.stringify(finish)})`;
    const command = `bun run shot ab frame ${SPOTS[spot].scenario} --a '${js(a)}' --b '${js(b)}'`;
    void navigator.clipboard?.writeText(command).catch(() => {});
    say(command);
  })]));
  body.append(el("p", "dev-small", "Drag the divider to move the split."));
  host.root.append(root);

  // Over the view, unzoomed: the divider and its labels, the loupe and the readout.
  const divider = el("div", "look-divider");
  const labelA = el("span", "look-tag look-tag-a"), labelB = el("span", "look-tag look-tag-b");
  divider.append(el("span", "look-grip"));
  const loupe = el("canvas", "look-loupe");
  loupe.hidden = !loupeOn;
  const readout = el("div", "look-readout");
  document.body.append(divider, labelA, labelB, loupe, readout);
  let dragging = false;
  divider.addEventListener("pointerdown", event => {
    dragging = true;
    divider.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  divider.addEventListener("pointermove", event => {
    if (!dragging) return;
    at = Math.min(0.98, Math.max(0.02, event.clientX / innerWidth));
    apply();
  });
  divider.addEventListener("pointerup", () => { dragging = false; });

  function setMode(next: Mode) {
    mode = next;
    apply();
  }
  function refresh() {
    for (const control of controls) control.refresh();
    apply();
  }
  /** Puts the lab's state on the renderer and the overlay. */
  function apply() {
    const split = mode === "split";
    Object.assign(engine!.finish, a);
    engine!.finishSplit = split ? { at, b: { ...b } } : null;
    for (const [id, node] of Object.entries(modeButtons)) node.classList.toggle("dev-on", id === mode);
    grid.classList.toggle("look-whole", mode === "whole");
    divider.hidden = labelB.hidden = !split;
    divider.style.left = `${at * 100}%`;
    labelA.textContent = `A: ${ANTIALIAS_NAMES[a.aa]}`;
    labelB.textContent = `B: ${ANTIALIAS_NAMES[b.aa]}`;
    labelA.style.right = split ? `${(1 - at) * 100}%` : "";
    labelA.classList.toggle("look-tag-whole", !split);
    labelB.style.left = `${at * 100}%`;
  }
  refresh();

  let pointer = { x: innerWidth / 2, y: innerHeight / 2 };
  const onPointer = (event: PointerEvent) => { pointer = { x: event.clientX, y: event.clientY }; };
  addEventListener("pointermove", onPointer, { passive: true });

  // Each animation frame: the readout, medians of the frames' intervals and the GPU's times.
  const frames: number[] = [], gpu: number[] = [];
  let last = 0, raf = 0, shown = 0;
  const context = loupe.getContext("2d")!;
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    if (last) frames.push(now - last);
    last = now;
    if (frames.length > READOUT_FRAMES) frames.shift();
    const ms = engine.gpuFrameMs();
    if (ms !== null) gpu.push(ms);
    if (gpu.length > READOUT_FRAMES) gpu.shift();
    if (now - shown > 250) {
      shown = now;
      const frame = median(frames);
      const split = engine.finishSplit !== null;
      const memory = engine.gpuMemory();
      readout.textContent = `${split ? "A | B" : "A"}: frame ${frame.toFixed(1)} ms (${Math.round(1000 / Math.max(frame, 1e-3))} fps)`
        + (engine.frameTiming && gpu.length ? `, GPU ${median(gpu).toFixed(1)} ms${split ? " (both sides)" : ""}` : "")
        + `, resident GPU ${(memory.bytes / 2 ** 20).toFixed(0)} / ${(memory.budgetBytes / 2 ** 20).toFixed(0)} MiB${memory.bytes > memory.budgetBytes ? " OVER BUDGET" : ""}`;
    }
  };
  function drawLoupe() {
    const canvas = document.getElementById("world");
    if (!(canvas instanceof HTMLCanvasElement)) return;
    const dpr = devicePixelRatio;
    if (loupe.width !== Math.round(LOUPE_SIZE * dpr)) loupe.width = loupe.height = Math.round(LOUPE_SIZE * dpr);
    const ratio = canvas.width / innerWidth;
    const side = (LOUPE_SIZE / zoom) * ratio;
    const sx = pointer.x * ratio - side / 2, sy = pointer.y * ratio - side / 2;
    context.imageSmoothingEnabled = false;
    context.fillStyle = "#000";
    context.fillRect(0, 0, loupe.width, loupe.height);
    context.drawImage(canvas, sx, sy, side, side, 0, 0, loupe.width, loupe.height);
    const mid = loupe.width / 2;
    context.strokeStyle = "#e0a54e80";
    context.lineWidth = 1;
    context.strokeRect(mid - 6, mid - 6, 12, 12);
    // Beside the pointer, never under it, turned in from the window's edges.
    const left = pointer.x + 24 + LOUPE_SIZE > innerWidth ? pointer.x - 24 - LOUPE_SIZE : pointer.x + 24;
    const top = pointer.y + 24 + LOUPE_SIZE > innerHeight ? pointer.y - 24 - LOUPE_SIZE : pointer.y + 24;
    loupe.style.transform = `translate(${left}px, ${top}px)`;
  }
  // As each frame is drawn, while the canvas still holds it: the loupe.
  engine.onFrame = () => { if (loupeOn) drawLoupe(); };
  raf = requestAnimationFrame(tick);

  if (fromUrl && params.get("look") && params.get("look")! in SPOTS) run(() => goTo(host, spot), `at ${SPOTS[spot].label}`);

  return () => {
    Object.assign(kept, { a: { ...a }, b: { ...b }, mode, at, loupe: loupeOn, zoom, timing: engine.frameTiming });
    cancelAnimationFrame(raf);
    engine.onFrame = null;
    removeEventListener("pointermove", onPointer);
    Object.assign(engine.finish, game);
    engine.finishSplit = null;
    engine.finishScale = null;
    engine.frameTiming = false;
    Object.assign(passes, passesBefore);
    root.remove();
    divider.remove();
    labelA.remove();
    labelB.remove();
    loupe.remove();
    readout.remove();
  };
}
