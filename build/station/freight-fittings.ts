// The Receiving Floor's freight-handling kit: a manual pallet jack, a freight manifest board and a strapping bench. Each
// piece stays inside its collision slot (measured with the room); the boards carry coloured tags and bars, never words.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, transform } from "../core/mesh";
import type { Paint, Part } from "../core/mesh";
import type { PropSlot } from "../../src/shared/world";
import { flat, made, meshPart, PAINTS } from "../core/paint";
import { block, yawQuat } from "../core/primitives";
import { bar } from "../space/faraday-kit";

function fitted(slot: PropSlot, groups: readonly [string, Paint, Manifold[]][]): Part[] {
  const matrix = compose(slot.at, yawQuat(slot.yaw));
  return groups.filter(([, , pieces]) => pieces.length).map(([name, paint, pieces]) =>
    meshPart(`${slot.id}-${name}`, transform(toMesh(manifold().Manifold.union(pieces)), matrix), paint));
}

/** A cylinder along local x (an axle, a wheel), `depth` long, centred at (x, y, z). */
const wheel = (radius: number, depth: number, x: number, y: number, z: number) =>
  manifold().Manifold.cylinder(depth, radius, radius, 20, true).rotate([0, 90, 0]).translate(x, y, z);
/** A cylinder along local z, centred at (x, y, z). */
const spool = (radius: number, depth: number, x: number, y: number, z: number) =>
  manifold().Manifold.cylinder(depth, radius, radius, 24, true).translate(x, y, z);
/** A fraction in [0, 1) fixed by the slot id and `salt`, for a board's tags. */
function fraction(id: string, salt: number): number {
  let hash = 0x811c9dc5 ^ salt;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  return ((hash ^ (hash >>> 12)) >>> 0) / 2 ** 32;
}

/**
 * A manual pallet jack: two steel forks on small load wheels reaching along +z, a terracotta pump housing over their
 * heels and a tilted drawbar to a rubber grip, its top at the footprint's height (−z end).
 */
export function palletJack(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, front = d / 2, heel = -d / 2 + 0.45, fork = w / 2 - 0.1;
  const forks: Manifold[] = [], wheels: Manifold[] = [];
  for (const s of [-1, 1]) {
    forks.push(block([s * fork - 0.085, 0.06, heel], [s * fork + 0.085, 0.13, front], 0.025));
    wheels.push(wheel(0.05, 0.06, s * fork, 0.05, front - 0.12), wheel(0.075, 0.07, s * (fork - 0.04), 0.075, heel + 0.05));
  }
  const housing = [block([-w / 2 + 0.08, 0.13, heel - 0.05], [w / 2 - 0.08, 0.36, heel + 0.34], 0.05)];
  const axle = [bar([0, 0.3, heel], [0, h - 0.08, -d / 2 + 0.12], 0.05), block([-0.08, 0.15, heel - 0.12], [0.08, 0.3, heel + 0.05], 0.02)];
  const grip = [block([-0.21, h - 0.1, -d / 2 + 0.06], [0.21, h, -d / 2 + 0.18], 0.03)];
  const ram = [manifold().Manifold.cylinder(0.2, 0.03, 0.03, 12).translate(0, 0.16, heel + 0.2)];
  return fitted(slot, [["frame", made("enamel", "terracotta", 0.6), housing], ["forks", PAINTS.iron, forks], ["drawbar", PAINTS.graphite, axle],
    ["grip", PAINTS.rubber, [...grip, ...wheels]], ["ram", PAINTS.steel, ram]]);
}

/**
 * A freight manifest board on two graphite posts, back to −z: a ledge of paper under rows of chalk cards, each with a
 * coloured tag and a few ruled bars (no words), and one ochre card with graphite chevrons, the Heavy Lift Bay's mark.
 */
