// Ellis Yard's hull on the slip: a customer's courier half built in Mara's Berth, a bare ribbed frame, the keel and
// its longerons, plating laid on only aft, an ochre scaffold round it. Nothing like the little ship a new captain
// is given: no wings, no canopy, no nose, still open to the sky forward.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, transform, type Part } from "../core/mesh";
import type { Vec3 } from "../core/types";
import type { PropSlot } from "../../src/shared/world";
import { meshPart, PAINTS } from "../core/paint";
import { block, yawQuat } from "../core/primitives";
import { beam, bolts, handrail, ladder, Rig, rod } from "./rigging";
import type { RoomContext } from "./room";

/** The hull's axis above the floor, and the section at its fullest (half width, above and below the axis). */
const AXIS = 2.15, SECTION = { across: 1.5, up: 1.1, down: 1.0 } as const;
/** Where the hull stands along the slip: tail to nose, the frame's stations and how far plating has got. */
const TAIL = -4.0, NOSE = 4.1, PLATED_TO = -0.9;
const RIBS = [-3.7, -2.75, -1.8, -0.85, 0.1, 1.05, 2.0, 2.85, 3.55, 4.1];
const DECK_TOP = 0.74, PLINTH = 0.55;

/** The section's scale at `u` along the hull: a full barrel amidships, rounding off to the tail and drawing in forward. */
function fullness(u: number): number {
  if (u < -2.6) return 0.62 + 0.38 * Math.sin(((u - TAIL) / (-2.6 - TAIL)) * Math.PI / 2);
  if (u < 0.2) return 1;
  return Math.max(0.18, Math.cos(((u - 0.2) / (NOSE - 0.2)) * Math.PI / 2) ** 0.8);
}

