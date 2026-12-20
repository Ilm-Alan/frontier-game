import type { Vec3 } from "../../shared/flight";
import { distanceText, shipSpeed } from "../../shared/format";
import { shipStopped } from "../../shared/dock";
import { keyHint, type Action } from "../input/bindings";
import { cssZoom, h, screenRect, setAttr, setData, setFraction, setHidden, setStyle, setText } from "../hud/dom";
import { markerPriority, STACK_TIER, type MarkerContext } from "../view/markers";
import { PLATE_SELECTED_SCALE, plateBar } from "../hud/plate";
import { markSvg, type MarkName, type RankStar } from "../hud/marks";
import { rankMarkElement, type LevelTone, type RankMarkElement } from "../hud/units";
import { actPicture, showAct, type Act } from "../hud/act";
import { symbolFor, type ColourRole } from "../hud/symbols";
import { token } from "../hud/tokens";
import { copyTable, say, template } from "../../shared/copy";
import "./space.css";

/** The helm's one context prompt, named for what Interact does: Warp's body or the docked station's own transporter. */
export const HELM_PROMPTS = copyTable("helm prompts", "control", {
  WARP: template((body: string) => `Warp to ${body}`, ["Luna"]),
  TRANSPORTER: template((station: string) => `${station} Transporter`, ["Faraday Station"]),
});

export interface HudMarker extends MarkerContext {
  id: string;
  name: string;
  /** Enemy identity and priority stay independent of its current stance toward this viewer. */
  disposition?: "neutral" | "hostile";
  tapped?: boolean;
  /** An enemy's level, shown before its name on its plate in the colour of its gap to yours (`difficulty`), as on the ground. */
  level?: number;
  difficulty?: LevelTone;
  /** An elite or boss enemy's star left of its name, as a ground nameplate wears it. */
  star?: RankStar | null;
  /** Distance from the ship, metres. */
  distance: number;
  /** Inside a place's authored boundary (an area's, or a race's or other activity's); physical targets retain numeric ranges. */
  arrived?: boolean;
  /** Viewport CSS pixels; when `onScreen` is false, the point on the screen's edge toward it and the arrow's angle. */
  x: number; y: number; onScreen: boolean; angle: number;
  /** The world point the marker stands for, metres; `x` and `y` are its projection. */
  position: Vec3;
  /** True projected destination, or a distant bearing point behind the camera, for viewport-edge fitting. */
  edgeAim?: { x: number; y: number };
  /** Undiscovered places hide their names; bodies are permanent named navigation anchors. */
  known: boolean;
  /** Kind mark shown at its world position or as an off-screen direction cue. */
  icon?: MarkName;
  /** The colour role of the symbol (hud/symbols.ts); absent, the kind's own. */
  role?: ColourRole;
  /** A bar under the name, as a ground nameplate's: an enemy's shields always, anything else's while hurt, and the target's. */
  vital?: { kind: "health" | "shields"; share: number };
  /** A physical object's projected half-size on screen, CSS px (Infinity past the screen), only while it is on screen. */
  extent?: number;
  /** Opacity while a rock's plate fades with its slot, or the planet ahead's marker with its disc on a ride; absent, whole. */
  fade?: number;
  /** An enemy fighting you or your party: off the screen its bearing is a stance-coloured arrow, not its symbol. */
  fighting?: boolean;
  /** Hidden behind scenery; eligible navigation and offscreen direction cues ignore this. */
  occluded?: boolean;
}
interface HudFrame {
  speed: number;
  /** Normal top speed (m/s): a full throttle bar. */
  topSpeed: number;
  /** Persistent engine throttle, 0–1. */
  throttle: number;
  /**
   * Authoritative committed travel (a Warp ride): its elapsed share of its time, 0–1, and its own top speed (m/s), at
   * which its shimmer runs fastest. Normal throttle indicators stay suppressed.
   */
  travel: { progress: number; peak: number } | null;
  /** Set while Warp owns Interact: a Warp destination on the nose at full speed; `ready` unless Warp would be refused. */
  warp?: { text: string; ready: boolean } | null;
  /** Nearby race beacon; owns the same single context action as transport and Warp. */
  race?: { text: string } | null;
  /** Absolute compass heading of the nose, degrees (0 N, 90 E); null in vertical flight. */
  heading: number | null;
  /** Absolute nose pitch above the ecliptic, degrees, −90 to +90. */
  pitch: number;
  /** Orbital-plane up projected onto the ship's right, up and nose axes; excludes decorative turn banking. */
  referenceUp: readonly [right: number, up: number, forward: number];
  markers: readonly HudMarker[];
  /** The last bump's strength (0–1), for the edge flash. */
  impact: number;
  /**
 * The station whose docking zone your own ship is in (outside Warp): its name, whether the ship has stopped,
 * and with the window open, the pad Interact beams down to.
 */
  dock: { name: string; stopped: boolean; beam: string | null } | null;
}
export interface FlightHud {
  update(frame: HudFrame): void;
  /** The visible glyph or caption under a viewport point, including pinned bearings. */
  pickMarker(x: number, y: number): HudMarker | null;
  /** The top centre of `id`'s plate over its object on screen, viewport px; false when it wears none there. */
  plateTop(id: string, out: { x: number; y: number }): boolean;
  show(on: boolean): void;
  dispose(): void;
}

