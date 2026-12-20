// Receiving and listening hardware: each piece stays inside its collision slot and is measured with the room.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, transform } from "../core/mesh";
import type { Paint, Part } from "../core/mesh";
import type { PropSlot } from "../../src/shared/world";
import { flat, glow, made, meshPart, PAINTS } from "../core/paint";
import { block, yawQuat } from "../core/primitives";
import { bar } from "../space/faraday-kit";

const brass = flat("ochre", 0.8);
const dialLight: Paint = glow("dial");
const screenLight: Paint = glow("screen");
const disk = (radius: number, depth: number, x: number, y: number, z: number) =>
  manifold().Manifold.cylinder(depth, radius, radius, 32, true).translate(x, y, z);

function fitted(slot: PropSlot, groups: readonly [string, Paint, Manifold[]][]): Part[] {
  const matrix = compose(slot.at, yawQuat(slot.yaw));
  return groups.filter(([, , pieces]) => pieces.length).map(([name, paint, pieces]) =>
    meshPart(`${slot.id}-${name}`, transform(toMesh(manifold().Manifold.union(pieces)), matrix), paint, paint.family !== "emissive"));
}

/** Rounded enamel desk, drawer pedestal, ledger, instrument console and (at Highport) twin listening reels. */
export function dockDesk(slot: PropSlot): Part[] {
  const [w, , d] = slot.footprint, archive = slot.id.startsWith("highport");
  const structure = [block([-w / 2 + 0.12, 0, -d / 2 + 0.1], [-w / 2 + 0.8, 1.02, d / 2 - 0.1], 0.06),
    block([w / 2 - 0.3, 0, -d / 2 + 0.12], [w / 2 - 0.12, 1.02, d / 2 - 0.12], 0.035)];
  const enamel = [block([-w / 2, 1.02, -d / 2], [w / 2, 1.15, d / 2], 0.055),
    block([-0.75, 1.15, -0.65], [0.8, 1.65, -0.05], 0.08)];
  const dark = [block([-0.62, 1.23, -0.035], [0.66, 1.58, 0.012], 0.015)];
  const lights = [block([-0.52, 1.32, 0.02], [0.22, 1.49, 0.035], 0.004)];
  const trim: Manifold[] = [];
  for (const y of [0.3, 0.55, 0.8]) trim.push(block([-w / 2 + 0.3, y, d / 2 - 0.09], [-w / 2 + 0.62, y + 0.04, d / 2 - 0.05], 0.01));
  for (let i = 0; i < 5; i++) trim.push(block([0.31 + i * 0.06, 1.3, 0.02], [0.34 + i * 0.06, 1.35 + (i % 3) * 0.05, 0.035], 0.006));
  // Paper manifests are stacked sheets and a ruled ledger, not words or stencilled numbers.
  const paper = [block([0.95, 1.15, 0.04], [1.65, 1.21, 0.64], 0.018)];
  for (let i = 0; i < 5; i++) dark.push(block([1.03, 1.213, 0.14 + i * 0.08], [1.5 - (i % 2) * 0.1, 1.219, 0.15 + i * 0.08], 0.001));
  if (archive) {
    for (const x of [-0.38, 0.38]) {
      trim.push(disk(0.22, 0.055, x, 1.41, 0.065));
      dark.push(disk(0.14, 0.06, x, 1.41, 0.1));
      paper.push(disk(0.065, 0.07, x, 1.41, 0.14));
    }
    // Headphones resting on their stand beside the recorder.
    structure.push(block([-1.35, 1.15, -0.3], [-1.25, 1.7, -0.2], 0.02));
    const hoop = disk(0.23, 0.07, -1.3, 1.5, -0.17).subtract(disk(0.16, 0.12, -1.3, 1.5, -0.17));
    dark.push(hoop, block([-1.58, 1.3, -0.23], [-1.44, 1.53, -0.1], 0.04), block([-1.16, 1.3, -0.23], [-1.02, 1.53, -0.1], 0.04));
  }
  return fitted(slot, [["legs", made("enamel", "graphite", 0.5), structure], ["enamel", PAINTS.chalk, enamel], ["instrument", made("metal", "graphite", 0.5), dark],
    ["brass", brass, trim], ["paper", flat("chalk", 0.9), paper], ["readout", screenLight, lights]]);
}

/**
 * Receiver racks hold distinct bolted chassis, each its own instrument: a receiver with its round glowing tuning scale,
 * a twin-meter monitor, a slide-rule band scale, a patch panel with its cords looping between jacks, a small reel
 * recorder. Every rack mixes them in its own order, so no two cells side by side repeat.
 */
