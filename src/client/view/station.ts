// The resident station on the engine: every room's meshes placed once, the ones on an anchor (door leaves,
// the crane, the Heart) at their rest as static instances, made dynamic for good if their owner ever moves them; the
// sliding doors; worked props' moving parts; the screens drawn on canvases into the effect sheets and shown as quads on
// their anchors.
// Arrival rooms and their connected neighbours reveal first; the remaining rooms stream by proximity.
// The composer shows it in the zone and hides it aboard a ship and at the helm.
import { fetchAsset, promote, type Priority } from "../../engine/assets";
import type { Bake } from "../../engine/bake-format";
import { loadBakeParts, loadBakedAsset } from "../../engine/bake-loader";
import { mat4, quat, type Mat4, type Vec3 } from "../../engine/math";
import type { Sprite } from "../../engine/forward";
import type { SceneRenderer } from "../../engine/scene";
import type { Instance, MeshHandle, PackHandle } from "../../engine/world";
import type { PackAnchor } from "../../engine/pack-format";

import type { CameraSpace } from "../../shared/camera";
import { CONTENT } from "../../shared/content";
import { ZONE_BAKES, ZONE_ROOMS } from "../../shared/look";
import { paintTint } from "../space/ships";
import { dressingOf, exteriorPlacement, WINDOW_DRESSING } from "../../shared/window-dressing";
import { MOTION_PACK, MOVING_PARTS, motionRoot } from "../../shared/station-motion";
import { openGround, terrainPackId, WORLD_ID, ZONE_LAYOUTS, zoneGeometry, zoneOfLayout, type DoorId, type RoomId, type RoomLayout } from "../../shared/world";
import { provideTerrain, readTerrain, terrainOf } from "../../shared/terrain";
import { WORK_SECONDS } from "../../shared/rules";
import { SOL_TRAFFIC, trafficBoard } from "../../shared/traffic";
import { zoneStation } from "../../shared/station-sun";
import { markImage, type MarkName } from "../hud/marks";
import { placeMark } from "../hud/symbols";
import { arrivalRooms, roomLoadOrder } from "../../shared/room-residency";
import { stationLightField } from "./light-field";
import { zoneSky } from "./sky";
import type { LoadedPack, ViewCamera, ViewContext } from "./context";
import { drawPicturePage, pictureFit, picturePage, screenPicture, sweepTexture } from "./screens";
import { shouldRepaint, workingSurge, WORK_VISIBLE_SECONDS, type ScreenClock } from "./screen-life";

export const roomPackId = (room: RoomId) => `room-${room.toLowerCase().replaceAll("_", "-")}`;

/**
 * How bright the canvases draw (× the texel, in display terms: engine forward.ts `unlitModule`, so a sign aboard reads
 * as one in the station): sprites are not lit, so a sign stands in for the room's fill it took as paint, at the value
 * that shows its board as the slate describes, its cream icon bright on it. A coded screen glows `screen` and a painted
 * one `picture`, both keeping their dark glass about as dark as the modelled glass it covers and their phosphor bright,
 * with a slow scanline (0.75 + 0.3 × scan); a scope's sweep adds `sweep` × its texture over its picture.
 */
const GRAPHIC_LIGHT = { screen: 4, picture: 4, scanBase: 0.75, scanPeak: 0.3, scanRate: 0.035, sweep: 1.2 } as const;
/** Metres the quad stands proud of its anchor (4 mm plus room for the depth test). */
const GRAPHIC_PROUD = 0.008;
/** The scanline's three nested bands, as heights either side of its middle (a share of the screen). */
const SCAN_REACHES = [0.02, 0.035, 0.05] as const;
/** Every graphic shown (one function for every frame, not a new one); and none whose quest work is done. */
const SHOWN = () => true;
const NOT_DONE = () => false;
/** The effect sheets' layer size (renderer.fx): canvases are cut into strips this wide and packed into pages. */
const PAGE = 512;

// ---- screens -------------------------------------------------------------------------------------------------------

/** A station screen's anchor (build/core/types.ts AnchorExtras): a coded screen (`screen`) or a painted picture. */
export interface GraphicData {
  anchor: "screen"; screen?: StationScreen; picture?: string; panel?: number; width: number; height: number;
}
/** A station screen code draws: the hull registry, a room's systems, the arrivals and departures board or the station directory. */
type StationScreen = "REGISTRY" | "STATUS" | "TRAFFIC" | "DIRECTORY";

/** The board's rows: every ship berthed here, then the three arriving soonest and the three that left last. */
const BOARD_EACH_WAY = 3, BOARD_ROWS = 7;

/**
 * The arrivals and departures board of the station the room is in (the hub's for a cabin's screens), in symbols, from
 * the scheduled traffic itself (shared/traffic.ts `trafficBoard`) at the server's clock: a row a ship, the place at the
 * lane's other end on the left, this station on the right, the track between them, and the ship on it where it is,
 * facing the way it flies; a berthed one sits at the station's end in amber.
 */
function drawTraffic(ctx: CanvasRenderingContext2D, room: RoomId | null, w: number, h: number, serverMs: number) {
  const here = zoneStation(room ? zoneOfLayout(room) : WORLD_ID).id;
  const board = trafficBoard(SOL_TRAFFIC, here, serverMs);
  const rows = [...board.filter(row => row.state === "HERE"), ...board.filter(row => row.state === "IN").slice(0, BOARD_EACH_WAY),
    ...board.filter(row => row.state === "OUT").slice(0, BOARD_EACH_WAY)].slice(0, BOARD_ROWS);
  const step = (h * 0.9) / BOARD_ROWS, size = step * 0.7, left = w * 0.06, right = w * 0.94 - size;
  const track = [left + size * 1.3, right - size * 0.3] as const;
  // A mark `size` square at (x, y), turned `turn` radians about its middle (the ship's nose points up: a quarter turn
  // flies it toward this station, three toward the other end).
  const mark = (name: MarkName, x: number, y: number, turn = 0) => {
    const image = markImage(name);
    if (!image) return;
    ctx.save();
    ctx.translate(x + size / 2, y + size / 2);
    ctx.rotate(turn);
    ctx.drawImage(image, -size / 2, -size / 2, size, size);
    ctx.restore();
  };
  rows.forEach((row, i) => {
    const y = h * 0.05 + i * step, mid = y + size / 2;
    mark(placeMark(row.other), left, y);
    mark(placeMark(here), right, y);
    ctx.fillStyle = "#315362";
    ctx.fillRect(track[0], mid - h * 0.004, track[1] - track[0], Math.max(2, h * 0.008));
    // Where the ship stands along the track: 0 at the other end, 1 at this station.
    const along = row.state === "HERE" ? 1 : row.state === "IN" ? row.progress : 1 - row.progress;
    const x = track[0] + along * (track[1] - track[0] - size);
    if (row.state === "HERE") {
      ctx.fillStyle = "#e8b375";
      ctx.fillRect(x - size * 0.1, y, size * 1.2, size);
      ctx.fillStyle = "#14262e";
      ctx.fillRect(x - size * 0.04, y + size * 0.06, size * 1.08, size * 0.88);
    } else {
      ctx.fillStyle = "#68c9d1";
      ctx.fillRect(row.state === "IN" ? track[0] : x + size / 2, mid - h * 0.004, row.state === "IN" ? x + size / 2 - track[0] : track[1] - x - size / 2, Math.max(2, h * 0.008));
    }
    mark("ship", x, y, row.state === "OUT" ? -Math.PI / 2 : Math.PI / 2);
  });
}

/**
 * The station directory as a plan: every room and link of the zone fitted to the screen, laid as the zone map lays them
 * (station-local x across, z down), the links under the rooms; the room it stands in amber, its middle blinking.
 */