export const hullFrame = (slot: PropSlot, _ctx: RoomContext): Part[] => {
  const { Manifold } = manifold();
  const [w, h, d] = slot.footprint, [hw, hd] = [w / 2, d / 2];
  const rig = new Rig();
  const span = (min: Vec3, max: Vec3): Manifold => Manifold.cube([max[0] - min[0], max[1] - min[1], max[2] - min[2]]).translate(min[0], min[1], min[2]);
  const tube = (u0: number, u1: number, grow: number): Manifold => {
    const [a, b] = [fullness(u0), fullness(u1)];
    return Manifold.cylinder(u1 - u0, 1, b / a, 40).scale([(SECTION.across + grow) * a, (SECTION.up + SECTION.down) / 2 * a + grow * a, 1])
      .rotate([0, 90, 0]).translate(u0, AXIS + (SECTION.up - SECTION.down) / 2 * a, 0);
  };

  // ---- the slip: a graphite plinth under a deck plate, riveted ----
  rig.add("plate", block([-hw, 0, -hd], [hw, PLINTH, hd], 0.1));
  for (const s of [-1, 1]) {
    const count = Math.floor((w - 0.6) / 0.5);
    rig.add("fittings", ...bolts(Array.from({ length: count + 1 }, (_, k) => [-hw + 0.3 + (k * (w - 0.6)) / count, PLINTH - 0.12, s * hd] as Vec3), [0, 0, s], 0.026, 0.02));
  }
  const deck = block([-hw + 0.5, PLINTH - 0.05, -hd + 0.5], [hw - 0.5, DECK_TOP, hd - 0.5], 0.05);

  // ---- the keel and its saddles ----
  const keelY = AXIS - SECTION.down * 0.95;
  rig.add("iron", beam([TAIL, keelY - 0.12, 0], [NOSE, keelY - 0.12, 0], { depth: 0.24, width: 0.34, flange: 0.04, web: 0.03 }));
  for (const u of [-3, 0, 2.6]) {
    const half = Math.max(1.1, SECTION.across * fullness(u) * 0.6 + 0.15);
    rig.add("ochre", block([u - 0.4, DECK_TOP - 0.02, -0.9], [u + 0.4, keelY - 0.24, 0.9], 0.02));
    rig.add("iron", block([u - 0.5, DECK_TOP, -half], [u + 0.5, DECK_TOP + 0.1, half], 0.015));
    rig.add("rubber", block([u - 0.3, keelY - 0.26, -0.6], [u + 0.3, keelY - 0.22, 0.6], 0.01));
  }

  // ---- the ribs, closed aft and open at the top forward, and the longerons threaded through them ----
  for (const u of RIBS) {
    const k = fullness(u), az = SECTION.across * k, ay = (SECTION.up + SECTION.down) / 2 * k, cy = AXIS + (SECTION.up - SECTION.down) / 2 * k;
    const wall = 0.1;
    let rib = Manifold.cylinder(0.07, 1, 1, 40).scale([az, ay, 1]).subtract(Manifold.cylinder(0.09, 1, 1, 40).scale([az - wall, ay - wall, 1]).translate(0, 0, -0.01))
      .rotate([0, 90, 0]).translate(u - 0.035, cy, 0);
    if (u > 1.3) rib = rib.subtract(span([u - 0.1, cy + ay * 0.2, -az - 0.1], [u + 0.1, cy + ay + 0.1, az + 0.1]));
    rig.add("iron", rib);
  }
  for (const degrees of [-80, -50, -20, 20, 50, 80, 110, 160, 200, 250]) {
    const theta = degrees * Math.PI / 180;
    const points = RIBS.flatMap(u => {
      const k = fullness(u), az = SECTION.across * k - 0.05, ay = (SECTION.up + SECTION.down) / 2 * k - 0.05, cy = AXIS + (SECTION.up - SECTION.down) / 2 * k;
      const y = cy + Math.sin(theta) * ay;
      return u > 1.3 && y > cy + ay * 0.2 ? [] : [[u, y, Math.cos(theta) * az] as Vec3];
    });
    for (let i = 0; i + 1 < points.length; i++) rig.add("rods", rod(points[i]!, points[i + 1]!, 0.028, 6));
  }

  // ---- plating laid on aft: the lower hull skinned to the waist, its seam a ring, the rest still bare ----
  const skin: Manifold[] = [];
  const plated = RIBS.filter(u => u <= PLATED_TO);
  for (let i = 0; i + 1 < plated.length; i++) {
    const [u0, u1] = [plated[i]!, plated[i + 1]!];
    const shell = tube(u0 + 0.04, u1 - 0.04, 0.06).subtract(tube(u0, u1, 0.015).translate(0, 0, 0))
      .intersect(span([u0, 0, -3], [u1, AXIS + 0.25, 3]));
    skin.push(shell);
  }
  const rest = tube(TAIL, plated[0]! - 0.04, 0.06).subtract(tube(TAIL - 0.01, plated[0]! - 0.03, 0.015)).intersect(span([TAIL - 0.1, 0, -3], [plated[0]!, AXIS + 0.25, 3]));
  const stripe = tube(-2.9, -2.6, 0.075).subtract(tube(-2.95, -2.55, 0.03)).intersect(span([-3, 0, -3], [-2.5, AXIS + 0.22, 3]));

  // ---- the scaffold: two ochre portals with a catwalk down the south side and a ladder at the nose end ----
  for (const u of [-2.3, 1.7]) {
    for (const s of [-1, 1]) rig.add("ochre", block([u - 0.07, PLINTH, s * 2.7 - 0.07], [u + 0.07, h - 0.1, s * 2.7 + 0.07], 0.02));
    rig.add("ochre", block([u - 0.07, h - 0.18, -2.77], [u + 0.07, h - 0.1, 2.77], 0.02));
    for (const s of [-1, 1]) rig.add("rods", rod([u, h - 0.14, s * 2.7], [u, h - 1.1, s * 1.9], 0.03, 6));
  }
  rig.add("ochre", block([TAIL, 1.6, 2.35], [NOSE, 1.72, 3.1], 0.02));
  rig.add("iron", block([TAIL, 1.45, 2.35], [NOSE, 1.6, 2.45], 0.015));
  handrail(rig, [[TAIL, 1.72, 3.05], [NOSE, 1.72, 3.05]], 1.0, 1.1);
  ladder(rig, [NOSE + 0.2, PLINTH, 2.75], [NOSE + 0.2, 1.72, 2.75], [0, 0, 1], 0.45);
  for (const u of [-3.1, 0.6, 3.4]) rig.add("ochre", rod([u, PLINTH, 2.75], [u, 1.6, 2.75], 0.045, 8));
  // Hull plates waiting their turn: a stack on the deck, primed red between bare sheets.
  const sheets = [0, 1, 2, 3].map(k => block([1.5 + k * 0.01, DECK_TOP + k * 0.07, -2.1], [2.6 - k * 0.01, DECK_TOP + k * 0.07 + 0.06, -1.3], 0.012));
  // The engine's nozzle, bolted to the tail's last ring: bare chrome, nothing inside it yet.
  const tail = fullness(RIBS[0]!);
  const nozzle = Manifold.cylinder(0.55, 0.5 * tail, 0.36, 32).subtract(Manifold.cylinder(0.56, 0.42 * tail, 0.28, 32).translate(0, 0, -0.005))
    .rotate([0, -90, 0]).translate(-3.85, AXIS, 0);
  const edge = Manifold.union([[-hw + 0.5, -hd + 0.5, hw - 0.5, -hd + 0.62], [-hw + 0.5, hd - 0.62, hw - 0.5, hd - 0.5],
    [-hw + 0.5, -hd + 0.5, -hw + 0.62, hd - 0.5], [hw - 0.62, -hd + 0.5, hw - 0.5, hd - 0.5]].map(([x0, z0, x1, z1]) => block([x0!, DECK_TOP, z0!], [x1!, DECK_TOP + 0.012, z1!], 0.004)));

  const at = compose(slot.at, yawQuat(slot.yaw));
  return [
    ...rig.placed(at, new Rig()).parts(slot.id),
    meshPart(`${slot.id}-deck`, transform(toMesh(deck), at), PAINTS.iron),
    meshPart(`${slot.id}-deck-edge`, transform(toMesh(edge), at), PAINTS.ochre, false),
    meshPart(`${slot.id}-skin`, transform(toMesh(Manifold.union([...skin, rest])), at), PAINTS.shell),
    meshPart(`${slot.id}-stripe`, transform(toMesh(stripe), at), PAINTS.terracotta),
    meshPart(`${slot.id}-nozzle`, transform(toMesh(nozzle), at), PAINTS.chrome),
    meshPart(`${slot.id}-sheets`, transform(toMesh(Manifold.union(sheets.filter((_, k) => k % 2 === 0))), at), PAINTS.shell),
    meshPart(`${slot.id}-primed`, transform(toMesh(Manifold.union(sheets.filter((_, k) => k % 2 === 1))), at), PAINTS.terracotta),
  ];
};