export interface LabelBox { x0: number; y0: number; x1: number; y1: number }
/** A waypoint marker's glyph about its true projected point, authored overlay pixels. */
export const GLYPH_REACH: LabelBox = { x0: -12, y0: -12, x1: 12, y1: 12 };
/** Conservative text width and full stacked cluster reach. */
const LABEL = { charWidth: 8, reach: 40 } as const;
const markerRange = (marker: HudMarker): string => marker.arrived ? "" : distanceText(marker.distance, "space");
/** What a marker stands for in draw order: the target, then quest and course guidance, then the rest. */
const stackTier = (m: HudMarker) => m.targeted ? STACK_TIER.target : m.questRelevant || m.course ? STACK_TIER.quest : STACK_TIER.other;
/**
 * A physical object's frame, CSS px: the target's four corners stand `frameHalf` from its centre, and every plate sits
 * `gap` above that, so selecting something never moves its plate. `grow` × its projected half-size, never under `min`.
 */
export const TARGET_FRAME = { min: 16, grow: 1.25, gap: 4 } as const;
export const frameHalf = (extent: number) => Math.max(TARGET_FRAME.min, extent * TARGET_FRAME.grow);
/**
 * A speck's symbol: a physical object this small on screen (projected half-size, CSS px) shows its kind symbol on it,
 * fading out from `fade` to `gone` as it grows into something the eye finds alone; the symbol never covers a body.
 */
const SPECK = { fade: 4, gone: 9 } as const;
/** Plates are a physical marker's on-screen look: name, bar and distance stacked over the object, nothing on it. */
const PHYSICAL: Partial<Record<HudMarker["kind"], true>> = { RESOURCE: true, SHIP: true, HOSTILE: true };
/** A plate's height (name, bar and distance), authored px: it stays this far below the top of the screen. */
const PLATE_HEIGHT = 44;
/** The target's plate at the screen's edge: the corner pointing out stands this far (authored px) off the plate's side. */
const EDGE_PLATE_GAP = 10;
/** Intersect a bearing with the viewport inset needed by its glyph or caption, never with UI bounds. */
function fitMarkerBearing(x: number, y: number, reach: LabelBox, width: number, height: number, scale: number, inset = 44): { x: number; y: number } | null {
  const left = Math.max(inset, -reach.x0 + 4) * scale, right = width - Math.max(inset, reach.x1 + 4) * scale;
  const top = Math.max(inset, -reach.y0 + 4) * scale, bottom = height - Math.max(inset, reach.y1 + 4) * scale;
  if (left > right || top > bottom) return null;
  const cx = width / 2, cy = height / 2, dx = x - cx, dy = y - cy;
  const kx = (dx < 0 ? cx - left : right - cx) / Math.max(1e-6, Math.abs(dx));
  const ky = (dy < 0 ? cy - top : bottom - cy) / Math.max(1e-6, Math.abs(dy));
  const k = Math.min(kx, ky);
  return {
    x: kx <= ky ? (dx < 0 ? left : right) : Math.max(left, Math.min(right, cx + dx * k)),
    y: ky <= kx ? (dy < 0 ? top : bottom) : Math.max(top, Math.min(bottom, cy + dy * k)),
  };
}