export function receiverRack(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, front = d / 2 - 0.14, salt = [...slot.id].reduce((s, c) => s + c.charCodeAt(0), 0);
  const frame = [block([-w / 2, 0, -d / 2], [-w / 2 + 0.14, h, front], 0.035),
    block([w / 2 - 0.14, 0, -d / 2], [w / 2, h, front], 0.035), block([-w / 2, h - 0.16, -d / 2], [w / 2, h, front], 0.04)];
  const cases: Manifold[] = [], bezels: Manifold[] = [], scales: Manifold[] = [], knobs: Manifold[] = [], grilles: Manifold[] = [], cords: Manifold[] = [], tape: Manifold[] = [];
  for (let row = 0; row < 4; row++) for (let col = 0; col < 3; col++) {
    const x = -w / 2 + 0.88 + col * ((w - 0.28) / 3), y = 0.2 + row * 0.84, kind = (row * 3 + col * 2 + salt) % 5;
    cases.push(block([x - 0.68, y, -d / 2 + 0.1], [x + 0.68, y + 0.74, front - 0.08], 0.055));
    for (const sx of [-0.6, 0.6]) for (const sy of [0.07, 0.67]) bezels.push(disk(0.022, 0.03, x + sx, y + sy, front - 0.06));
    if (kind === 0) {
      bezels.push(disk(0.22, 0.055, x - 0.23, y + 0.4, front - 0.025));
      scales.push(disk(0.17, 0.025, x - 0.23, y + 0.4, front + 0.02));
      knobs.push(disk(0.095, 0.11, x + 0.29, y + 0.24, front + 0.015));
      for (let k = 0; k < 4; k++) grilles.push(block([x + 0.12, y + 0.46 + k * 0.045, front - 0.02], [x + 0.51, y + 0.477 + k * 0.045, front - 0.005], 0.004));
    } else if (kind === 1) {
      for (const [mx, lean] of [[-0.32, 24], [0.18, -12]] as const) {
        bezels.push(block([x + mx - 0.2, y + 0.3, front - 0.09], [x + mx + 0.2, y + 0.6, front - 0.03], 0.02));
        scales.push(block([x + mx - 0.16, y + 0.33, front - 0.035], [x + mx + 0.16, y + 0.57, front - 0.025], 0.005));
        grilles.push(block([-0.008, 0, -0.0035], [0.008, 0.18, 0.0035], 0.002).rotate([0, 0, lean]).translate([x + mx, y + 0.34, front - 0.019]));
      }
      for (const kx of [-0.4, -0.15, 0.1, 0.35]) knobs.push(disk(0.05, 0.08, x + kx, y + 0.15, front - 0.03));
      knobs.push(block([x + 0.47, y + 0.12, front - 0.06], [x + 0.55, y + 0.62, front - 0.02], 0.01));
    } else if (kind === 2) {
      bezels.push(block([x - 0.6, y + 0.36, front - 0.09], [x + 0.6, y + 0.6, front - 0.03], 0.02));
      scales.push(block([x - 0.56, y + 0.39, front - 0.035], [x + 0.56, y + 0.57, front - 0.025], 0.005));
      for (let k = 0; k < 15; k++) grilles.push(block([x - 0.52 + k * 0.074, y + 0.42 + (k % 3 === 0 ? 0 : 0.05), front - 0.022], [x - 0.512 + k * 0.074, y + 0.55, front - 0.017], 0.001));
      cords.push(block([x + 0.08, y + 0.38, front - 0.02], [x + 0.1, y + 0.58, front - 0.012], 0.002));
      knobs.push(disk(0.11, 0.1, x - 0.3, y + 0.17, front - 0.02), disk(0.07, 0.08, x + 0.3, y + 0.17, front - 0.03));
    } else if (kind === 3) {
      for (let jr = 0; jr < 3; jr++) for (let jc = 0; jc < 8; jc++) knobs.push(disk(0.03, 0.04, x - 0.49 + jc * 0.14, y + 0.2 + jr * 0.17, front - 0.06));
      for (const [a, b] of [[0, 5], [2, 7], [3, 4]] as const) {
        const ya = y + 0.2 + (a % 3) * 0.17, yb = y + 0.2 + (b % 3) * 0.17, xa = x - 0.49 + a * 0.14, xb = x - 0.49 + b * 0.14;
        cords.push(bar([xa, ya, front - 0.02], [(xa + xb) / 2, Math.min(ya, yb) - 0.16, front + 0.02], 0.022), bar([(xa + xb) / 2, Math.min(ya, yb) - 0.16, front + 0.02], [xb, yb, front - 0.02], 0.022));
      }
    } else {
      for (const rx of [-0.32, 0.22]) {
        tape.push(disk(0.2, 0.03, x + rx, y + 0.43, front - 0.02).subtract(disk(0.06, 0.05, x + rx, y + 0.43, front - 0.02)));
        bezels.push(disk(0.06, 0.05, x + rx, y + 0.43, front - 0.03));
      }
      grilles.push(block([x - 0.5, y + 0.12, front - 0.05], [x + 0.4, y + 0.2, front - 0.03], 0.008));
      knobs.push(...[-0.35, -0.2, -0.05, 0.1].map(kx => block([x + kx - 0.05, y + 0.1, front - 0.06], [x + kx + 0.05, y + 0.18, front - 0.01], 0.01)));
    }
  }
  return fitted(slot, [["frame", PAINTS.graphite, frame], ["chassis", flat("slate", 0.68), cases], ["bezel", brass, bezels],
    ["scales", dialLight, scales], ["knobs", PAINTS.graphite, knobs], ["grille", PAINTS.graphite, grilles], ["cords", PAINTS.rubber, cords], ["tape", flat("wood", 0.35), tape]]);
}