export function manifestBoard(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, back = -d / 2, face = back + 0.1;
  const frame: Manifold[] = [], cards: Manifold[] = [], ochre: Manifold[] = [], terracotta: Manifold[] = [], ink: Manifold[] = [], paper: Manifold[] = [];
  for (const s of [-1, 1]) frame.push(block([s * (w / 2 - 0.08) - 0.06, 0, back], [s * (w / 2 - 0.08) + 0.06, h, back + 0.14], 0.02));
  frame.push(block([-w / 2, 0.82, back], [w / 2, 0.9, d / 2], 0.02), block([-w / 2 + 0.1, h - 0.1, back], [w / 2 - 0.1, h, back + 0.14], 0.02));
  const cols = Math.max(2, Math.floor((w - 0.5) / 0.5)), rows = 3, top = h - 0.2, cw = (w - 0.4) / cols, ch = (top - 1.0) / rows;
  const heavy = Math.floor(fraction(slot.id, 1) * cols) + (rows - 1) * cols;
  frame.push(block([-w / 2 + 0.1, 0.95, back + 0.04], [w / 2 - 0.1, top + 0.05, face], 0.02));
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = -w / 2 + 0.2 + (c + 0.5) * cw, y = 1.0 + r * ch, k = r * cols + c;
    if (k === heavy) {
      ochre.push(block([x - cw / 2 + 0.05, y + 0.04, face], [x + cw / 2 - 0.05, y + ch - 0.06, face + 0.025], 0.008));
      for (const dx of [-0.1, 0.1])
        ink.push(bar([x + dx - 0.07, y + ch * 0.68, face + 0.03], [x + dx + 0.04, y + ch * 0.5, face + 0.03], 0.04), bar([x + dx + 0.04, y + ch * 0.5, face + 0.03], [x + dx - 0.07, y + ch * 0.32, face + 0.03], 0.04));
      continue;
    }
    cards.push(block([x - cw / 2 + 0.05, y + 0.04, face], [x + cw / 2 - 0.05, y + ch - 0.06, face + 0.02], 0.006));
    const tag = fraction(slot.id, 7 + k) < 0.5 ? terracotta : ochre;
    tag.push(block([x - cw / 2 + 0.07, y + ch - 0.16, face + 0.02], [x + cw / 2 - 0.07, y + ch - 0.09, face + 0.032], 0.004));
    for (let line = 0; line < 2; line++)
      ink.push(block([x - cw / 2 + 0.09, y + 0.1 + line * 0.08, face + 0.02], [x + cw / 2 - 0.09 - (line + k) % 3 * 0.07, y + 0.125 + line * 0.08, face + 0.028], 0.003));
  }
  for (let k = 0; k < 4; k++) paper.push(block([-w / 2 + 0.2 + k * 0.05, 0.9 + k * 0.025, -0.05], [-w / 2 + 0.75 + k * 0.05, 0.925 + k * 0.025, d / 2 - 0.04 + (k % 2) * 0.03], 0.006));
  return fitted(slot, [["frame", made("enamel", "graphite", 0.5), frame], ["cards", flat("chalk", 0.9), cards], ["tags", PAINTS.terracotta, terracotta],
    ["heavy", PAINTS.ochre, ochre], ["ink", PAINTS.graphite, ink], ["paper", flat("chalk", 0.9), paper]]);
}

/**
 * The strapping bench: a wood work top on graphite legs over a low shelf of banding coils, a pillar at one end carrying
 * two coils of steel strap and a tensioner, and a crate half-strapped on the top.
 */
export function packingBench(slot: PropSlot): Part[] {
  const [w, h, d] = slot.footprint, top = 0.86;
  const legs: Manifold[] = [], boards: Manifold[] = [], steel: Manifold[] = [], crate: Manifold[] = [], bands: Manifold[] = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) legs.push(block([sx * (w / 2 - 0.2) - 0.05, 0, sz * (d / 2 - 0.12) - 0.05], [sx * (w / 2 - 0.2) + 0.05, top, sz * (d / 2 - 0.12) + 0.05], 0.015));
  legs.push(block([-w / 2 + 0.2, 0.18, -d / 2 + 0.07], [w / 2 - 0.2, 0.24, -d / 2 + 0.17], 0.01), block([-w / 2 + 0.2, 0.18, d / 2 - 0.17], [w / 2 - 0.2, 0.24, d / 2 - 0.07], 0.01));
  boards.push(block([-w / 2, top, -d / 2], [w / 2, top + 0.07, d / 2], 0.02), block([-w / 2 + 0.25, 0.24, -d / 2 + 0.06], [w / 2 - 0.25, 0.3, d / 2 - 0.06], 0.01));
  // The coil pillar at the east end, two strap coils side by side on its axle.
  const pillar = w / 2 - 0.18, hub = h - 0.4;
  legs.push(block([pillar - 0.05, top + 0.07, -0.05], [pillar + 0.05, h - 0.2, 0.05], 0.015), block([pillar - 0.04, hub - 0.04, -0.36], [pillar + 0.04, hub + 0.04, 0.36], 0.015));
  for (const z of [-0.22, 0.22]) steel.push(spool(0.2, 0.1, pillar, hub, z).subtract(spool(0.07, 0.2, pillar, hub, z)));
  for (const k of [-0.4, 0, 0.4]) steel.push(spool(0.13, 0.1, k * (w / 2 - 0.5) - 0.25, 0.43, 0).subtract(spool(0.05, 0.2, k * (w / 2 - 0.5) - 0.25, 0.43, 0)));
  // The crate on the top, one band pulled tight round it.
  crate.push(block([-0.9, top + 0.07, -d / 2 + 0.1], [0.45, top + 0.57, d / 2 - 0.1], 0.05));
  bands.push(block([-0.5, top + 0.07, -d / 2 + 0.085], [-0.4, top + 0.585, d / 2 - 0.085], 0.015));
  return fitted(slot, [["legs", made("enamel", "graphite", 0.5), legs], ["top", PAINTS.wood, boards], ["coils", PAINTS.steel, steel],
    ["crate", made("enamel", "terracotta", 0.6), crate], ["bands", PAINTS.iron, bands]]);
}