/** Fit each offscreen caption to its bearing independently; nearby bearings may overlap naturally. Fills and returns `out`. */
function placeFlightMarkers(markers: readonly HudMarker[], width: number, height: number, scale: number, out: HudMarker[]): HudMarker[] {
  out.length = 0;
  for (const m of markers) if (!m.occluded || m.selected || m.navigation || m.questRelevant || m.kind === "BODY" || m.kind === "GUIDE" || !m.onScreen) out.push(m);
  out.sort((a, b) => markerPriority(a) - markerPriority(b) || a.distance - b.distance || a.id.localeCompare(b.id));
  for (let i = 0; i < out.length; i++) {
    const marker = out[i]!;
    if (marker.onScreen) continue;
    const reach = GLYPH_REACH;
    const aim = marker.edgeAim ?? {
      x: width / 2 + Math.sin(marker.angle) * Math.max(width, height) * 2,
      y: height / 2 - Math.cos(marker.angle) * Math.max(width, height) * 2,
    };
    // The target's plate lies inward of its corner, so only the corner needs room at the edge.
    const edgePlate = !!PHYSICAL[marker.kind] && !!marker.targeted;
    const half = Math.max(Math.max((marker.known ? marker.name : "Undiscovered").length, markerRange(marker).length) * LABEL.charWidth / 2, marker.selected && marker.vital ? 48 : 0);
    const captionReach = edgePlate ? reach : { x0: Math.min(reach.x0, -half), x1: Math.max(reach.x1, half), y0: -LABEL.reach, y1: LABEL.reach };
    const spot = fitMarkerBearing(aim.x, aim.y, captionReach, width, height, scale)
      ?? fitMarkerBearing(aim.x, aim.y, reach, width, height, scale, 4)
      ?? { x: marker.x, y: marker.y };
    out[i] = { ...marker, ...spot, angle: Math.atan2(aim.x - spot.x, spot.y - aim.y) };
  }
  return out;
}
/**
 * The throttle ladder: `count` cells, each lit while the speed (a share of top speed) reaches its middle, under a lever
 * at the throttle's setting. Lit cells more than `settled` over the setting are red (speed the throttle no longer asks
 * for, as when a collision cuts it); unlit cells
 * under it are dim, the speed the throttle asks for. Each cell flashes once as it changes and fades back within its
 * seconds: white-hot as the speed lights it (`flash`), red as the speed drops below it (`fade`).
 * A Warp ride turns the ladder cobalt in place, never filling it: a sweep runs left to right over `sweep` seconds, each
 * cell flashing pale as it turns, and at arrival back right to left, each lit cell flashing white-hot as it turns amber.
 * Through the ride the lever marks its progress (its elapsed share of its time) with the cells it has passed dimmer,
 * and a pale shimmer runs along the bar at `slow` to `fast` passes a second with the ride's speed (the square root of
 * its share of Warp speed). A gap over `gap` seconds (a hidden HUD, a ride already under way) flashes and sweeps nothing.
 */
const GAUGE = { count: 20, flash: 0.25, fade: 0.45, settled: 0.01, sweep: 0.3, slow: 0.4, fast: 1.6, gap: 0.25 } as const;
export type GaugeCell = "on" | "want" | "over" | "warp" | "passed" | null;
export type GaugeFlash = "hot" | "red" | "warp" | null;
/**
 * The ladder as drawn, and its memory between frames: the lit cells, until when each cell's flash shows, when the last
 * ride began or ended (the sweep's start; −Infinity after a gap), the lever (0–1) and the shimmer's place (0–1, −1 none).
 */