/**
 * Highport's tuning console against the wall: a sage cabinet under a desk lip, a panel sloped back to the hood with three
 * round tuning scales and their knob pairs, a speaker grille along the cap, switch rows on the cabinet, headphones
 * hung on a hook at its end.
 */
export function tuningConsole(slot: PropSlot): Part[] {
  const [fw, h, d] = slot.footprint, w = fw - 0.3, back = -d / 2, face = back + 0.36, lip = d / 2 - 0.2;
  // The panel rises from the desk lip to the hood's face, leaning back 35° about its lower edge.
  const rise = (lip - face) / Math.sin(35 * Math.PI / 180);
  const slope = (m: Manifold) => m.rotate([-35, 0, 0]).translate([-0.15, 0.86, lip]);
  const body = [block([-w / 2 - 0.15, 0, back], [w / 2 - 0.15, 0.82, d / 2 - 0.06], 0.05), block([-w / 2 - 0.15, 0.86, back], [w / 2 - 0.15, h - 0.12, face], 0.04),
    block([-w / 2 - 0.15, h - 0.12, back], [w / 2 - 0.15, h, face + 0.16], 0.03)];
  const panel = [slope(block([-w / 2 + 0.04, 0, -0.06], [w / 2 - 0.04, rise, 0], 0.02))];
  const desk = [block([-w / 2 - 0.17, 0.82, face - 0.06], [w / 2 - 0.13, 0.88, d / 2], 0.02)];
  const bezels: Manifold[] = [], scales: Manifold[] = [], knobs: Manifold[] = [], dark: Manifold[] = [];
  for (const x of [-w / 3, 0, w / 3]) {
    bezels.push(slope(disk(0.19, 0.05, x, rise * 0.58, 0.01)));
    scales.push(slope(disk(0.15, 0.03, x, rise * 0.58, 0.03)));
    for (const kx of [-0.14, 0.14]) knobs.push(slope(disk(0.055, 0.09, x + kx, rise * 0.18, 0.03)));
  }
  for (let k = 0; k < 4; k++) knobs.push(block([-w / 2 + 0.2 - 0.15, h - 0.105 + k * 0.024, face + 0.155], [w / 2 - 0.2 - 0.15, h - 0.093 + k * 0.024, face + 0.17], 0.002));
  for (const x of [-w / 2 + 0.3, w / 2 - 0.6]) for (const y of [0.25, 0.55]) knobs.push(block([x - 0.12, y, d / 2 - 0.07], [x + 0.12, y + 0.04, d / 2 - 0.03], 0.01));
  // Headphones on their hook at the console's open end.
  const end = w / 2 - 0.15;
  knobs.push(block([end, 1.45, face - 0.2], [end + 0.1, 1.5, face - 0.16], 0.01));
  dark.push(manifold().Manifold.cylinder(0.05, 0.17, 0.17, 24, true).subtract(manifold().Manifold.cylinder(0.08, 0.12, 0.12, 24, true)).rotate([0, 90, 0]).translate([end + 0.1, 1.3, face - 0.18]),
    block([end + 0.05, 1.08, face - 0.39], [end + 0.15, 1.24, face - 0.31], 0.03), block([end + 0.05, 1.08, face - 0.05], [end + 0.15, 1.24, face + 0.03], 0.03));
  return fitted(slot, [["cabinet", made("enamel", "sage", 0.5), body], ["panel", made("metal", "graphite", 0.5), panel],
    ["desk", flat("wood", 0.45), desk], ["bezel", brass, bezels], ["scales", dialLight, scales], ["knobs", PAINTS.graphite, knobs], ["phones", PAINTS.rubber, dark]]);
}