function drawDirectory(ctx: CanvasRenderingContext2D, room: RoomId | null, w: number, h: number, clock: ScreenClock, drift: number) {
  const layouts = ZONE_LAYOUTS[room ? zoneOfLayout(room) : WORLD_ID] ?? [];
  if (!layouts.length) return;
  const minX = Math.min(...layouts.map(({ floor }) => floor.minX)), maxX = Math.max(...layouts.map(({ floor }) => floor.maxX));
  const minZ = Math.min(...layouts.map(({ floor }) => floor.minZ)), maxZ = Math.max(...layouts.map(({ floor }) => floor.maxZ));
  const box = { x: w * 0.07, y: h * 0.07, w: w * 0.86, h: h * 0.86 };
  const scale = Math.min(box.w / Math.max(1, maxX - minX), box.h / Math.max(1, maxZ - minZ));
  const ox = box.x + (box.w - (maxX - minX) * scale) / 2, oz = box.y + (box.h - (maxZ - minZ) * scale) / 2;
  const line = Math.max(2, w * 0.004);
  const plate = (floor: RoomLayout["floor"]) =>
    [ox + (floor.minX - minX) * scale, oz + (floor.minZ - minZ) * scale, (floor.maxX - floor.minX) * scale, (floor.maxZ - floor.minZ) * scale] as const;
  for (const layout of layouts) {
    if (layout.kind !== "link") continue;
    ctx.fillStyle = "#244859";
    ctx.fillRect(...plate(layout.floor));
  }
  ctx.lineWidth = line;
  for (const layout of layouts) {
    if (layout.kind !== "room") continue;
    const [x, y, rw, rh] = plate(layout.floor), here = layout.id === room;
    ctx.fillStyle = here ? shade("#5a4126", drift) : "#1d3a47";
    ctx.fillRect(x, y, rw, rh);
    ctx.strokeStyle = here ? shade("#e8b375", drift) : shade("#68c9d1", drift);
    ctx.strokeRect(x + line / 2, y + line / 2, rw - line, rh - line);
    if (here && Math.floor(clock.seconds * 2) % 2 === 0) {
      ctx.fillStyle = shade("#ecf2ed", drift);
      ctx.beginPath();
      ctx.arc(x + rw / 2, y + rh / 2, Math.max(w * 0.012, Math.min(rw, rh) * 0.14), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** Hull outlines in a box from −1 to 1 each way, nose toward +x: a runabout, a dart, a hauler, and the wing a captain is given. */
const HULLS: readonly (readonly (readonly [number, number])[])[] = [
  [[1, 0], [0.45, -0.32], [-0.55, -0.4], [-1, -0.22], [-1, 0.22], [-0.55, 0.4], [0.45, 0.32]],
  [[1, 0], [-0.6, -0.75], [-1, -0.75], [-0.75, 0], [-1, 0.75], [-0.6, 0.75]],
  [[1, -0.15], [1, 0.15], [0.65, 0.42], [-1, 0.42], [-1, -0.42], [0.65, -0.42]],
  [[1, 0], [0.25, -0.2], [-0.15, -0.9], [-0.55, -0.9], [-0.45, -0.25], [-1, -0.2], [-1, 0.2], [-0.45, 0.25], [-0.55, 0.9], [-0.15, 0.9], [0.25, 0.2]],
];
const OWN_HULL = HULLS[3]!;
/** The registry's rows: the hulls already on its books, then the captain's own at the foot. */
const LEDGER_ROWS = 6;

/** Traces `hull` `size` from its middle to its nose at (x, y): nose right, or nose up. */
function hullPath(ctx: CanvasRenderingContext2D, hull: readonly (readonly [number, number])[], x: number, y: number, size: number, up = false) {
  ctx.beginPath();
  hull.forEach(([u, v], i) => {
    const px = up ? x + v * size : x + u * size, py = up ? y - u * size : y + v * size;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  });
  ctx.closePath();
}

/**
 * The hands a registry is signed in: round cursive, angular, a scrawl trailing off after a big capital, initials, and
 * tall and narrow.
 */
type Hand = "ROUND" | "ANGULAR" | "SCRAWL" | "INITIALS" | "NARROW";
const HANDS: readonly Hand[] = ["NARROW", "INITIALS", "SCRAWL", "ANGULAR", "ROUND"];

/**
 * A signature in `hand`, up to `length` long from (x, y) and `height` tall, drawn up to `share` of the way. `seed` picks
 * its habits within the hand: how many letters, how loopy (a prolate cycloid loops as cursive does; less, and it is a
 * wave), how far it leans and climbs, how tall its small letters and how many tall ones, one word or an initial and a
 * surname, a looped or an oval capital, and an ending swept back under the name, ruled under it or flicked up, perhaps
 * with a dot over it.
 */
function signature(ctx: CanvasRenderingContext2D, x: number, y: number, length: number, height: number, hand: Hand, seed: number, share: number) {
  if (share <= 0) return;
  // The hand's habits, each a fixed hash of the seed (no dice).
  const pick = (n: number) => {
    const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  const initials = hand === "INITIALS", narrow = hand === "NARROW";
  const letters = initials ? 2 + Math.floor(pick(1) * 2) : narrow ? 4 + Math.floor(pick(1) * 3) : 5 + Math.floor(pick(1) * 5);
  const loopiness = hand === "ANGULAR" ? 0.03 + pick(2) * 0.05 : narrow ? 0.18 + pick(2) * 0.08 : 0.1 + pick(2) * 0.24;
  const slant = narrow ? 0.35 + pick(3) * 0.2 : (pick(3) - 0.35) * 0.8, rise = (pick(4) - 0.3) * 0.4;
  const small = narrow ? 0.6 + pick(5) * 0.2 : 0.22 + pick(5) * 0.25, tallShare = 0.12 + pick(6) * 0.4;
  // The pen lifts after `breakAfter` letters (an initial before the surname), or after every one for initials.
  const breakAfter = initials ? 1 : hand === "ROUND" || pick(7) < 0.4 ? 1 + Math.floor(pick(8) * 2) : 0, gap = initials ? 1.4 : 1.1;
  const gaps = initials ? letters - 1 : breakAfter ? 1 : 0, units = letters + gaps * gap;
  const oval = !initials && hand !== "SCRAWL" && pick(10) < 0.35, ending = initials ? 1 : Math.floor(pick(9) * 3), dot = !initials && pick(11) > 0.55;
  // How much of the line it fills: initials are short, a narrow hand compact, the rest run the length.
  const width = length * (initials ? 0.5 : narrow ? 0.65 : 1), unit = width / units, baseline = y + height * 0.3;
  const tallOf = (k: number) => {
    if (k === 0) return oval ? small : 1;
    if (initials) return 0.85;
    const size = pick(20 + k) < tallShare ? 0.7 + pick(40 + k) * 0.25 : small;
    // A scrawl's letters dwindle to a line.
    return hand === "SCRAWL" ? size * Math.max(0.12, Math.exp(-k * 0.6)) : size;
  };
  const body = 0.8, perLetter = 36, end = Math.round(letters * perLetter * Math.min(1, share / body));
  const lean = (px: number, py: number) => px + (baseline - py) * slant;
  ctx.beginPath();
  // An oval capital is drawn first, round the first letter, leaning with the hand.
  if (oval) {
    const [rx, ry] = [unit * 0.75, height * 0.5], [ox, oy] = [x + rx, baseline - ry];
    const round = Math.min(1, share / (body * 0.2));
    for (let i = 0; i <= 40 * round; i++) {
      const a = -Math.PI * 0.2 - (i / 40) * Math.PI * 2.15, px = ox + Math.cos(a) * rx, py = oy + Math.sin(a) * ry;
      if (i === 0) ctx.moveTo(lean(px, py), py); else ctx.lineTo(lean(px, py), py);
    }
  }
  let px = x, py = baseline;
  for (let i = 0; i <= end; i++) {
    const letter = i / perLetter, k = Math.floor(letter), phase = letter - k;
    const before = initials ? Math.min(k, letters - 1) : breakAfter && k >= breakAfter ? 1 : 0, s = letter + before * gap;
    const tall = height * (tallOf(k) + (tallOf(k + 1) - tallOf(k)) * phase * phase * (3 - 2 * phase));
    // A letter rises from the baseline, which climbs as the name goes on: round, or to a point in an angular hand.
    const wave = hand === "ANGULAR" ? Math.abs(1 - 2 * phase) : (1 + Math.cos(phase * Math.PI * 2)) / 2;
    py = baseline - wave * tall - (s / units) * height * rise;
    px = lean(x + s * unit - Math.sin(phase * Math.PI * 2) * unit * loopiness * 1.6, py);
    const lift = phase === 0 && k > 0 && k < letters && (initials || k === breakAfter);
    if (i === 0 || lift) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  // Initials each take a stop.
  if (initials) {
    for (let k = 0; k < Math.min(letters, Math.floor(end / perLetter)); k++) {
      const dx = lean(x + (k + 1 + k * gap + gap * 0.35) * unit, baseline);
      ctx.moveTo(dx + height * 0.05, baseline);
      ctx.arc(dx, baseline, height * 0.05, 0, Math.PI * 2);
    }
    ctx.moveTo(px, py);
  }
  if (share > body) {
    const f = Math.min(1, (share - body) / (1 - body));
    // Swept back under the name, ruled under it, or flicked up and away.
    const [cx, cy, tx, ty] = ending === 0 ? [px + unit * 0.6, baseline + height * 0.45, x + width * 0.08, baseline + height * 0.25]
      : ending === 1 ? [px - width * 0.3, baseline + height * 0.2, x + width * 0.02, baseline + height * 0.22]
      : [px + unit * 0.5, py + height * 0.1, px + unit * 1.1, baseline - height * 0.75];
    for (let i = 1; i <= 24; i++) {
      const u = (i / 24) * f;
      ctx.lineTo((1 - u) * (1 - u) * px + 2 * (1 - u) * u * cx + u * u * tx, (1 - u) * (1 - u) * py + 2 * (1 - u) * u * cy + u * u * ty);
    }
    if (dot && f >= 1) {
      const [dx, dy] = [lean(x + unit * (letters * 0.55 + gaps * gap), baseline - height * 0.85), baseline - height * 0.85];
      ctx.moveTo(dx + height * 0.05, dy);
      ctx.arc(dx, dy, height * 0.05, 0, Math.PI * 2);
    }
  }
  ctx.stroke();
}

/** The registry's stamp at (x, y), `r` across its ring: the ring and a tick inside it. */
function stampMark(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.moveTo(x - r * 0.45, y + r * 0.02);
  ctx.lineTo(x - r * 0.1, y + r * 0.38);
  ctx.lineTo(x + r * 0.5, y - r * 0.38);
  ctx.stroke();
}

/**
 * The ship registry: on the left the captain's hull as a blueprint, nose up on a ruled grid, measured along its length
 * and beam, a scan crossing it; on the right the ledger under the yard's seal, a row a hull, each signed and stamped.
 * The foot row is the captain's own, framed in amber: a blinking line until they sign, the signature writing itself
 * across it while they do (`clock.work`), and their stamp once it is signed (`clock.done`).
 */
function drawRegistry(ctx: CanvasRenderingContext2D, w: number, h: number, clock: ScreenClock, drift: number) {
  const line = Math.max(2, h * 0.006);
  ctx.lineCap = ctx.lineJoin = "round";
  // The blueprint's grid and corner marks.
  const [bx, by, bw, bh] = [w * 0.05, h * 0.1, w * 0.34, h * 0.8], cell = bw / 8;
  ctx.strokeStyle = shade("#1f4150", drift);
  ctx.lineWidth = Math.max(1, line * 0.4);
  ctx.beginPath();
  for (let x = bx; x <= bx + bw + 0.5; x += cell) { ctx.moveTo(x, by); ctx.lineTo(x, by + bh); }
  for (let y = by; y <= by + bh + 0.5; y += cell) { ctx.moveTo(bx, y); ctx.lineTo(bx + bw, y); }
  ctx.stroke();
  ctx.strokeStyle = shade("#68c9d1", drift);
  ctx.lineWidth = line;
  const corner = cell * 0.7;
  ctx.beginPath();
  for (const [x, y, sx, sy] of [[bx, by, 1, 1], [bx + bw, by, -1, 1], [bx, by + bh, 1, -1], [bx + bw, by + bh, -1, -1]] as const) {
    ctx.moveTo(x + sx * corner, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y + sy * corner);
  }
  ctx.stroke();
  // The hull, its keel line and its measures: length on the right, beam underneath.
  const [hx, hy, size] = [bx + bw * 0.44, by + bh * 0.46, bh * 0.34];
  ctx.fillStyle = shade("#183644", drift);
  hullPath(ctx, OWN_HULL, hx, hy, size, true);
  ctx.fill();
  ctx.lineWidth = line * 1.3;
  ctx.stroke();
  ctx.strokeStyle = shade("#3c7280", drift);
  ctx.lineWidth = line * 0.6;
  ctx.setLineDash([line * 3, line * 2.5]);
  ctx.beginPath();
  ctx.moveTo(hx, hy - size * 1.12);
  ctx.lineTo(hx, hy + size * 1.12);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = shade("#5fa9b3", drift);
  const tick = cell * 0.22, mx = bx + bw * 0.88, my = hy + size * 1.2;
  ctx.beginPath();
  ctx.moveTo(mx, hy - size); ctx.lineTo(mx, hy + size);
  ctx.moveTo(mx - tick, hy - size); ctx.lineTo(mx + tick, hy - size);
  ctx.moveTo(mx - tick, hy + size); ctx.lineTo(mx + tick, hy + size);
  ctx.moveTo(hx - size * 0.9, my); ctx.lineTo(hx + size * 0.9, my);
  ctx.moveTo(hx - size * 0.9, my - tick); ctx.lineTo(hx - size * 0.9, my + tick);
  ctx.moveTo(hx + size * 0.9, my - tick); ctx.lineTo(hx + size * 0.9, my + tick);
  ctx.stroke();
  // The scan, crossing the blueprint top to bottom.
  const scan = by + bh * ((clock.seconds * 0.12) % 1);
  ctx.fillStyle = shade("#80dfe8", drift);
  ctx.globalAlpha = 0.45;
  ctx.fillRect(bx, scan - line * 0.5, bw, line);
  ctx.globalAlpha = 1;

  // The yard's seal behind the ledger: two rings, ticks between them, a star at its heart.
  const [lx, ly, lw, lh] = [w * 0.44, h * 0.1, w * 0.5, h * 0.8];
  const [sx, sy, sr] = [lx + lw * 0.5, ly + lh * 0.5, lh * 0.44];
  ctx.strokeStyle = shade("#1e3c4a", drift);
  ctx.lineWidth = line * 1.6;
  ctx.beginPath();
  ctx.arc(sx, sy, sr, 0, Math.PI * 2);
  ctx.moveTo(sx + sr * 0.8, sy);
  ctx.arc(sx, sy, sr * 0.8, 0, Math.PI * 2);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.moveTo(sx + Math.cos(a) * sr * 0.84, sy + Math.sin(a) * sr * 0.84);
    ctx.lineTo(sx + Math.cos(a) * sr * 0.96, sy + Math.sin(a) * sr * 0.96);
  }
  for (let i = 0; i <= 10; i++) {
    const a = -Math.PI / 2 + (i / 10) * Math.PI * 2, r = i % 2 ? sr * 0.22 : sr * 0.5;
    if (i === 0) ctx.moveTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r); else ctx.lineTo(sx + Math.cos(a) * r, sy + Math.sin(a) * r);
  }
  ctx.stroke();

  // The ledger's rows: a hull, its signature on the line and its stamp.
  const rh = lh / LEDGER_ROWS, signFrom = lx + rh * 1.05, signLength = lw - rh * 2.3, stampAt = lx + lw - rh * 0.55;
  for (let i = 0; i < LEDGER_ROWS; i++) {
    const y = ly + i * rh, mid = y + rh / 2, own = i === LEDGER_ROWS - 1;
    if (!own) {
      ctx.fillStyle = "#244859";
      ctx.fillRect(lx, y + rh - line * 0.25, lw, Math.max(1, line * 0.5));
      ctx.strokeStyle = shade("#68c9d1", drift);
      ctx.lineWidth = line;
      hullPath(ctx, HULLS[i % 3]!, lx + rh * 0.45, mid, rh * 0.3);
      ctx.stroke();
      // Each row is signed in its own hand, at its own size and with its own pen.
      ctx.strokeStyle = shade("#8bd7d7", drift);
      ctx.lineWidth = line * (0.75 + ((i * 0.29) % 0.55));
      signature(ctx, signFrom + signLength * ((i * 0.41) % 0.12), mid, signLength * (0.62 + ((i * 0.37) % 0.3)), rh * (0.48 + ((i * 0.53) % 0.22)),
        HANDS[i % HANDS.length]!, 1.3 + i * 2.71, 1);
      ctx.lineWidth = line;
      ctx.strokeStyle = shade("#68c9d1", drift);
      stampMark(ctx, stampAt, mid, rh * 0.3);
      continue;
    }
    const amber = shade("#e8b375", drift);
    ctx.strokeStyle = amber;
    ctx.lineWidth = line * 0.8;
    ctx.strokeRect(lx - rh * 0.08, y + rh * 0.06, lw + rh * 0.16, rh * 0.88);
    ctx.lineWidth = line;
    hullPath(ctx, OWN_HULL, lx + rh * 0.45, mid, rh * 0.3);
    ctx.stroke();
    ctx.fillStyle = "#315362";
    ctx.fillRect(signFrom, mid + rh * 0.3, signLength, Math.max(1, line * 0.5));
    const signed = clock.done ? 1 : clock.work;
    if (signed > 0) {
      ctx.strokeStyle = amber;
      ctx.lineWidth = line * 1.1;
      signature(ctx, signFrom, mid, signLength * 0.85, rh * 0.62, "ROUND", 4.2, signed);
    } else if (Math.floor(clock.seconds * 2) % 2 === 0) {
      ctx.fillStyle = amber;
      ctx.fillRect(signFrom, mid - rh * 0.2, line * 1.2, rh * 0.48);
    }
    if (signed >= 1) {
      ctx.strokeStyle = amber;
      ctx.lineWidth = line * 1.1;
      stampMark(ctx, stampAt, mid, rh * 0.3);
    } else {
      ctx.strokeStyle = "#315362";
      ctx.lineWidth = line * 0.8;
      ctx.setLineDash([line * 1.5, line * 1.5]);
      ctx.beginPath();
      ctx.arc(stampAt, mid, rh * 0.3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

/**
 * The header over a coded screen: a row of `count` lamps, the one at `lit` (a share along the row) burning; what a
 * caption would say, a screen shows as which of its lamps is lit.
 */
function lampRow(ctx: CanvasRenderingContext2D, w: number, h: number, count: number, lit: number, drift: number) {
  const size = h * 0.05, gap = w * 0.84 / count, on = Math.min(count - 1, Math.floor(lit * count));
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = i === on ? shade("#e8b375", drift) : "#244859";
    ctx.fillRect(w * 0.055 + i * gap, h * 0.06, gap * 0.7, size);
  }
}

/**
 * Draws a station `screen` (width × height) at 1024 design pixels across, with the life its `clock` gives it: traces,
 * gauges and lamps that move, brightness drift and, while it is worked, a working surge. The registry records its work
 * as a signature instead of surging. `room` is where it hangs (null: outside the station, a ship's cabin). Exported for
 * tools/probes that measure the repaint's cost.
 */
export function drawGraphic(ctx: CanvasRenderingContext2D, data: GraphicData, room: RoomId | null, w: number, h: number, clock: ScreenClock) {
  const surge = data.screen === "REGISTRY" ? 0 : clock.surge;
  // Brightness drift: the phosphor breathes a few percent on a slow clock, and a working screen burns brighter.
  const drift = 1 + 0.045 * Math.sin(clock.seconds * 0.9) + 0.35 * surge;
  ctx.fillStyle = shade("#14262e", drift);
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = shade("#80dfe8", drift);
  ctx.fillRect(0, h * 0.12, w * 0.007, h * 0.76);
  if (data.screen === "TRAFFIC") drawTraffic(ctx, room, w, h, clock.serverMs);
  else if (data.screen === "DIRECTORY") drawDirectory(ctx, room, w, h, clock, drift);
  else if (data.screen === "REGISTRY") drawRegistry(ctx, w, h, clock, drift);
  else {
    lampRow(ctx, w, h, 8, ((clock.seconds * 0.15) + (room ?? WORLD_ID).length * 0.13) % 1, drift);
    ctx.strokeStyle = "#315362";
    ctx.lineWidth = Math.max(1, h * 0.003);
    for (let i = 0; i < 7; i++) {
      ctx.beginPath();
      ctx.moveTo(w * 0.055, h * (0.24 + i * 0.085));
      ctx.lineTo(w * 0.62, h * (0.24 + i * 0.085));
      ctx.stroke();
    }
    // The trace rolls left: each redraw shifts the phase, so the graph crawls along under a blinking sample cursor.
    ctx.strokeStyle = shade("#68c9d1", drift);
    ctx.lineWidth = Math.max(2, h * 0.009);
    ctx.beginPath();
    for (let i = 0; i <= 50; i++) {
      const x = w * (0.055 + i * 0.0113), phase = i * 0.32 + clock.seconds * 0.7;
      const y = h * (0.49 + Math.sin(phase) * 0.075 + Math.cos(phase * 2.28) * 0.035);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    if (Math.floor(clock.seconds * 2) % 2 === 0) {
      ctx.fillStyle = shade("#bdf3f5", drift);
      ctx.fillRect(w * 0.058, h * 0.455, w * 0.006, h * 0.07);
    }
    // Under the trace, a row of level bars, each wandering on its own clock, per room.
    const seed = (room ?? WORLD_ID).length;
    for (let i = 0; i < 12; i++) {
      const level = 0.25 + 0.65 * (Math.sin(clock.seconds * (0.5 + i * 0.07) + seed + i * 1.7) * 0.5 + 0.5);
      const x = w * (0.055 + i * 0.047), top = h * 0.9 - h * 0.2 * level;
      ctx.fillStyle = "#244859";
      ctx.fillRect(x, h * 0.7, w * 0.032, h * 0.2);
      ctx.fillStyle = shade("#8caeb8", drift);
      ctx.fillRect(x, top, w * 0.032, h * 0.9 - top);
    }
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = "#244859";
      ctx.fillRect(w * 0.7, h * (0.25 + i * 0.13), w * 0.22, h * 0.035);
      ctx.fillStyle = i === 2 ? "#e8b375" : "#8bd7d7";
      ctx.fillRect(w * 0.7, h * (0.25 + i * 0.13), w * (0.12 + (i % 3) * 0.04), h * 0.035);
    }
    // A dial at the foot of the gauges, its needle swinging slowly.
    const [cx, cy, r] = [w * 0.81, h * 0.82, h * 0.09], needle = Math.PI * (1.15 + 0.7 * (Math.sin(clock.seconds * 0.6 + seed) * 0.5 + 0.5));
    ctx.strokeStyle = shade("#68c9d1", drift);
    ctx.lineWidth = Math.max(2, h * 0.006);
    ctx.beginPath();
    ctx.arc(cx, cy, r, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = shade("#e8b375", drift);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(needle) * r * 0.9, cy + Math.sin(needle) * r * 0.9);
    ctx.stroke();
  }
  if (surge > 0.01) {
    // Working: a bright rule under the header, filling with the surge, so the screen answers the suit's beam.
    const full = w * 0.9 * Math.min(1, surge);
    ctx.fillStyle = shade("#bdf3f5", 1 + surge);
    ctx.fillRect(w * 0.055, h * 0.155, full, Math.max(2, h * 0.012));
  }
}

/** `hex` scaled by `gain` (its light, clamped): the phosphor's drift and a working screen's burn. */
function shade(hex: string, gain: number): string {
  const value = parseInt(hex.slice(1), 16), k = Math.max(0, Math.min(2.5, gain));
  const channel = (shift: number) => Math.min(255, Math.round(((value >> shift) & 255) * k));
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}

/**
 * One cut of a canvas on a page: its texture, uv rectangle, the share of the graphic's width it covers, and where on its
 * page it was packed (the page's index, x and y), so a repaint can copy the cut back.
 */
interface Strip { texture: string; sheet: "fx" | "screens"; uv: [number, number, number, number]; from: number; to: number; page: number; pageX: number; pageY: number }

/** A scope's sweep on a picture: the disc it turns in (its middle, and its right and up each a radius long) and its turn. */
interface Sweep { readonly center: Vec3; readonly right: Vec3; readonly up: Vec3; readonly seconds: number; readonly sprite: Sprite }

/** A screen on its anchor: its quads, precomputed, and its scanline quads and sweep, placed each frame. */
interface Graphic {
  readonly room: RoomId | null;
  readonly kind: "screen";
  /** Anchor space → world (the quad lies in its x–y plane, facing +z). */
  readonly world: Mat4;
  readonly width: number;
  readonly height: number;
  /** A screen's glow (GRAPHIC_LIGHT `screen`, or `picture` for a painting). */
  readonly glow: number;
  readonly strips: readonly Strip[];
  readonly sprites: readonly Sprite[];
  readonly face: { center: Vec3; normal: Vec3 };
  readonly sweep: Sweep | null;
  /** A coded screen's own canvas, repainted with the clock; a painted picture's is drawn once. */
  readonly canvas: HTMLCanvasElement | null;
  readonly ctx: CanvasRenderingContext2D | null;
  readonly data: GraphicData | null;
  readonly design: { width: number; height: number; scale: number } | null;
  /** Seconds of the last repaint, and when a working surge began (Infinity: quiet). */
  last: number;
  workedAt: number;
  /** When the work under way on it began (Infinity: none), and until when a work seen through still shows done. */
  workFrom: number;
  heldUntil: number;
  /** The room's interactables this screen answers. */
  targetIds: readonly string[];
}

/**
 * Seconds a work seen through to its end shows done while the captain's quest progress is on its way from the server;
 * and the share of WORK_SECONDS that counts as seen through (the channel's end reaches the client a little early).
 */
const WORK_HELD = { seconds: 3, through: 0.9 } as const;

/**
 * Screens answer the interactables in their own room: a systems screen surges, the registry writes the signature.
 * A cabin screen, or one in a room with no interactables, is quiet.
 */
function screenServes(room: RoomId | null): readonly string[] {
  if (!room) return [];
  const zone = Object.values(CONTENT.zones).find(candidate => candidate.interactables.some(object => object.area === room));
  return zone?.interactables.filter(object => object.area === room).map(object => object.id) ?? [];
}

/** Whether `graphic` faces `eye` (its quad's front is toward it). */
function facing(graphic: Graphic, eye: Readonly<Vec3>): boolean {
  const { center, normal } = graphic.face;
  return (eye[0] - center[0]) * normal[0] + (eye[1] - center[1]) * normal[1] + (eye[2] - center[2]) * normal[2] > 0;
}
/** Repaints a live screen's canvas at `clock`, and copies each cut back onto its page (uvs and quads never change). */
function paint(graphic: Graphic, clock: ScreenClock, pages: readonly HTMLCanvasElement[]): void {
  const { canvas, ctx, data, design, room } = graphic;
  if (!canvas || !ctx || !data || !design) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(design.scale, design.scale);
  drawGraphic(ctx, data, room, design.width, design.height, clock);
  ctx.restore();
  for (const strip of graphic.strips) {
    const page = pages[strip.page]?.getContext("2d");
    if (!page) continue;
    const x = Math.round(strip.from * canvas.width), w = Math.round((strip.to - strip.from) * canvas.width);
    page.clearRect(strip.pageX, strip.pageY, w, canvas.height);
    page.drawImage(canvas, x, 0, w, canvas.height, strip.pageX, strip.pageY, w, canvas.height);
  }
}

/** The sweep's texture page in the screens sheet: one for every scope drawn. */
const SWEEP_PAGE = "sweep";

/**
 * The screens of one place (the station, or the ship's cabin): each coded screen's canvas cut into strips one sheet
 * layer wide, the strips stacked into pages (`<prefix>-<n>`) uploaded into the effect sheets; each painted picture on
 * a page of its own in the screens sheet, which every screen showing it shares. Screens sweep their scanline; a
 * painted scope turns its sweep.
 */
export class Graphics {
  readonly items: Graphic[] = [];
  private pages: HTMLCanvasElement[] = [];
  /** The page being filled: where its next strip goes (x, y) and how tall its current row is. */
  private x = 0;
  private y = PAGE;
  private row = 0;
  /** The pictures' pages (`picturePage`), drawn once each, and those the screens sheet holds already. */
  private readonly pictures = new Map<string, HTMLCanvasElement>();
  private readonly sent = new Set<string>();
  /** The scanline's quads, each with arrays of its own that `draw` rewrites in place. */
  private readonly band: (Sprite & { center: Vec3; up: Vec3; color: [number, number, number, number]; uv: [number, number, number, number] })[] = [];
  private readonly dirty = new Set<number>();
  constructor(private readonly renderer: SceneRenderer, private readonly prefix: string) {
    // Every mark a traffic board can draw, asked for as a place's screens are made: a mark loads as an image, so one
    // first asked for by a board's paint would be missing from it until its next tick.
    markImage("ship");
    for (const lane of SOL_TRAFFIC.lanes.values()) for (const end of lane.ends ?? []) markImage(placeMark(end));
  }

  /**
 * Draws the anchor's canvas into the pages; `upload` sends them. `world`: anchor space → world. A painted screen
 * (`data.picture`) draws its painting `bitmap`, or nothing without one (its modelled glass shows bare).
 */
  add(data: GraphicData, world: Readonly<Mat4>, room: RoomId | null, bitmap: ImageBitmap | null = null): Graphic | null {
    const picture = data.picture ? screenPicture(data.picture) : null;
    if (data.picture && (!picture || !bitmap)) return null;
    const width = Number(data.width), height = Number(data.height);
    // At 1024 design pixels across; a screen taller than a page scales down to fit one.
    const designHeight = Math.round((1024 * height) / width);
    const scale = Math.min(1, PAGE / designHeight);
    const design = { width: 1024, height: designHeight, scale };
    // A coded screen is live: its canvas is repainted on the clock (`update`), starting settled at 0 s.
    const live = picture ? null : data;
    let strips: Strip[], canvas: HTMLCanvasElement | null = null, ctx: CanvasRenderingContext2D | null = null;
    // A picture's screen reads its window of the picture's one page in the screens sheet (drawn once, `upload`).
    const fit = picture ? pictureFit(picture, Number(data.panel ?? 0), 1024, designHeight) : null;
    if (picture && bitmap && fit) {
      const page = picturePage(data.picture!);
      if (!this.pictures.has(page)) {
        const size = this.renderer.screens.size, sheet = document.createElement("canvas");
        sheet.width = sheet.height = size;
        drawPicturePage(sheet.getContext("2d")!, picture, bitmap, size);
        this.pictures.set(page, sheet);
      }
      strips = [{ texture: page, sheet: "screens", uv: fit.window, from: 0, to: 1, page: -1, pageX: 0, pageY: 0 }];
    } else {
      canvas = document.createElement("canvas");
      canvas.width = Math.round(1024 * scale);
      canvas.height = Math.round(designHeight * scale);
      ctx = canvas.getContext("2d")!;
      ctx.save();
      ctx.scale(scale, scale);
      drawGraphic(ctx, data, room, 1024, designHeight, { seconds: 0, surge: 0, serverMs: 0, work: 0, done: false });
      ctx.restore();
      strips = this.pack(canvas);
    }
    // The sweep's disc on the screen, in metres from its middle (x right, y up).
    let sweep: { x: number; y: number; radius: number; seconds: number } | null = null;
    if (picture?.sweep && fit) {
      const [px, py] = fit.place(picture.sweep.at), metres = width / 1024;
      sweep = { x: (px - 512) * metres, y: (designHeight / 2 - py) * metres, radius: picture.sweep.radius * fit.scale * metres, seconds: picture.sweep.seconds };
    }
    const glow = picture ? GRAPHIC_LIGHT.picture * (picture.light ?? 1) : GRAPHIC_LIGHT.screen;
    return this.place({ room, kind: data.anchor, world: new Float32Array(world), width, height, strips, glow,
      canvas: live ? canvas : null, ctx: live ? ctx : null, data: live, design: live ? design : null, last: 0, workedAt: Infinity,
      workFrom: Infinity, heldUntil: -Infinity, targetIds: screenServes(room) }, sweep);
  }

  /** Cuts `canvas` into strips at most a page wide and packs them into the pages in rows, left to right. */
  private pack(canvas: HTMLCanvasElement): Strip[] {
    const strips: Strip[] = [];
    for (let x = 0; x < canvas.width; x += PAGE) {
      const w = Math.min(PAGE, canvas.width - x), h = canvas.height;
      if (this.x + w > PAGE) { this.y += this.row; this.x = 0; this.row = 0; }
      if (this.y + h > PAGE) {
        const page = document.createElement("canvas");
        page.width = page.height = PAGE;
        this.pages.push(page);
        this.x = this.y = this.row = 0;
      }
      const page = this.pages.length - 1;
      this.pages[page]!.getContext("2d")!.drawImage(canvas, x, 0, w, h, this.x, this.y, w, h);
      // Half a texel in from the cut, so the filter never reads the strip packed next to it.
      strips.push({
        texture: `${this.prefix}-${page}`, sheet: "fx",
        uv: [(this.x + 0.5) / PAGE, (this.y + 0.5) / PAGE, (this.x + w - 0.5) / PAGE, (this.y + h - 0.5) / PAGE],
        from: x / canvas.width, to: (x + w) / canvas.width, page, pageX: this.x, pageY: this.y,
      });
      this.x += w;
      this.row = Math.max(this.row, h);
    }
    return strips;
  }

  private place(base: Omit<Graphic, "sprites" | "face" | "sweep">, sweep: { x: number; y: number; radius: number; seconds: number } | null): Graphic {
    const m = base.world;
    const x: Vec3 = [m[0]!, m[1]!, m[2]!], y: Vec3 = [m[4]!, m[5]!, m[6]!], z: Vec3 = [m[8]!, m[9]!, m[10]!];
    const at = (u: number, v: number, w: number): Vec3 => [
      m[12]! + x[0] * u + y[0] * v + z[0] * w, m[13]! + x[1] * u + y[1] * v + z[1] * w, m[14]! + x[2] * u + y[2] * v + z[2] * w,
    ];
    const light = base.glow * GRAPHIC_LIGHT.scanBase;
    const sprites = base.strips.map((strip): Sprite => {
      const half = (base.width * (strip.to - strip.from)) / 2;
      return {
        center: at(-base.width / 2 + base.width * (strip.from + strip.to) / 2, 0, GRAPHIC_PROUD),
        right: [x[0] * half, x[1] * half, x[2] * half],
        up: [y[0] * base.height / 2, y[1] * base.height / 2, y[2] * base.height / 2],
        color: [light, light, light, 1], shape: strip.sheet === "screens" ? "screen" : "texture", blend: "alpha", texture: strip.texture, uv: strip.uv,
      };
    });
    const turning: Sweep | null = sweep && {
      center: at(sweep.x, sweep.y, GRAPHIC_PROUD),
      right: [x[0] * sweep.radius, x[1] * sweep.radius, x[2] * sweep.radius],
      up: [y[0] * sweep.radius, y[1] * sweep.radius, y[2] * sweep.radius],
      seconds: sweep.seconds,
      sprite: {
        center: at(sweep.x, sweep.y, GRAPHIC_PROUD), right: [0, 0, 0], up: [0, 0, 0], color: [GRAPHIC_LIGHT.sweep, GRAPHIC_LIGHT.sweep, GRAPHIC_LIGHT.sweep, 1],
        shape: "screen", blend: "add", texture: SWEEP_PAGE, uv: [0, 0, 1, 1],
      },
    };
    const graphic: Graphic = { ...base, sprites, face: { center: at(0, 0, GRAPHIC_PROUD), normal: z }, sweep: turning };
    this.items.push(graphic);
    return graphic;
  }

  /** Sends every page into the effect sheets (again after `clear` and new `add`s: the layers are reused by name). */
  upload(): void {
    this.pages.forEach((page, i) => this.renderer.fx.upload(`${this.prefix}-${i}`, page));
    // Each picture's page, and the sweep's, once: the screens sheet keeps them by name.
    const screens = this.renderer.screens;
    for (const [page, canvas] of this.pictures) if (!this.sent.has(page)) { screens.upload(page, canvas); this.sent.add(page); }
    if (!this.sent.has(SWEEP_PAGE) && this.items.some(graphic => graphic.sweep)) { screens.upload(SWEEP_PAGE, sweepTexture(screens.size)); this.sent.add(SWEEP_PAGE); }
  }

  /** Forgets every graphic and page, to draw them anew (a cabin's paints or a station's bakes having changed). */
  clear(): void {
    this.items.length = 0;
    this.pages = [];
    this.x = this.row = 0;
    this.y = PAGE;
  }

  /**
 * Redraws the live screens `shown` lets through that face `eye` and are due on the clock, at most SCREEN_REDRAW_HZ each:
 * only a screen on screen repaints, and only on the tick, so the station's screens cost a handful of canvas paints a
 * second whatever the frame rate. `worked`: the screens being worked, which burn brighter for WORK_VISIBLE_SECONDS and
 * record how far the work has gone. `done`: the screens whose quest work this captain has done.
 * Returns how many were repainted.
 */
  update(seconds: number, serverMs: number, eye: Readonly<Vec3>, shown: (graphic: Graphic) => boolean, worked: (graphic: Graphic) => boolean,
    done: (graphic: Graphic) => boolean = NOT_DONE): number {
    let painted = 0;
    const dirty = this.dirty;
    for (const graphic of this.items) {
      if (!graphic.canvas || !graphic.ctx || !graphic.data || !graphic.design) continue;
      const working = worked(graphic);
      if (working) graphic.workedAt = Math.min(graphic.workedAt, seconds);
      let since = graphic.workedAt;
      if (since !== Infinity && seconds - since > WORK_VISIBLE_SECONDS) {
        graphic.workedAt = Infinity;
        since = Infinity;
      }
      if (working) graphic.workFrom = Math.min(graphic.workFrom, seconds);
      else if (graphic.workFrom !== Infinity) {
        if (seconds - graphic.workFrom >= WORK_SECONDS * WORK_HELD.through) graphic.heldUntil = seconds + WORK_HELD.seconds;
        graphic.workFrom = Infinity;
      }
      // The cadence is the only repaint trigger, working or not: the surge rides the same 6 Hz tick, so a screen worked
      // for a whole second still costs 6 paints, never a frame's worth.
      if (!shouldRepaint(seconds, graphic.last, { visible: shown(graphic), facing: facing(graphic, eye) })) continue;
      graphic.last = seconds;
      const work = graphic.workFrom === Infinity ? 0 : Math.min(1, (seconds - graphic.workFrom) / WORK_SECONDS);
      paint(graphic, { seconds, surge: workingSurge(seconds, since), serverMs, work, done: seconds < graphic.heldUntil || done(graphic) }, this.pages);
      for (const strip of graphic.strips) dirty.add(strip.page);
      painted++;
    }
    for (const page of dirty) this.renderer.fx.upload(`${this.prefix}-${page}`, this.pages[page]!);
    dirty.clear();
    return painted;
  }

  /** Queues this frame's quads of the graphics `shown` lets through that face the eye. `seconds`: the scanline's clock. */
  draw(camera: ViewCamera, seconds: number, shown: (graphic: Graphic) => boolean): void {
    const forward = this.renderer.forward;
    // The scanline (1 − smoothstep(0.015, 0.05, |uv.y − fract(t × 0.035)|), uv.y up) as three nested bands. It sweeps
    // from a band's reach above the screen to one below, so the widest band has left before it comes round again.
    const reaches = SCAN_REACHES, widest = reaches[reaches.length - 1]!;
    const scan = (1 + 2 * widest) * (1 - ((seconds * GRAPHIC_LIGHT.scanRate) % 1)) - widest;
    let bands = 0;
    for (const graphic of this.items) {
      if (!shown(graphic)) continue;
      const { center, normal } = graphic.face;
      if ((camera.eye[0] - center[0]) * normal[0] + (camera.eye[1] - center[1]) * normal[1] + (camera.eye[2] - center[2]) * normal[2] <= 0) continue;
      for (const sprite of graphic.sprites) forward.add(sprite);
      if (graphic.sweep) {
        // Clockwise, its up (the beam) turning toward its right.
        const { right, up, seconds: turn, sprite } = graphic.sweep, angle = ((seconds / turn) % 1) * 2 * Math.PI, c = Math.cos(angle), s = Math.sin(angle);
        for (let k = 0; k < 3; k++) {
          sprite.right[k] = right[k]! * c - up[k]! * s;
          sprite.up[k] = up[k]! * c + right[k]! * s;
        }
        forward.add(sprite);
      }
      if (graphic.kind !== "screen") continue;
      const gain = (graphic.glow * GRAPHIC_LIGHT.scanPeak) / 3;
      for (const reach of reaches) {
        // `top`/`bottom`: the band's share of the screen's height from its top edge.
        const top = Math.max(0, scan - reach), bottom = Math.min(1, scan + reach);
        if (bottom <= top) continue;
        const lift = 0.5 - (top + bottom) / 2, span = bottom - top;
        for (const base of graphic.sprites) {
          const [u0, v0, u1, v1] = base.uv!;
          const up = base.up;
          const sprite = (this.band[bands++] ??= { ...base, center: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 1], uv: [0, 0, 0, 0] });
          // base.up is the screen's half height: the band rises 2 × lift of it and spans `span` of it.
          sprite.center[0] = base.center[0] + up[0] * 2 * lift;
          sprite.center[1] = base.center[1] + up[1] * 2 * lift;
          sprite.center[2] = base.center[2] + up[2] * 2 * lift;
          sprite.right = base.right;
          sprite.up[0] = up[0] * span;
          sprite.up[1] = up[1] * span;
          sprite.up[2] = up[2] * span;
          sprite.texture = base.texture;
          sprite.uv[0] = u0;
          sprite.uv[1] = v0 + (v1 - v0) * top;
          sprite.uv[2] = u1;
          sprite.uv[3] = v0 + (v1 - v0) * bottom;
          sprite.color[0] = sprite.color[1] = sprite.color[2] = gain;
          sprite.blend = "add";
          forward.add(sprite);
        }
      }
    }
  }
}

// ---- rooms, anchors, doors ----------------------------------------------------------------------------------------
/** Whether a room pack's mesh of material `family` is drawn as the room's, and so rides its anchor: sunlight shafts are not. */
export const drawnInRoom = (family: string): boolean => family !== "sunlight";

/** A mesh placed on an anchor: `local` is its matrix in the anchor's space (its instance matrix, else identity). */
interface AnchorPart { readonly name: string; readonly mesh: MeshHandle; readonly instance: Instance; readonly local: Mat4 }

/** An anchor of a room and the meshes that move with it. */
interface PlacedAnchor {
  readonly name: string;
  readonly room: RoomId;
  readonly extras: PackAnchor["extras"];
  /** The anchor's rest matrix, in world space (rooms are authored in station space). */
  readonly rest: Mat4;
  readonly parts: readonly AnchorPart[];
  /**
 * Puts every part at `world` × its local matrix. Away from its rest, its parts become dynamic for good (they cast
 * and light live, and leave the bake).
 */
  place(world: Readonly<Mat4>): void;
}

/** A door anchor's leaf moving between shut (0) and its `open` offset (1) over its `seconds`, eased like a heavy door. */
class SlidingDoor {
  /** Where the leaf is, 0 shut to 1 open, and where it is heading. */
  opening = 0;
  target = 0;
  private readonly open: Vec3;
  private readonly seconds: number;
  private readonly world = mat4.create();
  constructor(private readonly anchor: PlacedAnchor) {
    const { open, seconds } = anchor.extras as unknown as { open: Vec3; seconds: number };
    this.open = open;
    this.seconds = seconds;
  }
  step(dt: number) {
    const travel = dt / this.seconds;
    this.opening = this.target > this.opening ? Math.min(this.target, this.opening + travel) : Math.max(this.target, this.opening - travel);
    const t = this.opening * this.opening * (3 - 2 * this.opening);
    this.world.set(this.anchor.rest);
    this.world[12] = this.anchor.rest[12]! + this.open[0] * t;
    this.world[13] = this.anchor.rest[13]! + this.open[1] * t;
    this.world[14] = this.anchor.rest[14]! + this.open[2] * t;
    this.anchor.place(this.world);
  }
}

/**
 * Of a worked prop's moving part's motion: the share of it spent going out (and coming back), the rest held out; and
 * how fast, in motions a second, a part let go part way settles to its nearer rest.
 */
const WORK_MOTION = { ramp: 0.25, settle: 2.5 } as const;
/**
 * A worked prop's moving part (a `work` anchor, build/core/types.ts): while its interactable is worked it runs its motion
 * once over WORK_SECONDS, out and back to where it began; let go part way, it finishes toward its nearer rest.
 */
class WorkPart {
  /** How far through its motion, 0 to 1, both of them its rest; and whether it has finished one for this work. */
  private progress = 0;
  private done = false;
  private readonly move: Vec3;
  private readonly turn: Vec3;
  private readonly spin: Vec3;
  private readonly local = mat4.create();
  private readonly world = mat4.create();
  constructor(private readonly anchor: PlacedAnchor) {
    const { move, turn, spin } = anchor.extras as { move?: Vec3; turn?: Vec3; spin?: Vec3 };
    this.move = move ?? [0, 0, 0];
    this.turn = turn ?? [0, 0, 0];
    this.spin = spin ?? [0, 0, 0];
  }
  step(dt: number, worked: boolean) {
    if (!worked) this.done = false;
    const before = this.progress;
    if (worked && !this.done) this.progress = Math.min(1, this.progress + dt / WORK_SECONDS);
    else if (this.progress > 0) this.progress = this.progress < 0.5 ? Math.max(0, this.progress - dt * WORK_MOTION.settle) : Math.min(1, this.progress + dt * WORK_MOTION.settle);
    if (this.progress >= 1) {
      this.progress = 0;
      this.done = worked;
    }
    if (this.progress === before) return;
    const p = this.progress, out = Math.min(1, p / WORK_MOTION.ramp, (1 - p) / WORK_MOTION.ramp), held = out * out * (3 - 2 * out), spun = p * p * (3 - 2 * p);
    const rotation = quat.multiply(rotationOf(this.spin, spun), rotationOf(this.turn, held));
    mat4.compose(this.local, [this.move[0] * held, this.move[1] * held, this.move[2] * held], rotation, [1, 1, 1]);
    this.anchor.place(mat4.multiply(this.world, this.anchor.rest, this.local));
  }
}
/** The turn by rotation vector `vector` (axis × radians) scaled by `share`. */
function rotationOf(vector: Readonly<Vec3>, share: number) {
  const angle = Math.hypot(vector[0], vector[1], vector[2]);
  return angle ? quat.axisAngle([vector[0] / angle, vector[1] / angle, vector[2] / angle], angle * share) : quat.identity();
}

export interface Station {
  /** Every anchor that carries meshes, by name (`door-BERTH_BAY`, …): the masks read their `system`. */
  readonly anchors: ReadonlyMap<string, PlacedAnchor>;
  /** Walked room envelopes; the renderer's scenery triangles supply opaque camera obstruction. */
  readonly camera: CameraSpace;
  /** Draws every room, or none (the composer hides the station aboard a ship and at the helm). */
  setVisible(on: boolean): void;
  /** Lights the station from its bake (`loadStationBake`, `lightStation`); open ground without rooms (no bake) live. */
  light(bake: Bake | null): void;
  /** Makes the arrival room and its connected neighbours resident before a reveal. */
  prepare(position?: Readonly<Vec3>): Promise<void>;
  /** Starts the remaining proximity-ordered loads only after the arrival is revealed. */
  stream(): void;
  residentRooms(): readonly RoomId[];
  /** Turns the sun-tracking parts outside the windows to `sun` (room axes): the station's sun (`sunTracking`). */
  face(sun: Readonly<Vec3>): void;
  /** Poses doors and moving scenery before the camera queries their rendered surfaces. */
  pose(dt: number, serverMs: number): void;
  /**
 * Streams visible rooms, queues screens using the resolved camera, and moves the parts of the props `worked` says are
 * worked. `done`: the interactables whose quest work this captain has done, which their screens record.
 */
  frame(seconds: number, serverMs: number, worked?: (objectId: string) => boolean, done?: ReadonlySet<string>): void;
  /** Takes every instance out and gives the zone's packs back (ground.ts: a zone left for another). */
  dispose(): void;
}

/** A zone's baked light (build/bake, bake-format.ts); the game requests it with the rooms' packs (or ahead, NEXT). */
export function loadStationBake(zoneId: string, priority: Priority = "now", rooms: readonly RoomId[] = ZONE_ROOMS[zoneId]!): Promise<Bake> {
  return loadBakedAsset(zoneBake(zoneId), rooms.map(roomPackId), priority);
}
/** A zone's light as the game loads it: its rooms' bake, or none for open ground without rooms, which is lit live. */
export function loadZoneLight(zoneId: string, priority: Priority = "now", rooms?: readonly RoomId[]): Promise<Bake | null> {
  return ZONE_BAKES[zoneId] ? loadStationBake(zoneId, priority, rooms) : Promise.resolve(null);
}
const grounds = new Map<string, Promise<void>>();
/**
 * Hands open ground its height grid from the build's `terrain-<kebab id>.bin` (terrain.ts `provideTerrain`), once,
 * before its geometry is first asked: the bytes the server walks it by. Nothing for a zone of rooms.
 */
export function provideZoneGround(zoneId: string, priority: Priority = "now"): Promise<void> {
  const zone = CONTENT.zones[zoneId];
  if (!zone || !openGround(zone) || terrainOf(zoneId)) return Promise.resolve();
  const name = `${terrainPackId(zoneId)}.bin`;
  let loading = grounds.get(zoneId);
  if (loading) {
    // A prefetch under way becomes NOW once something waits on it.
    if (priority === "now") promote(name);
    return loading;
  }
  loading = fetchAsset(name, priority).then(async response => provideTerrain(zoneId, readTerrain(await response.arrayBuffer())));
  grounds.set(zoneId, loading);
  loading.catch(() => grounds.delete(zoneId));
  return loading;
}
/** A zone's bake's name in the build's manifest. */
export const zoneBake = (zoneId: string) => `${ZONE_BAKES[zoneId]!}.bake`;

/**
 * Lights a zone's rooms (`rooms`, their packs in ZONE_ROOMS order, and their placed `instances`) from its bake: the
 * static instances read it (one an anchor took off its rest moves, and lights live), and the renderer takes it with
 * the zone's light field, the rooms fencing the lights that are not baked (Renderer.placeBaked). The zone view's
 * station and the shot pages' rooms light alike.
 */
export function lightStation(renderer: SceneRenderer, zoneId: string, bake: Bake, rooms: readonly PackHandle[], instances: Iterable<Instance>): void {
  // Each room's light was baked by its station's sun (build/bake `skies`): a bake older than the station's place in
  // Sol lights its floors from another sun than its windows show.
  const shown = zoneSky(zoneId).sunDirection;
  bake.json.rooms.forEach(({ pack, sun }) => {
    if (sun && Math.hypot(sun[0] - shown[0], sun[1] - shown[1], sun[2] - shown[2]) > 1e-4)
      console.error(`${zoneBake(zoneId)}: ${pack} was baked by the sun at ${sun.map(v => v.toFixed(3))}; its station's sky shows it at ${shown.map(v => v.toFixed(3))}`);
  });
  for (const instance of instances) renderer.world.setBaked(instance, !instance.dynamic);
  renderer.placeBaked(bake, rooms, stationLightField(zoneId), ZONE_LAYOUTS[zoneId]!.map(({ floor, ceiling }) => ({
    min: [floor.minX, floor.y, floor.minZ], max: [floor.maxX, floor.y + ceiling, floor.maxZ],
  })));
}

/**
 * What stands outside a zone's windows, as its dressing places it (shared/window-dressing.ts): its exterior pack's
 * roots in the zone's coordinates, composed for the view from inside (Faraday's dressed neighbourhood of modules, a
 * depot's own structure round its rooms), not the orbital hull the helm flies past. Lit live and casting no shadow: the
 * rooms retain their baked sunlight and architecture. It takes no live shadow either (InstanceOptions.outside).
 */
export function standZoneWindows(world: SceneRenderer["world"], exterior: PackHandle, zoneId: string): Instance[] {
  const { roots } = dressingOf(zoneId).exterior;
  return roots.flatMap(({ root, at, yaw }) => {
    const meshes = exterior.roots.get(root)!;
    const placed = mat4.compose(mat4.create(), at, quat.yaw((yaw * Math.PI) / 180), [1, 1, 1]);
    return meshes.flatMap(mesh => (mesh.source.instances ?? [null]).map(copy =>
      world.addInstance(mesh, copy ? mat4.multiply(mat4.create(), placed, new Float32Array(copy)) : new Float32Array(placed), { castsShadow: false, outside: true })));
  });
}

/** A zone's moving parts outside its windows (`standWindowMotion`): posed each frame, shown with the station. */
export interface WindowMotion {
  readonly instances: readonly Instance[];
  /** Poses every part for server time `seconds`. */
  pose(seconds: number): void;
  setVisible(on: boolean): void;
}

/**
 * The exterior's moving parts (shared/window-dressing.ts `movers`: a depot's cranes, hoist, dish and ladles, which left
 * its flight model for the `space-motion` pack), standing with it and posed on the shared server clock as the helm
 * poses them (space/station-motion.ts), so a window sees the machines the helm does, at work. Lit live and casting no
 * shadow, as the rest outside; a part carrying lights (a trolley's floods, a welder's arc) stays at the helm, whose
 * lamps light open space, never the rooms.
 */
export function standWindowMotion(world: SceneRenderer["world"], motion: PackHandle, zoneId: string): WindowMotion {
  const { movers } = dressingOf(zoneId).exterior, { at, yaw } = exteriorPlacement(zoneId);
  const placed = mat4.compose(mat4.create(), at, quat.yaw((yaw * Math.PI) / 180), [1, 1, 1]);
  const parts = MOVING_PARTS.filter(part => part.structure === movers).flatMap(part => {
    const meshes = motion.roots.get(motionRoot(part.id))!;
    if (meshes.some(mesh => mesh.source.lights?.length)) return [];
    const items = meshes.flatMap(mesh => (mesh.source.instances ?? [null]).map(copy => ({
      local: copy ? new Float32Array(copy) : mat4.create(),
      instance: world.addInstance(mesh, placed, { castsShadow: false, dynamic: true, outside: true }),
    })));
    return [{ part, items, level: 1 }];
  });
  let shown = true;
  const show = ({ items, level }: (typeof parts)[number]) => { for (const { instance } of items) world.setVisible(instance, shown && level > 0); };
  const posed = mat4.create(), whole = mat4.create();
  return {
    instances: parts.flatMap(({ items }) => items.map(({ instance }) => instance)),
    pose(seconds) {
      if (!shown) return;
      for (const p of parts) {
        // Turned by `turn` about its pivot and shifted: T(pivot + shift − turn·pivot) R(turn).
        const { turn, shift, level } = p.part.pose(seconds), pivot = p.part.pivot, turned = quat.rotate(turn, pivot);
        mat4.compose(posed, [pivot[0] + shift[0] - turned[0], pivot[1] + shift[1] - turned[1], pivot[2] + shift[2] - turned[2]], turn, [1, 1, 1]);
        mat4.multiply(whole, placed, posed);
        for (const { instance, local } of p.items) {
          mat4.multiply(instance.world, whole, local);
          if (level !== p.level) instance.paint.fill(Math.max(0, level));
          world.touch(instance);
        }
        if (level === p.level) continue;
        const was = p.level;
        p.level = level;
        if ((was > 0) !== (level > 0)) show(p);
      }
    },
    setVisible(on) {
      shown = on;
      for (const p of parts) show(p);
    },
  };
}

/**
 * The parts outside the windows that track the sun (a mesh whose extras carry `sunward`: the sun's azimuth in its own
 * axes, degrees east of north, it was built square to, build/space/window-view.ts), and a way to turn them about their
 * feet (their placements' origins) to face `sun` in room axes: the station's, so the wings and fins outside agree with
 * the sky.
 */
export function sunTracking(world: SceneRenderer["world"], outside: readonly Instance[]): (sun: Readonly<Vec3>) => void {
  const parts = outside.flatMap(instance => {
    const sunward = instance.mesh.source.extras?.sunward, rest = new Float32Array(instance.world) as Mat4;
    // Placed turned by a about +y (a dressing's yaw), it faces azimuth `sunward` − a in the room.
    return typeof sunward === "number" ? [{ instance, built: (sunward * Math.PI) / 180 - Math.atan2(rest[8]!, rest[10]!), rest }] : [];
  });
  let facing = NaN;
  const turn = mat4.create(), about = mat4.create();
  return sun => {
    const azimuth = Math.atan2(sun[0], -sun[2]);
    if (!parts.length || azimuth === facing) return;
    facing = azimuth;
    for (const { instance, built, rest } of parts) {
      // A turn east by Δ is −Δ about +y, about the foot: the rest's frame turned, its origin kept.
      mat4.compose(turn, [0, 0, 0], quat.yaw(built - azimuth), [1, 1, 1]);
      about.set(rest);
      about[12] = about[13] = about[14] = 0;
      mat4.multiply(instance.world, turn, about);
      instance.world.set(rest.subarray(12, 15), 12);
      world.setDynamic(instance);
      world.touch(instance);
    }
  };
}

/** What a zone's windows draw from: its dressing's exterior, and the motion pack when its exterior's machines move; none without windows. */
export function windowPacks(zoneId: string): string[] {
  if (!WINDOW_DRESSING[zoneId]) return [];
  const { pack, movers } = dressingOf(zoneId).exterior;
  return movers ? [pack, MOTION_PACK] : [pack];
}
/** A zone's open ground as drawn (build/terrain): its terrain pack, or none. */
export const terrainPacks = (zoneId: string): string[] => { const zone = CONTENT.zones[zoneId]; return zone && openGround(zone) ? [terrainPackId(zoneId)] : []; };

/** Requested station rooms, followed by its open ground and the shared dressing outside their windows. */
export function zonePacks(zoneId: string, rooms: readonly RoomId[] = ZONE_ROOMS[zoneId]!): string[] {
  return [...rooms.map(roomPackId), ...terrainPacks(zoneId), ...windowPacks(zoneId)];
}

/**
 * Loads the arrival's visible room set and its outside; the other rooms stream after reveal. The whole zone goes
 * when the captain lands in another. Room meshes are
 * static casters, the meshes on an anchor too, at its rest (nothing moves one today). Painted sunlight (family
 * `sunlight`) is left out: the real sun and the haze draw that light. A mesh marked with a ship
 * (`extras.shipLivery`: a hull id, for a docked ship modelled into a room) wears that ship's paint, as a flying hull does.
 * A station is made hidden and shown by `setVisible`, lit (`light`) before a frame draws it: a room drawn before its
 * bake lights it has every lamp live, each taking static shadow tiles (engine/lamp-shadows.ts) the map then keeps,
 * a gigabyte of them for Faraday's arrival rooms. Open ground (its terrain pack, every chunk root at its own place) is
 * static scenery the follow camera stops at, never baked: the live sun and the sky light it.
 */
export async function createStation(ctx: ViewContext, zoneId: string, position?: Readonly<Vec3>): Promise<Station> {
  const { renderer } = ctx;
  const world = renderer.world;
  const [exteriorPack, motionPack] = windowPacks(zoneId), groundPacks = terrainPacks(zoneId);
  const heldPacks = new Set([...windowPacks(zoneId), ...groundPacks]);
  const [exterior, motion, grounds] = await Promise.all([exteriorPack ? ctx.pack(exteriorPack) : null, motionPack ? ctx.pack(motionPack) : null,
    Promise.all(groundPacks.map(id => ctx.pack(id)))]);
  const loaded = new Map<RoomId, LoadedPack>(), loading = new Map<RoomId, Promise<void>>();
  const graphics = new Graphics(renderer, "station-graphics");
  const anchors = new Map<string, PlacedAnchor>();
  const instances: Instance[] = [];
  const outside = exterior ? standZoneWindows(world, exterior.handle, zoneId) : [], face = sunTracking(world, outside);
  const machines = motion ? standWindowMotion(world, motion.handle, zoneId) : null;
  // The ground's chunks and the rock standing on it stop the follow camera; the plan's marks (slim masts and flags)
  // let it pass, as a pole would never crowd the view. All of it casts the sun's shadow: a crater's wall, a mountain,
  // a hill and a spire each lay theirs across the floor. The chunks are one surface: its paint runs on across them,
  // with no seam where two meet. A building's coarse far mesh is never stood beside it: the engine draws it in the
  // whole one's place from far off.
  const ground = grounds.flatMap(({ handle }) => [...handle.roots].flatMap(([root, meshes]) => meshes.filter(mesh => mesh.drawingLod?.far !== mesh)
    .flatMap(mesh => (mesh.source.instances ?? [null]).map(copy =>
      world.addInstance(mesh, copy ? new Float32Array(copy) : mat4.create(), { cameraCollision: root !== "marks", seamless: root.startsWith("chunk-") })))));
  for (const instance of [...outside, ...ground]) world.setVisible(instance, false);
  machines?.setVisible(false);
  let visible = false, disposed = false, streaming = false;
  let streamed: Promise<void> | null = null, bake: Bake | null = null;
  let preparedFloor: (typeof ZONE_LAYOUTS)[string][number]["floor"] | null = null;
  const doors = new Map<DoorId, SlidingDoor>();
  const weighDials: { anchor: PlacedAnchor; turn: Mat4; at: Mat4 }[] = [];
  /** Worked props' moving parts by anchor name, and each interactable's (its prop's `-work` anchor), stepped each frame. */
  const workParts = new Map<string, WorkPart>();
  const workedOn = (CONTENT.zones[zoneId]?.interactables ?? []).map(({ id, prop }) => ({ id, part: `${prop}-work` }));
  let workClock: number | null = null;

  function placeRoom(room: RoomId, loaded: LoadedPack) {
    const { pack, handle } = loaded;
    const rootName = `room:${room}`;
    const meshes = handle.roots.get(rootName)!, root = pack.json.roots.find(candidate => candidate.name === rootName)!;
    const byAnchor = new Map<string, AnchorPart[]>();
    for (const mesh of meshes) {
      if (!drawnInRoom(mesh.paint.family)) continue;
      const anchorName = mesh.source.anchor;
      const row = anchorName ? root.anchors.find(candidate => candidate.name === anchorName) : undefined;
      const base = row ? new Float32Array(row.matrix) : mat4.create();
      for (const matrix of mesh.source.instances ?? [null]) {
        const local = matrix ? new Float32Array(matrix) : mat4.create();
        const shipHull = mesh.source.extras?.shipLivery;
        const instance = world.addInstance(mesh, mat4.multiply(mat4.create(), base, local),
          { castsShadow: true, cameraCollision: true, ...(typeof shipHull === "string" ? { tint: paintTint(shipHull) } : {}) });
        instances.push(instance);
        world.setVisible(instance, false);
        if (!row) continue;
        const parts = byAnchor.get(row.name) ?? [];
        parts.push({ name: mesh.name, mesh, instance, local });
        byAnchor.set(row.name, parts);
      }
    }
    for (const [name, parts] of byAnchor) {
      const row = root.anchors.find(candidate => candidate.name === name)!;
      const rest = new Float32Array(row.matrix);
      anchors.set(name, {
        name, room, extras: row.extras, rest, parts,
        place(at) {
          const away = at.some((v, k) => v !== rest[k]);
          for (const part of parts) {
            if (away) world.setDynamic(part.instance);
            mat4.multiply(part.instance.world, at, part.local);
            world.touch(part.instance);
          }
        },
      });
      const anchor = anchors.get(name)!;
      if (anchor.extras.anchor === "door") doors.set(anchor.extras.door as DoorId, new SlidingDoor(anchor));
      if (anchor.extras.anchor === "work") workParts.set(name, new WorkPart(anchor));
      if (anchor.extras.anchor === "weighDial") {
        for (const part of parts) world.setDynamic(part.instance);
        weighDials.push({ anchor, turn: mat4.create(), at: mat4.create() });
      }
    }
    for (const row of root.anchors)
      if (row.extras.anchor === "screen")
        graphics.add(row.extras as unknown as GraphicData, new Float32Array(row.matrix), room);
  }

  async function loadRoom(room: RoomId, priority: Priority): Promise<void> {
    if (loaded.has(room)) return;
    const pending = loading.get(room);
    if (pending) {
      if (priority === "now") {
        promote(`${roomPackId(room)}.pack`);
        // A room streamed a slice a frame is finished at once when something waits on it (pack-cache.ts); the task's own hold keeps it.
        const id = roomPackId(room), settled = () => { try { ctx.release(id); } catch { /* not held: its load failed */ } };
        void ctx.pack(id, "now").then(settled, settled);
      }
      if (priority === "now" && bake) await loadBakeParts(bake, [roomPackId(room)], "now");
      return pending;
    }
    const id = roomPackId(room);
    heldPacks.add(id);
    const task = (async () => {
      const [data] = await Promise.all([ctx.pack(id, priority), bake ? loadBakeParts(bake, [id], priority) : undefined]);
      if (disposed) return;
      const first = instances.length;
      placeRoom(room, data);
      loaded.set(room, data);
      graphics.upload();
      if (bake && visible) lightStation(renderer, zoneId, bake, [...loaded.values()].map(({ handle }) => handle), instances);
      if (visible) for (let i = first; i < instances.length; i++) world.setVisible(instances[i]!, true);
    })();
    loading.set(room, task);
    return task;
  }

  function floorAt(at: Readonly<Vec3>) {
    return ZONE_LAYOUTS[zoneId]!.find(({ floor: f }) =>
      at[0] >= f.minX && at[0] <= f.maxX && at[2] >= f.minZ && at[2] <= f.maxZ)?.floor ?? null;
  }
  async function prepare(at?: Readonly<Vec3>): Promise<void> {
    if (at) preparedFloor = floorAt(at);
    await Promise.all(arrivalRooms(zoneId, at).map(room => loadRoom(room, "now")));
  }

  function stream() {
    streaming = true;
    if (streamed || !visible || disposed) return;
    streamed = (async () => {
      while (visible && !disposed) {
        const next = roomLoadOrder(zoneId, ctx.camera().eye).find(room => !loaded.has(room));
        if (!next) return;
        await loadRoom(next, "next");
      }
    })();
    void streamed.then(() => { streamed = null; }, (error: unknown) => {
      streamed = null;
      console.error(`Streaming ${zoneId} rooms failed`, error);
    });
  }
  function dispose() {
    disposed = true;
    for (const instance of [...instances, ...outside, ...ground, ...machines?.instances ?? []]) world.removeInstance(instance);
    for (const id of heldPacks) ctx.release(id);
    heldPacks.clear();
  }
  try { await prepare(position); }
  catch (error) { dispose(); throw error; }

  return {
    anchors,
    camera: zoneGeometry(zoneId).camera,
    setVisible(on) {
      if (on === visible) return;
      visible = on;
      for (const instance of [...instances, ...outside, ...ground]) world.setVisible(instance, on);
      machines?.setVisible(on);
      if (on && streaming) stream();
    },
    light(next) {
      bake = next;
      // Without rooms there is nothing baked: no probes, the field's outside look over all, the sun and the sky live.
      if (!next) return renderer.placeProbes([], 0, stationLightField(zoneId));
      lightStation(renderer, zoneId, next, [...loaded.values()].map(({ handle }) => handle), instances);
    },
    prepare,
    stream,
    residentRooms: () => [...loaded.keys()],
    face,
    pose(dt, serverMs) {
      for (const each of doors.values()) each.step(dt);
      machines?.pose(serverMs / 1000);
      if (!visible) return;
      for (const { anchor, turn, at } of weighDials) {
        // A bounded load-gauge sweep, not a clock hand; server time keeps arrivals in phase.
        const angle = Math.sin((serverMs % 8000) * Math.PI / 4000) * Math.PI / 15;
        turn[0] = turn[5] = Math.cos(angle);
        turn[1] = Math.sin(angle);
        turn[4] = -turn[1];
        mat4.multiply(at, anchor.rest, turn);
        for (const part of anchor.parts) {
          mat4.multiply(part.instance.world, at, part.local);
          world.touch(part.instance);
        }
      }
    },
    frame(seconds, serverMs, working, done) {
      if (!visible) return;
      const camera = ctx.camera(), eye = camera.eye, at = camera.target, f = preparedFloor;
      if (!f || at[0] < f.minX || at[0] > f.maxX || at[2] < f.minZ || at[2] > f.maxZ) {
        // Retain residency between authored floors; only a new floor needs another request.
        if (floorAt(at) !== f) void prepare(at).catch((error: unknown) => console.error(`Preparing visible ${zoneId} rooms failed`, error));
      }
      graphics.update(seconds, serverMs, eye, SHOWN, graphic => !!working?.(graphic.targetIds[0] ?? ""),
        graphic => !!done?.has(graphic.targetIds[0] ?? ""));
      graphics.draw(camera, seconds, SHOWN);
      const dt = workClock === null ? 0 : seconds - workClock;
      workClock = seconds;
      for (const { id, part } of workedOn) workParts.get(part)?.step(dt, !!working?.(id));
    },
    dispose,
  };
}