export interface Gauge {
  cells: GaugeCell[]; flashes: GaugeFlash[]; lever: number; shimmer: number;
  at: number; riding: boolean; lit: number; until: number[]; swept: number;
}
export const restingGauge = (): Gauge => ({
  cells: new Array<GaugeCell>(GAUGE.count).fill(null), flashes: new Array<GaugeFlash>(GAUGE.count).fill(null), lever: 0, shimmer: -1,
  at: -Infinity, riding: false, lit: 0, until: new Array<number>(GAUGE.count).fill(-Infinity), swept: -Infinity,
});
/** Advances the ladder to a frame at `now` seconds, writing its cells, their flashes, its lever and its shimmer. */
export function stepGauge(gauge: Gauge, frame: Pick<HudFrame, "speed" | "topSpeed" | "throttle" | "travel">, now: number) {
  const { count } = GAUGE, riding = frame.travel !== null, gap = now - gauge.at > GAUGE.gap;
  const lit = Math.round(Math.min(1, frame.speed / frame.topSpeed) * count);
  if (gap || riding !== gauge.riding) {
    gauge.until.fill(-Infinity), gauge.flashes.fill(null);
    gauge.swept = gap ? -Infinity : now;
  } else if (!riding) {
    for (let i = gauge.lit; i < lit; i++) { gauge.until[i] = now + GAUGE.flash; gauge.flashes[i] = "hot"; }
    for (let i = lit; i < gauge.lit; i++) { gauge.until[i] = now + GAUGE.fade; gauge.flashes[i] = "red"; }
  }
  const progress = frame.travel?.progress ?? 0;
  for (let i = 0; i < count; i++) {
    const middle = (i + 0.5) / count;
    // When the sweep reaches the cell: left to right into a ride, right to left out of one.
    const turns = gauge.swept + GAUGE.sweep * (riding ? i : count - 1 - i) / count;
    const cobalt = riding === (now >= turns);
    gauge.cells[i] = cobalt ? !riding || middle < progress ? "passed" : "warp"
      : riding ? "on" : i < lit ? middle > frame.throttle + GAUGE.settled ? "over" : "on" : middle <= frame.throttle ? "want" : null;
    if (now >= turns && now < turns + GAUGE.flash) gauge.flashes[i] = riding ? "warp" : i < lit ? "hot" : null;
    else if (gauge.until[i]! <= now) gauge.flashes[i] = null;
  }
  gauge.lever = riding ? Math.min(1, Math.max(0, progress)) : frame.throttle;
  if (frame.travel && now >= gauge.swept + GAUGE.sweep) {
    const pace = Math.sqrt(Math.min(1, frame.speed / frame.travel.peak));
    const step = gauge.shimmer < 0 ? 0 : (now - gauge.at) * (GAUGE.slow + (GAUGE.fast - GAUGE.slow) * pace);
    gauge.shimmer = (Math.max(0, gauge.shimmer) + step) % 1;
  } else gauge.shimmer = -1;
  gauge.at = now; gauge.riding = riding; gauge.lit = lit;
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, parent?: HTMLElement, text?: string) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  parent?.append(node);
  return node;
};

/** What the prompts do when clicked: as their keys do. */
interface PromptActions { interact(): void }