/** Gantry's dispatch rack on the wall: pigeonholes of folded dockets and rolled manifests, brass slot tags, clipboards on hooks above. */
export function dispatchRack(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, back = -d / 2, cols = 5, rows = 4, cw = (w - 0.12) / cols, ch = (h - 0.7) / rows;
  const frame: Manifold[] = [block([-w / 2, 0, back], [w / 2, 0.08, d / 2], 0.02), block([-w / 2, 0, back], [w / 2, h - 0.6, back + 0.04], 0.01)];
  for (let c = 0; c <= cols; c++) frame.push(block([-w / 2 + c * cw, 0, back], [-w / 2 + 0.12 + c * cw, h - 0.6, d / 2], 0.015));
  for (let r = 0; r <= rows; r++) frame.push(block([-w / 2, 0.08 + r * ch - 0.03, back], [w / 2, 0.08 + r * ch + 0.03, d / 2], 0.01));
  const paper: Manifold[] = [], tags: Manifold[] = [], board: Manifold[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = -w / 2 + 0.06 + (c + 0.5) * cw, y = 0.11 + r * ch, fill = (r * 7 + c * 3) % 5;
    tags.push(block([x - 0.06, y + ch - 0.13, d / 2 - 0.01], [x + 0.06, y + ch - 0.08, d / 2 + 0.005], 0.004));
    if (fill === 4) continue;
    if (fill === 1) paper.push(disk(0.045, d - 0.15, x - 0.07, y + 0.07, 0), disk(0.04, d - 0.2, x + 0.05, y + 0.065, 0.02));
    else for (let k = 0; k <= fill; k++) paper.push(block([x - cw / 2 + 0.12, y + 0.01 + k * 0.035, back + 0.08], [x + cw / 2 - 0.1 - (k % 2) * 0.04, y + 0.035 + k * 0.035, d / 2 - 0.06 - (k % 3) * 0.03], 0.004));
  }
  for (let k = 0; k < 4; k++) {
    const x = -w / 2 + 0.35 + k * (w - 0.7) / 3;
    tags.push(block([x - 0.02, h - 0.2, back + 0.02], [x + 0.02, h - 0.1, back + 0.15], 0.005));
    board.push(block([x - 0.16, h - 0.58, back + 0.08], [x + 0.16, h - 0.14, back + 0.1], 0.006));
    paper.push(block([x - 0.13, h - 0.55, back + 0.1], [x + 0.13, h - 0.22, back + 0.105], 0.002));
  }
  return fitted(slot, [["frame", made("enamel", "graphite", 0.5), frame], ["dockets", flat("chalk", 0.88), paper], ["tags", brass, tags], ["boards", flat("wood", 0.4), board]]);
}

/** Pig iron waiting to leave: bars stacked crosswise on a steel-shod pallet in four layers, strapped, a docket card on its end. */
export function ingotPallet(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, deck = 0.16, iron: Manifold[] = [], pallet: Manifold[] = [], straps: Manifold[] = [];
  for (const z of [-d / 2 + 0.08, 0, d / 2 - 0.08]) pallet.push(block([-w / 2, 0, z - 0.07], [w / 2, deck - 0.03, z + 0.07], 0.015));
  for (let x = -w / 2 + 0.08; x < w / 2; x += 0.32) pallet.push(block([x - 0.06, deck - 0.03, -d / 2], [x + 0.06, deck, d / 2], 0.01));
  const layers = Math.floor((h - deck) / 0.27);
  for (let l = 0; l < layers; l++) {
    const y = deck + l * 0.27, along = l % 2 === 0;
    const count = along ? Math.floor((w - 0.1) / 0.3) : Math.floor((d - 0.1) / 0.3);
    for (let k = 0; k < count; k++) {
      const u = -((count - 1) * 0.3) / 2 + k * 0.3;
      iron.push(along ? block([u - 0.12, y, -d / 2 + 0.08], [u + 0.12, y + 0.25, d / 2 - 0.08], 0.05) : block([-w / 2 + 0.08, y, u - 0.12], [w / 2 - 0.08, y + 0.25, u + 0.12], 0.05));
    }
  }
  const top = deck + layers * 0.27;
  for (const x of [-w / 4, w / 4]) straps.push(block([x - 0.03, deck - 0.01, -d / 2 + 0.05], [x + 0.03, top + 0.015, d / 2 - 0.05], 0.004)
    .subtract(block([x - 0.1, deck, -d / 2 + 0.07], [x + 0.1, top, d / 2 - 0.07], 0.005)));
  const docket = [block([-0.18, deck + 0.3, d / 2 - 0.075], [0.18, deck + 0.55, d / 2 - 0.06], 0.004)];
  return fitted(slot, [["pallet", made("metal", "graphite", 0.4), pallet], ["pig-iron", made("metal", "slate", 0.42), iron], ["straps", made("metal", "slate", 0.75), straps], ["docket", flat("chalk", 0.9), docket]]);
}