export function createFlightHud(layer: HTMLElement, actions: PromptActions): FlightHud {
  const root = el("div", "space-hud", layer);
  // Keep viewport coordinates outside the scaled scene layer, below HUD controls and windows.
  const markers = el("div", "sh-markers", document.body);
  const theme = getComputedStyle(document.documentElement);
  const tapeColours = { text: theme.getPropertyValue("--text") };
  const flash = el("div", "sh-flash", root);

  const heading = el("div", "sh-heading", root);
  const tape = el("canvas", "sh-tape", heading);
  tape.width = 360; tape.height = 48;
  const vertical = el("div", "sh-vertical", heading);
  const attitude = el("div", "sh-attitude", heading);
  attitude.innerHTML = `<svg viewBox="-40 -40 80 80">
    <circle class="sh-attitude-lower" r="30"/>
    <path class="sh-attitude-upper" d="M-30 0 A30 30 0 0 1 30 0 L-30 0Z"/>
    <circle class="sh-attitude-rim-ink" r="31"/>
    <circle class="sh-attitude-rim" r="31"/>
  </svg>`;
  const attitudeUpper = attitude.querySelector<SVGPathElement>(".sh-attitude-upper")!;
  /** The dial as drawn, to a hundredth of a unit or degree (the dial is 80 across): a ship at rest redraws nothing. */
  let drawnAttitude = "";

  function drawAttitude(frame: HudFrame) {
    const [right, up, forward] = frame.referenceUp;
    // Orthographic hemisphere: the equator projects to an ellipse, including a full disc at either pole.
    const radius = Math.min(1, Math.abs(forward)) * 30;
    const equator = radius < 0.005 ? "L-30 0" : `A30 ${radius.toFixed(2)} 0 0 ${forward > 0 ? 1 : 0} -30 0`;
    const turn = `rotate(${(Math.atan2(right, up) * 180 / Math.PI).toFixed(2)})`;
    if (turn + equator === drawnAttitude) return;
    drawnAttitude = turn + equator;
    attitudeUpper.setAttribute("transform", turn);
    attitudeUpper.setAttribute("d", `M-30 0 A30 30 0 0 1 30 0 ${equator}Z`);
  }

  const panel = el("div", "sh-flight", root);
  const speedRow = el("div", "sh-speed", panel);
  const speedValue = el("span", "sh-speed-value", speedRow);
  const speedUnit = el("span", "sh-speed-unit", speedRow);
  // The throttle ladder (GAUGE): cells lit to the speed under a lever at the throttle's setting, on a Warp ride turned
  // cobalt under the ride's progress with a shimmer running along them. The flashes' lengths are the ladder's own.
  const gauge = el("div", "sh-gauge-track", panel);
  gauge.style.setProperty("--flash", `${GAUGE.flash}s`);
  gauge.style.setProperty("--fade", `${GAUGE.fade}s`);
  const cells = Array.from({ length: GAUGE.count }, () => el("div", "sh-gauge-cell", gauge));
  const shimmer = el("div", "sh-gauge-shimmer", gauge);
  const lever = el("div", "sh-gauge-lever", gauge);
  const ladder = restingGauge();

  // One context action above the flight block; unavailable actions remain pressable to explain the refusal.
  const prompts = el("div", "sh-prompts", root);
  /** The docked station's prompt words, said again only when the station changes. */
  const dockSaid = { name: "", text: "" };
  const interactPrompt = el("button", "sh-prompt", prompts);
  interactPrompt.type = "button";
  interactPrompt.addEventListener("click", () => actions.interact());
  /** A prompt's key, picture and words, redrawn only when they change; null hides it. */
  function setPrompt(node: HTMLButtonElement, said: [Action, string, Act] | null) {
    setHidden(node, !said);
    const key = said ? `${keyHint(said[0])}|${said[1]}|${said[2]}` : "";
    if (!said || node.dataset.drawn === key) return;
    node.dataset.drawn = key;
    node.textContent = "";
    el("kbd", "", node, keyHint(said[0]));
    const picture = actPicture();
    showAct(picture, said[2]);
    node.append(picture, h("span", null, said[1]));
  }
  const pool = new Map<string, { marker: HudMarker; node: HTMLElement; glyph: HTMLElement; plate: HTMLElement; quest: HTMLElement; icon: string;
    star: RankMarkElement; name: HTMLElement; level: HTMLElement; text: HTMLElement; distance: HTMLElement; vital: HTMLElement | null;
    /** Its plate's foot above the object, authored px, while it wears one over the object; null otherwise. */
    plateBottom: number | null }>();
  const seen = new Set<string>(), placed: HudMarker[] = [], stacked: HudMarker[] = [], stack = new Map<string, number>();
  const brush = tape.getContext("2d")!;
  let tapeHeading: number | null = NaN, tapeWidth = 0, tapeAperture = 0;
  const invalidateTape = () => { tapeHeading = NaN; };
  document.fonts.addEventListener("loadingdone", invalidateTape);
  // Sizes read as layout settles, never mid-frame: a layout read in `update` makes the browser restyle and lay out the
  // page there, every frame anything in the HUD changed. The markers' scale is their zoom: screen px per px of their own,
  // the interface scale's, known from the first frame.
  const measured = { tape: 0, attitude: 0, markerLeft: 0, markerTop: 0, markerScale: cssZoom(markers) };
  /** Each plate's laid-out height, authored px, as last measured. */
  const plateHeights = new WeakMap<Element, number>();
  const sizes = new ResizeObserver(records => {
    const bounds = screenRect(markers);
    measured.tape = tape.clientWidth;
    measured.attitude = attitude.clientWidth;
    measured.markerLeft = bounds.left; measured.markerTop = bounds.top;
    measured.markerScale = markers.offsetWidth > 0 ? bounds.width / markers.offsetWidth : 1;
    for (const { target } of records) if (target.classList.contains("sh-marker-plate")) plateHeights.set(target, (target as HTMLElement).offsetHeight);
  });
  for (const element of [tape, attitude, markers]) sizes.observe(element);

  function drawTape(frame: HudFrame) {
    setHidden(vertical, frame.heading !== null);
    setText(vertical, frame.pitch < 0 ? "DOWN" : "UP");
    if (measured.tape > 0 && tape.width !== measured.tape) tape.width = measured.tape;
    const w = tape.width, h = tape.height, perDegree = 3.2;
    const aperture = measured.attitude * 31 / 80;
    if (tapeHeading === frame.heading && tapeWidth === w && tapeAperture === aperture) return;
    tapeHeading = frame.heading; tapeWidth = w; tapeAperture = aperture;
    brush.clearRect(0, 0, w, h);
    if (frame.heading === null) return;
    brush.font = '600 12px "Sofia Sans", sans-serif';
    brush.shadowColor = token("--outline");
    brush.shadowBlur = 4;
    // The ruler's line ends at the ball; its ticks run on underneath, so they slide behind the ball's round edge as the
    // heading turns instead of vanishing short of it.
    brush.beginPath();
    brush.moveTo(0, 44); brush.lineTo(w / 2 - aperture, 44);
    brush.moveTo(w / 2 + aperture, 44); brush.lineTo(w, 44);
    brush.strokeStyle = token("--outline"); brush.lineWidth = 3; brush.stroke();
    brush.strokeStyle = tapeColours.text; brush.lineWidth = 1; brush.globalAlpha = .4; brush.stroke();
    brush.globalAlpha = 1;
    brush.strokeStyle = token("--outline");
    brush.lineWidth = 3;
    brush.lineJoin = "round";
    brush.textAlign = "center";
    for (let d = Math.floor((frame.heading - 90) / 5) * 5; d <= frame.heading + 90; d += 5) {
      const x = w / 2 + (d - frame.heading) * perDegree;
      const fade = 1 - Math.abs(x - w / 2) / (w / 2);
      brush.globalAlpha = Math.max(0, fade);
      brush.fillStyle = tapeColours.text;
      const major = d % 30 === 0;
      brush.strokeRect(x - 0.75, major ? 30 : 36, 1.5, major ? 14 : 8);
      brush.fillRect(x - 0.75, major ? 30 : 36, 1.5, major ? 14 : 8);
      if (major) {
        const label = String(((d % 360) + 360) % 360);
        brush.strokeText(label, x, 16);
        brush.fillText(label, x, 16);
      }
    }
    brush.globalAlpha = 1;
  }

  return {
    update(frame) {
      const s = shipSpeed(frame.speed);
      setText(speedValue, s.value);
      setText(speedUnit, s.unit);
      stepGauge(ladder, frame, performance.now() / 1000);
      // The lever and shimmer in tenths of a percent, so a steady bar never restyles.
      setStyle(lever, "left", `${Math.round(ladder.lever * 1000) / 10}%`);
      setHidden(shimmer, ladder.shimmer < 0);
      if (ladder.shimmer >= 0) setStyle(shimmer, "--at", `${Math.round(ladder.shimmer * 1000) / 1000}`);
      cells.forEach((cell, i) => {
        setData(cell, "cell", ladder.cells[i]!);
        setData(cell, "flash", ladder.flashes[i]!);
      });
      panel.classList.toggle("idle", !frame.travel && frame.throttle === 0 && shipStopped(frame.speed));
      drawTape(frame);
      drawAttitude(frame);

      seen.clear();
      const visibleMarkers = placeFlightMarkers(frame.markers, innerWidth, innerHeight, measured.markerScale, placed);
      // Overlaps are left as they fall; this orders them: by what they stand for, nearer over farther.
      stacked.length = 0;
      for (const m of visibleMarkers) stacked.push(m);
      stacked.sort((a, b) => stackTier(a) - stackTier(b) || b.distance - a.distance);
      stack.clear();
      for (let i = 0; i < stacked.length; i++) stack.set(stacked[i]!.id, i + 1);
      for (const m of visibleMarkers) {
        seen.add(m.id);
        let entry = pool.get(m.id);
        if (!entry) {
          const node = el("div", "sh-marker", markers);
          const glyph = el("div", "sh-marker-glyph", node);
          // The plate: a stack over a physical object on screen (name, bar, distance, as every marker reads: distance
          // last); otherwise its parts lie about the glyph as before.
          const plate = el("div", "sh-marker-plate", node), head = el("div", "sh-marker-head", plate);
          const quest = el("div", "sh-marker-quest", head);
          quest.innerHTML = markSvg(symbolFor("quest", "OBJECTIVE").mark);
          // An enemy's plate reads as a ground nameplate: an elite or boss one's star left of the name, its level leading the name.
          const star = rankMarkElement();
          head.append(star.root);
          const name = el("div", "sh-marker-name", head), level = el("span", "plate-level", name), text = el("span", "sh-marker-text", name);
          const distance = el("div", "sh-marker-distance", plate);
          entry = { marker: m, node, glyph, plate, quest, icon: "", star, name, level, text, distance, vital: null, plateBottom: null };
          sizes.observe(plate);
          pool.set(m.id, entry);
        }
        entry.marker = m;
        const symbol = !m.known ? symbolFor("place", "UNKNOWN") : m.icon ? { mark: m.icon, role: m.role ?? symbolFor("contact", m.kind).role } : symbolFor("contact", m.kind), icon = symbol.mark;
        setData(entry.node, "role", symbol.role);
        if (entry.icon !== icon) {
          entry.glyph.innerHTML = markSvg(icon, "sh-kind-mark") + markSvg(symbolFor("call", "POINTER").mark)
            + `<svg class="sh-marker-decoration" viewBox="-20 -20 40 40"><circle class="sh-selection-ring" r="17"/><path class="sh-edge-corner" d="M-7 3 0-4 7 3"/></svg>`;
          entry.icon = icon;
        }
        setData(entry.node, "kind", m.kind);
        setData(entry.node, "disposition", m.disposition ?? null);
        setData(entry.node, "tapped", m.tapped ? "" : null);
        setStyle(entry.node, "opacity", m.fade === undefined ? "" : m.fade.toFixed(2));
        // The tutorial finds the quest's marker and the Warp candidate by these to make them pulse; a candidate Warp
        // would accept now is "ready", which turns its ring green.
        setData(entry.node, "quest", m.questRelevant ? "" : null);
        setData(entry.node, "warp", !m.warpCandidate ? null : frame.warp?.ready ? "ready" : "");
        entry.node.classList.toggle("selected", m.selected);
        setHidden(entry.quest, !m.questRelevant || m.kind === "GUIDE");
        entry.node.classList.toggle("unknown", !m.known);
        entry.node.classList.toggle("edge", !m.onScreen);
        entry.node.classList.toggle("navigation", !!m.navigation);
        setStyle(entry.node, "transform", `translate(${(m.x - measured.markerLeft) / measured.markerScale}px, ${(m.y - measured.markerTop) / measured.markerScale}px)`);
        setStyle(entry.node, "z-index", String(stack.get(m.id)));
        setStyle(entry.node, "--angle", `${m.angle}rad`);
        // A physical object on screen wears a nameplate over its top, as the ground's; the plate never moves when it is
        // selected (the target's corners stand inside the gap), and a speck too small to find shows its symbol instead,
        // save the target, whose corners already show it. Off the screen the target keeps its plate, slid to the edge
        // behind a corner pointing out; an enemy fighting you is a stance-coloured arrow with its name and distance.
        const onPlate = !!PHYSICAL[m.kind] && m.onScreen && m.extent !== undefined;
        const edgePlate = !!PHYSICAL[m.kind] && !m.onScreen && !!m.targeted, plate = onPlate || edgePlate;
        setData(entry.node, "plate", plate ? "" : null);
        setData(entry.node, "edgePlate", edgePlate ? "" : null);
        setData(entry.node, "fighting", !m.onScreen && m.fighting && !edgePlate ? "" : null);
        if (onPlate) {
          const extent = m.extent!, speck = m.targeted ? 0 : Math.max(0, Math.min(1, (SPECK.gone - extent) / (SPECK.gone - SPECK.fade)));
          setHidden(entry.glyph, speck <= 0);
          setStyle(entry.glyph, "opacity", speck.toFixed(2));
          // Over its frame, but never off the top of the screen: a plate is about PLATE_HEIGHT tall.
          const bottom = Math.min(frameHalf(extent) / measured.markerScale + TARGET_FRAME.gap, m.y / measured.markerScale - PLATE_HEIGHT);
          setStyle(entry.node, "--plate-bottom", `${Math.round(bottom)}px`);
          entry.plateBottom = Math.round(bottom);
          setStyle(entry.quest, "transform", "none");
        } else if (edgePlate) {
          entry.plateBottom = null;
          setHidden(entry.glyph, false);
          setStyle(entry.glyph, "opacity", "");
          // The plate's side facing the bearing touches the corner: its centre lies back along the bearing by the
          // plate's half-size that way (the name at LABEL.charWidth, the bar's 48 at least, PLATE_HEIGHT tall).
          const half = Math.max(48, (m.known ? m.name : "Undiscovered").length * LABEL.charWidth / 2);
          const dx = Math.sin(m.angle), dy = -Math.cos(m.angle);
          const reach = Math.min(half / Math.max(1e-6, Math.abs(dx)), PLATE_HEIGHT / 2 / Math.max(1e-6, Math.abs(dy))) + EDGE_PLATE_GAP;
          setStyle(entry.node, "--plate-x", `${Math.round(-dx * reach)}px`);
          setStyle(entry.node, "--plate-y", `${Math.round(-dy * reach)}px`);
          setStyle(entry.quest, "transform", "none");
        } else {
          entry.plateBottom = null;
          setHidden(entry.glyph, false);
          setStyle(entry.glyph, "opacity", "");
          setStyle(entry.quest, "transform", "translate(9px, -9px)");
        }
        entry.name.classList.toggle("plate-text", plate);
        setText(entry.text, m.known ? m.name : "Undiscovered");
        // Only a plate wears the level and the rank star; an enemy's bearing at the edge is its name alone.
        const level = plate && m.level !== undefined ? m.level : null;
        setHidden(entry.level, level === null);
        setText(entry.level, level === null ? "" : String(level));
        setData(entry.level, "tone", m.difficulty ?? null);
        entry.star.show(plate ? m.star ?? null : null);
        setText(entry.distance, markerRange(m));
        // A plate's distance is for what range matters to: the target, enemies and ships; a rock shows it once targeted.
        // Places and bearings always show it.
        setHidden(entry.distance, !!m.arrived || plate && !m.targeted && m.kind === "RESOURCE");
        if (m.vital) {
          if (!entry.vital) {
            entry.vital = plateBar("div.sh-marker-vital", "sh-marker-fill").bar;
            entry.plate.insertBefore(entry.vital, entry.distance);
          }
          setData(entry.vital, "kind", m.vital.kind);
          setFraction(entry.vital, "--fill", m.vital.share);
        } else if (entry.vital) {
          entry.vital.remove();
          entry.vital = null;
        }
      }
      for (const [id, entry] of pool) if (!seen.has(id)) { sizes.unobserve(entry.plate); entry.node.remove(); pool.delete(id); }

      // Warp, when it is on the nose at full speed, owns Interact before the beacon and transport, matching the scene's action priority.
      const warp = !frame.travel ? frame.warp : null;
      const race = warp ? null : frame.race;
      const dock = warp || race ? null : frame.dock;
      if (dock && dockSaid.name !== dock.name) { dockSaid.name = dock.name; dockSaid.text = say(HELM_PROMPTS, "TRANSPORTER", dock.name); }
      setPrompt(interactPrompt, warp ? ["interact", warp.text, "warp"] : race ? ["interact", race.text, "race"] : dock ? ["interact", dockSaid.text, "transporter"] : null);
      setAttr(interactPrompt, "aria-disabled", String(warp ? !warp.ready : race ? false : dock ? !dock.stopped : true));
      setStyle(flash, "opacity", String(Math.min(0.8, frame.impact)));
    },
    pickMarker(x, y) {
      if (markers.hidden) return null;
      // Where markers overlap, the click belongs to the one drawn on top.
      let found: HudMarker | null = null, topmost = -Infinity;
      for (const entry of pool.values()) {
        const order = Number(entry.node.style.zIndex);
        if (order <= topmost) continue;
        for (const element of [entry.glyph, entry.quest, entry.name, entry.distance, entry.vital]) {
          if (!element || element.hidden) continue;
          const box = screenRect(element);
          if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
            found = entry.marker;
            topmost = order;
            break;
          }
        }
      }
      return found;
    },
    plateTop(id, out) {
      const entry = pool.get(id);
      if (markers.hidden || !entry || entry.plateBottom === null || !seen.has(id)) return false;
      // A target's plate grows about its foot (space.css).
      const height = (plateHeights.get(entry.plate) ?? PLATE_HEIGHT) * (entry.marker.selected ? PLATE_SELECTED_SCALE : 1);
      out.x = entry.marker.x;
      out.y = entry.marker.y - (entry.plateBottom + height) * measured.markerScale;
      return true;
    },
    show(on) {
      setHidden(root, !on);
      setHidden(markers, !on);
    },
    dispose() {
      sizes.disconnect();
      document.fonts.removeEventListener("loadingdone", invalidateTape);
      markers.remove();
      root.remove();
    },
  };
}