/** Archive drawers below open spool cubbies: visible tape pancakes with cream hubs and a small handle per drawer. */
export function tapeCabinet(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, front = d / 2 - 0.04;
  const shell = [block([-w / 2, 0, -d / 2], [-w / 2 + 0.14, h, front], 0.035),
    block([w / 2 - 0.14, 0, -d / 2], [w / 2, h, front], 0.035), block([-w / 2, h - 0.14, -d / 2], [w / 2, h, front], 0.035)];
  const drawers: Manifold[] = [], handles: Manifold[] = [], tape: Manifold[] = [], hubs: Manifold[] = [];
  for (let row = 0; row < 4; row++) for (let col = 0; col < 4; col++) {
    const span = (w - 0.36) / 4, x = -w / 2 + 0.18 + (col + 0.5) * span, y = 0.14 + row * 0.68;
    shell.push(block([x - span / 2, y, -d / 2 + 0.02], [x + span / 2, y + 0.065, front - 0.02], 0.015));
    if (row < 2) {
      drawers.push(block([x - span / 2 + 0.035, y + 0.08, -d / 2 + 0.1], [x + span / 2 - 0.035, y + 0.62, front - 0.06], 0.035));
      handles.push(block([x - 0.13, y + 0.3, front - 0.025], [x + 0.13, y + 0.35, front + 0.02], 0.012));
    } else {
      tape.push(disk(0.25, 0.19, x, y + 0.34, front - 0.24).subtract(disk(0.112, 0.25, x, y + 0.34, front - 0.24)));
      hubs.push(disk(0.11, 0.21, x, y + 0.34, front - 0.23));
    }
  }
  return fitted(slot, [["frame", PAINTS.graphite, shell], ["drawers", flat("slate", 0.7), drawers], ["handles", brass, handles],
    ["tape", flat("wood", 0.35), tape], ["hubs", PAINTS.chalk, hubs]]);
}

/**
 * A side of wire mesh in its local x–y plane, `t` thick about z = 0: wire `WIRE` wide at each of `xs` across and `ys` up
 * and round the edge of x0–x1 × y0–y1, made as one plate with a hole between each pair of wires (a crossing of bars
 * unioned costs many times its vertices).
 */
const WIRE = 0.024;
function wireSide(x0: number, x1: number, y0: number, y1: number, xs: readonly number[], ys: readonly number[], t: number): Manifold {
  const { Manifold } = manifold();
  const across = [x0 - WIRE / 2, ...xs, x1 + WIRE / 2], up = [y0 - WIRE / 2, ...ys, y1 + WIRE / 2];
  const holes: Manifold[] = [];
  for (let i = 1; i < across.length; i++) for (let j = 1; j < up.length; j++) {
    const a = across[i - 1]! + WIRE / 2, b = across[i]! - WIRE / 2, c = up[j - 1]! + WIRE / 2, e = up[j]! - WIRE / 2;
    if (b - a > 1e-3 && e - c > 1e-3) holes.push(Manifold.cube([b - a, e - c, t + 0.02]).translate(a, c, -t / 2 - 0.01));
  }
  return Manifold.cube([x1 - x0 + WIRE, y1 - y0 + WIRE, t]).translate(x0 - WIRE / 2, y0 - WIRE / 2, -t / 2).subtract(Manifold.union(holes));
}

/** A locked wire parts cage, with bins inside, its mesh open enough to see the stored components. */
export function partsCage(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, frame: Manifold[] = [], mesh: Manifold[] = [], bins: Manifold[] = [];
  for (const x of [-w / 2 + 0.08, w / 2 - 0.08]) for (const z of [-d / 2 + 0.08, d / 2 - 0.08])
    frame.push(block([x - 0.07, 0, z - 0.07], [x + 0.07, h, z + 0.07], 0.02));
  for (const y of [0.18, h - 0.14]) frame.push(block([-w / 2, y, -d / 2], [w / 2, y + 0.12, d / 2], 0.02)
    .subtract(block([-w / 2 + 0.15, y - 0.01, -d / 2 + 0.15], [w / 2 - 0.15, y + 0.14, d / 2 - 0.15], 0.015)));
  // Wire every 40 cm: open enough to see the stored components, and a side of it costs a few hundred vertices.
  const steps = (from: number, to: number) => { const out: number[] = []; for (let v = from; v < to; v += 0.4) out.push(v); return out; };
  // The mesh starts a wire clear of the lower ring's top, so no face of it lies in the ring's plane.
  const bottom = 0.33, ys = steps(0.5, h - 0.15).filter(y => y > bottom + WIRE && y < h - 0.2 - WIRE);
  const front = wireSide(-w / 2 + 0.18, w / 2 - 0.18, bottom, h - 0.2, steps(-w / 2 + 0.38, w / 2).filter(x => x > -w / 2 + 0.18 + WIRE && x < w / 2 - 0.18 - WIRE), ys, WIRE);
  const side = wireSide(-d / 2 + 0.18, d / 2 - 0.18, bottom, h - 0.2, steps(-d / 2 + 0.38, d / 2).filter(z => z > -d / 2 + 0.18 + WIRE && z < d / 2 - 0.18 - WIRE), ys, WIRE);
  for (const z of [-d / 2 + 0.04, d / 2 - 0.04]) mesh.push(front.translate(0, 0, z));
  for (const x of [-w / 2 + 0.04, w / 2 - 0.04]) mesh.push(side.rotate([0, 90, 0]).translate(x, 0, 0));
  const binHeight = 0.58;
  for (const x of [-1, 0, 1]) for (let tier = 0; tier < 2; tier++) {
    const y = tier * binHeight;
    bins.push(block([x - 0.38, y, -0.75], [x + 0.38, y + binHeight, 0.75], 0.05));
  }
  return fitted(slot, [["posts", PAINTS.ochre, frame], ["wire", flat("graphite", 0.7), mesh], ["parts-bins", made("enamel", "terracotta", 0.6), bins]]);
}

export function weighBridge(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint;
  const plate = block([-w / 2, 0, -d / 2], [w / 2, h, d / 2], 0.04);
  const ribs: Manifold[] = [];
  for (let x = -w / 2 + 0.2; x < w / 2; x += 0.3) ribs.push(block([x, h - 0.01, -d / 2 + 0.1], [x + 0.035, h + 0.004, d / 2 - 0.1], 0.003));
  return fitted(slot, [["deck", made("metal", "slate", 0.64), [plate]], ["treads", brass, ribs]]);
}

/** Closed split cargo shutter, thick chevron jaws, graphite reveal and cream slatted leaves. */
export function bayShutter(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, front = -d / 2;
  const frame = [block([-w / 2, 0, front], [-w / 2 + 0.34, h, d / 2], 0.055),
    block([w / 2 - 0.34, 0, front], [w / 2, h, d / 2], 0.055), block([-w / 2, h - 0.34, front], [w / 2, h, d / 2], 0.055)];
  const leaves: Manifold[] = [], trim: Manifold[] = [];
  for (let y = 0.12; y < h - 0.4; y += 0.38) for (const side of [-1, 1])
    leaves.push(block([side < 0 ? -w / 2 + 0.38 : 0.035, y, front + 0.04], [side < 0 ? -0.035 : w / 2 - 0.38, Math.min(y + 0.34, h - 0.38), d / 2 - 0.04], 0.025));
  for (let y = 0.6; y < h - 0.4; y += 0.55) for (const side of [-1, 1])
    trim.push(block([side * (w / 2 - 0.18) - 0.1, y, front - 0.008], [side * (w / 2 - 0.18) + 0.1, y + 0.24, front + 0.025], 0.012));
  return fitted(slot, [["frame", made("metal", "graphite", 0.5), frame], ["leaves", made("enamel", "chalk", 0.72), leaves], ["hazard", PAINTS.ochre, trim]]);
}
