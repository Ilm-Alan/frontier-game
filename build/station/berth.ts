// The Observation berth's fittings: the runabout's launch cradle, the bay doors' leaf and inner portal, the fuel
// manifold, and the berth's floor markings. The ship rests on the cradle at FLIGHT.berth, nose toward the bay doors.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { compose, concat, transform, type MeshData, type Part } from "../core/mesh";
import type { Vec2, Vec3 } from "../core/types";
import type { PropSlot } from "../../src/shared/world";
import { AMBER_LIGHT, DECO_LIGHT, glow, meshPart, PAINTS, readout } from "../core/paint";
import { block, polygon, slab, yawQuat } from "../core/primitives";
import { type WallPlan } from "./wall-plan";
import { frameRects, hatchStripes, type FloorRect } from "./industry";
import { DECK_PLATE } from "./heavy";
import { beam, bolts, cableRun, gusset, hazard, ladder, ram, Rig, rod, warningPlate } from "./rigging";

/**
 * Where the runabout sits on the cradle, in the cradle's frame (x along the ship, nose +x; y up from the floor; z
 * across): the hull's keel and flanks, and the forward stretch clear of the wings, engines and cockpit sides.
 */
const SHIP = { keel: 1.03, flank: 1.84, clampX: 3.9, clampY: 2.45, saddles: [-3.2, 2.8] } as const;
/** The cradle's deck: a riveted graphite plinth and a raised top plate, hatched round its edge. */
const DECK = { plinth: 0.55, top: 0.74, inset: 0.6, hatch: 0.45 } as const;

/**
 * The launch cradle (`berthCradle` whole, `strayedBerthCradle` half stripped by the strays working its north side; the berth's landmark). A riveted
 * graphite plinth under a deck-plate top hatched ochre and graphite round its edge. Two saddles under the keel, each an
 * iron I-beam across the deck under a rubber-padded ochre seat, and two ochre arms rising to the hull's sides on rams
 * (graphite barrels, chrome rods, clevis feet bolted to the deck), rubber pads on their slopes and hazard edging on
 * their moving ends. Two ochre clamp pylons on bolted base plates with gussets, stiffener ribs and a warning plate,
 * graphite crowns (the ship-spotter's seats), arms in to hazard-edged jaws padded in rubber on the forward flanks, and
 * a ram up from the deck to each crown; a ladder up the north pylon. Terracotta fuel lines in clamps along the south
 * edge and up the south pylon, a guard rail on the footprint's edge (ochre top rail on graphite posts), and brass deco
 * docking lights along both long sides. The strayed one (Observation, the Strays quest) shows their work on the north side:
 * the aft saddle's north pad and the north jaw's pad unbolted and dropped on the deck, bare bolt studs where they were,
 * the north pylon's access panel off and its cut cables hanging, two docking lights gone from their sockets, loose
 * bolts.
 */
const cradle = (strays: boolean) => (slot: PropSlot): Part[] => {
  const [w, h, d] = slot.footprint;
  const { Manifold } = manifold();
  const [hw, hd] = [w / 2, d / 2];
  const top = DECK.top, rig = new Rig();
  rig.add("plate", block([-hw, 0, -hd], [hw, DECK.plinth, hd], 0.12));
  // Rivets down the plinth's long faces and ends, under its top edge.
  for (const s of [-1, 1]) {
    const count = Math.floor((w - 0.6) / 0.5);
    rig.add("fittings", ...bolts(Array.from({ length: count + 1 }, (_, k) => [-hw + 0.3 + (k * (w - 0.6)) / count, DECK.plinth - 0.12, s * hd] as Vec3), [0, 0, s], 0.026, 0.02));
    const ends = Math.floor((d - 0.6) / 0.5);
    rig.add("fittings", ...bolts(Array.from({ length: ends + 1 }, (_, k) => [s * hw, DECK.plinth - 0.12, -hd + 0.3 + (k * (d - 0.6)) / ends] as Vec3), [s, 0, 0], 0.026, 0.02));
  }
  const deck = block([-hw + DECK.inset, DECK.plinth - 0.05, -hd + DECK.inset], [hw - DECK.inset, top, hd - DECK.inset], 0.06);

  // ---- the saddles ----
  const slope = { inner: [1.5, 1.08], outer: [2.45, 1.58] } as const;
  const along = [slope.outer[0] - slope.inner[0], slope.outer[1] - slope.inner[1]], length = Math.hypot(along[0]!, along[1]!);
  const [tz, ty] = [along[0]! / length, along[1]! / length], [nz, ny] = [-ty, tz];
  SHIP.saddles.forEach((x, index) => {
    rig.add("iron", beam([x, top + 0.11, -2.55], [x, top + 0.11, 2.55], { depth: 0.22, width: 0.3, flange: 0.03, web: 0.025 }));
    rig.add("ochre", block([x - 0.5, 0.94, -1.52], [x + 0.5, 0.99, 1.52], 0.015));
    rig.add("rubber", block([x - 0.42, 0.985, -1.4], [x + 0.42, SHIP.keel, 1.4], 0.012));
    for (const sz of [-1, 1]) {
      const yz = (z: number, y: number, xx: number): Vec3 => [xx, y, sz * z];
      rig.add("ochre", Manifold.hull([-0.45, 0.45].flatMap(dx => [yz(1.45, 0.96, x + dx), yz(slope.inner[0], slope.inner[1], x + dx), yz(slope.outer[0], slope.outer[1], x + dx), yz(2.45, 1.3, x + dx)])));
      const stripped = strays && index === 0 && sz < 0;
      const pad = (lift: number) => [-0.4, 0.4].flatMap(dx => [0.05, length - 0.05].map(t => yz(slope.inner[0] + tz * t + nz * lift, slope.inner[1] + ty * t + ny * lift, x + dx)));
      if (stripped) {
        // The pad gone: a bare steel wear plate and its bolt studs.
        rig.add("steel", Manifold.hull([...pad(0), ...pad(0.008)]));
        rig.add("fittings", ...[0.25, 0.5, 0.75].flatMap(f => [-0.25, 0.25].map(dx => yz(slope.inner[0] + along[0]! * f + nz * 0.008, slope.inner[1] + along[1]! * f + ny * 0.008, x + dx)))
          .map(p => rod(p, [p[0], p[1] + ny * 0.04, p[2] + sz * nz * 0.04], 0.012, 6)));
      } else rig.add("rubber", Manifold.hull([...pad(0), ...pad(0.06)]));
      hazard(rig, [x - 0.452, 1.29, sz > 0 ? 2.32 : -2.452], [x + 0.452, 1.585, sz > 0 ? 2.452 : -2.32], 2, 0.1);
      ram(rig, [x, top + 0.05, sz * 2.8], [x, 1.16, sz * 2.12], 0.07, { extended: 0.55, barrel: "graphite" });
      rig.add("iron", block([x - 0.13, top, sz > 0 ? 2.7 : -2.92], [x + 0.13, top + 0.1, sz > 0 ? 2.92 : -2.7], 0.012));
    }
  });

  // ---- the clamp pylons ----
  for (const s of [-1, 1]) {
    const x = SHIP.clampX, z = s * 2.95, north = s < 0, cy = SHIP.clampY;
    rig.add("iron", block([x - 0.6, DECK.plinth, z - 0.44], [x + 0.6, top + 0.04, z + 0.44], 0.02));
    rig.add("fittings", ...bolts([-1, 1].flatMap(sx => [-1, 1].map(sz => [x + sx * 0.5, top + 0.04, z + sz * 0.34] as Vec3)), [0, 1, 0], 0.035, 0.03));
    for (const sx of [-1, 1]) for (const dz of [-0.22, 0.22]) rig.add("iron", gusset([x + sx * 0.42, top + 0.04, z + dz], [sx, 0, 0], [0, 1, 0], 0.17, 0.55, 0.03));
    // The column, its outer face ribbed; where the strays work the north pylon's access panel is off, the recess open.
    let column = block([x - 0.42, top, z - 0.4], [x + 0.42, 3.05, z + 0.4], 0.1);
    if (north && strays) column = column.subtract(block([x - 0.24, 1.25, z - 0.45], [x + 0.24, 1.95, z - 0.22], 0.01));
    rig.add("ochre", column);
    for (const dx of [-0.3, 0.3]) rig.add("iron", block([x + dx - 0.03, top + 0.1, z + s * 0.4 - 0.01], [x + dx + 0.03, 2.7, z + s * 0.4 + 0.03], 0.006));
    warningPlate(rig, [x, 2.25, z + s * 0.43], [0, 0, s], 0.28);
    rig.add("graphite", block([x - 0.52, 2.72, z - 0.5], [x + 0.52, 3.32, z + 0.5], 0.1));
    // The arm in to the flank and its jaw, hazard-edged where it moves, padded where it grips.
    const flank = s * SHIP.flank;
    rig.add("plate", block([x - 0.34, cy - 0.22, Math.min(z, flank + s * 0.3)], [x + 0.34, cy + 0.22, Math.max(z, flank + s * 0.3)], 0.06));
    hazard(rig, [x - 0.4, cy - 0.42, Math.min(flank + s * 0.06, flank + s * 0.34)], [x + 0.4, cy + 0.42, Math.max(flank + s * 0.06, flank + s * 0.34)], 0, 0.12);
    if (north && strays) {
      rig.add("steel", block([x - 0.34, cy - 0.36, flank + 0.05], [x + 0.34, cy + 0.36, flank + 0.065], 0.004));
      rig.add("fittings", ...[-0.2, 0.2].flatMap(dx => [-0.2, 0.2].map(dy => rod([x + dx, cy + dy, flank + 0.05], [x + dx, cy + dy, flank + 0.01], 0.014, 6))));
    } else rig.add("rubber", block([x - 0.34, cy - 0.36, flank], [x + 0.34, cy + 0.36, flank + 0.07], 0.015));
    // The ram up to the crown, on a bolted foot on the deck.
    ram(rig, [x - 0.9, top + 0.06, z + s * 0.2], [x - 0.3, 2.8, z + s * 0.15], 0.11, { extended: 0.55, barrel: "graphite", pin: [0, 0, 1] });
    rig.add("iron", block([x - 1.15, top - 0.02, z + s * 0.2 - 0.2], [x - 0.65, top + 0.16, z + s * 0.2 + 0.2], 0.015));
    if (north) {
      ladder(rig, [x + 0.5, top + 0.04, z], [x + 0.5, 2.72, z], [0, 0, 1], 0.4);
      // Behind the missing panel: the recess's back and the cables the strays cut, their copper ends bright.
      if (strays) {
        rig.add("graphite", block([x - 0.22, 1.27, z - 0.25], [x + 0.22, 1.93, z - 0.23], 0.004));
        rig.addMesh("cable", cableRun([[x - 0.1, 1.85, z - 0.24], [x - 0.14, 1.6, z - 0.38], [x - 0.08, 1.36, z - 0.5]], 0.024),
          cableRun([[x + 0.07, 1.82, z - 0.24], [x + 0.11, 1.56, z - 0.42], [x + 0.17, 1.44, z - 0.47]], 0.024));
        rig.add("brass", rod([x - 0.08, 1.37, z - 0.5], [x - 0.07, 1.32, z - 0.51], 0.016, 6), rod([x + 0.17, 1.45, z - 0.47], [x + 0.2, 1.41, z - 0.48], 0.016, 6));
      }
    }
  }

  // ---- what the strays took off, left on the deck ----
  if (strays) {
    const lying = (piece: Manifold, at: Vec3, yaw: number) => piece.rotate([0, yaw, 0]).translate(...at);
    rig.add("rubber", lying(block([-0.34, 0, -0.36], [0.34, 0.07, 0.36], 0.015), [SHIP.clampX + 0.15, top, -1.95], 23),
      lying(block([-0.4, 0, -0.5], [0.4, 0.06, 0.5], 0.012), [SHIP.saddles[0] - 1.25, top, -2.25], -14));
    rig.add("ochre", lying(block([-0.25, 0, -0.36], [0.25, 0.03, 0.36], 0.008), [SHIP.clampX + 1.05, top, -1.95], 31));
    rig.add("fittings", ...([[4.55, -1.55], [4.7, -1.6], [-4.1, -1.65], [2.2, -2.0]] as const).map(([bx, bz], k) =>
      Manifold.cylinder(0.06, 0.014, 0.014, 6).rotate([0, 90, k * 40]).translate(bx, top + 0.014, bz)));
  }

  // ---- the fuel lines ----
  // Two terracotta pipes along the south edge of the top plate in iron clamps, then up the south pylon to its arm.
  for (const [k, r] of [[0, 0.09], [1, 0.07]] as const) {
    const z = hd - DECK.inset - 0.2 - k * 0.22, x = SHIP.clampX + 0.55 + k * 0.2, y = top + r;
    rig.add("terracotta", rod([hw - DECK.inset - 0.1, y, z], [x, y, z], r, 12), rod([x, y, z], [x, SHIP.clampY + 0.2, z], r, 12), Manifold.sphere(r, 12).translate(x, y, z));
    rig.add("iron", rod([x, SHIP.clampY + 0.1, z], [x, SHIP.clampY + 0.17, z], r + 0.03, 12));
  }
  for (let cx = hw - DECK.inset - 0.4; cx > SHIP.clampX + 0.8; cx -= 1.5)
    rig.add("iron", block([cx - 0.05, top, hd - DECK.inset - 0.55], [cx + 0.05, top + 0.22, hd - DECK.inset - 0.08], 0.01));
  rig.add("iron", block([SHIP.clampX + 0.4, 1.4, 2.25], [SHIP.clampX + 0.85, 1.48, 2.82], 0.01));

  // ---- the guard rail round the footprint's edge, as high as the footprint, so the collision box reads as the rail it is ----
  const edge = 0.08;
  for (const [a, b] of [[[-hw + edge, -hd + edge], [hw - edge, -hd + edge]], [[-hw + edge, hd - edge], [hw - edge, hd - edge]], [[-hw + edge, -hd + edge], [-hw + edge, hd - edge]], [[hw - edge, -hd + edge], [hw - edge, hd - edge]]] as const) {
    rig.add("ochre", rod([a[0], h - 0.05, a[1]], [b[0], h - 0.05, b[1]], 0.05, 10));
    rig.add("graphite", rod([a[0], (DECK.plinth + h) / 2, a[1]], [b[0], (DECK.plinth + h) / 2, b[1]], 0.035, 8));
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]), posts = Math.max(1, Math.round(span / 2));
    for (let k = 0; k <= posts; k++) {
      const [px, pz] = [a[0] + ((b[0] - a[0]) * k) / posts, a[1] + ((b[1] - a[1]) * k) / posts];
      rig.add("graphite", block([px - 0.05, DECK.plinth - 0.02, pz - 0.05], [px + 0.05, h - 0.06, pz + 0.05], 0.015));
    }
  }
  // Docking lights down both long sides; where the strays work two on the north side are gone, their sockets dark.
  const lights: MeshData[] = [];
  for (let k = 0; k < 9; k++) for (const s of [-1, 1]) {
    const x = -hw + 0.8 + ((w - 1.6) * k) / 8;
    if (strays && s < 0 && (k === 5 || k === 6)) rig.add("graphite", block([x - 0.22, 0.2, s * hd - 0.012], [x + 0.22, 0.34, s * hd + 0.004], 0.005));
    else lights.push(toMesh(block([x - 0.22, 0.2, s * hd - 0.03], [x + 0.22, 0.34, s * hd + 0.03], 0.01)));
  }
  const hatching = hatchStripes(frameRects([-hw + DECK.inset + 0.06, -hd + DECK.inset + 0.06, hw - DECK.inset - 0.06, hd - DECK.inset - 0.06], DECK.hatch), top);
  const at = compose(slot.at, yawQuat(slot.yaw));
  return [
    ...rig.placed(at, new Rig()).parts(slot.id),
    meshPart(`${slot.id}-deck`, transform(toMesh(deck), at), DECK_PLATE),
    meshPart(`${slot.id}-hatch-ochre`, transform(hatching.ochre, at), PAINTS.ochre),
    meshPart(`${slot.id}-hatch-graphite`, transform(hatching.graphite, at), PAINTS.graphite),
    meshPart(`${slot.id}-lights`, transform(concat(lights, `${slot.id}-lights`), at), DECO_LIGHT, false),
  ];
};
export const berthCradle = cradle(false), strayedBerthCradle = cradle(true);

// ---- the bay doors ----------------------------------------------------------------------------------------------

/** The leaf: a graphite frame round chalk panels, split by graphite rails, the lowest panel hatched. */
const LEAF = { depth: 0.24, frame: 0.3, rails: 3, stripe: 0.9, ribs: 2 } as const;

/**
 * The bay door's leaf in its anchor's space (x along the wall, y up, +z into the room): it rises out of the room in
 * ORBIT.
 */
export function bayLeaf(width: number, height: number): Part[] {
  const { Manifold } = manifold();
  const [hw, d] = [width / 2 + 0.02, LEAF.depth / 2];
  const railAt = (k: number) => (height * (k + 1)) / (LEAF.rails + 1);
  const frame = Manifold.union([
    block([-hw, 0, -d], [hw, LEAF.frame, d], 0.04), block([-hw, height - LEAF.frame, -d], [hw, height, d], 0.04),
    block([-hw, 0, -d], [-hw + LEAF.frame, height, d], 0.04), block([hw - LEAF.frame, 0, -d], [hw, height, d], 0.04),
    ...Array.from({ length: LEAF.rails }, (_, k) => block([-hw, railAt(k) - 0.12, -d - 0.03], [hw, railAt(k) + 0.12, d + 0.03], 0.03)),
  ]);
  const panels: Manifold[] = [], ribs: Manifold[] = [];
  for (let k = 0; k <= LEAF.rails; k++) {
    const y0 = k ? railAt(k - 1) + 0.12 : LEAF.frame, y1 = k < LEAF.rails ? railAt(k) - 0.12 : height - LEAF.frame;
    panels.push(block([-hw + LEAF.frame, y0, -d * 0.6], [hw - LEAF.frame, y1, d * 0.6], 0.05));
    // Vertical stiffeners on the upper panels, so the leaf reads as a heavy pressed door.
    if (k) for (let r = 1; r <= LEAF.ribs * 2; r++) {
      const x = -hw + LEAF.frame + ((2 * hw - 2 * LEAF.frame) * r) / (LEAF.ribs * 2 + 1);
      ribs.push(block([x - 0.07, y0, d * 0.6 - 0.02], [x + 0.07, y1, d * 0.6 + 0.06], 0.02));
    }
  }
  // Diagonal hazard stripes across the lowest panel, where the leaf meets the deck.
  const low = railAt(0) - 0.12, stripes: Manifold[] = [];
  for (let x = -hw; x < hw + low; x += LEAF.stripe)
    stripes.push(block([x - 0.22, -low, d * 0.6 - 0.02], [x + 0.22, low * 2, d * 0.6 + 0.02], 0.01).rotate(0, 0, 35).translate(0, LEAF.frame, 0));
  const hazard = Manifold.union(stripes).intersect(block([-hw + LEAF.frame, LEAF.frame, d * 0.6 - 0.03], [hw - LEAF.frame, low, d * 0.6 + 0.03], 0.005));
  // Status lights at each end of every rail.
  const lights: MeshData[] = [];
  for (let k = 0; k < LEAF.rails; k++) for (const s of [-1, 1])
    lights.push(toMesh(block([s * (hw - 0.55) - 0.16, railAt(k) - 0.06, d + 0.02], [s * (hw - 0.55) + 0.16, railAt(k) + 0.06, d + 0.05], 0.01)));
  return [
    meshPart("bay-leaf-frame", toMesh(frame), PAINTS.graphite),
    meshPart("bay-leaf-panels", toMesh(Manifold.union(panels)), PAINTS.chalk),
    meshPart("bay-leaf-ribs", toMesh(Manifold.union(ribs)), PAINTS.graphite),
    meshPart("bay-leaf-hazard", toMesh(hazard), PAINTS.ochre),
    meshPart("bay-leaf-lights", concat(lights, "bay-leaf-lights"), DECO_LIGHT, false),
  ];
}

/** The inner portal round the bay: graphite jambs and header, hatched, with warm beacons and brass guide lights. */
const PORTAL = { jamb: 0.95, proud: 0.1, header: 0.48, headerProud: 0.45, stripe: 0.32, guide: 0.1 } as const;

/**
 * The bay doors' portal on the room's face of the wall: hatched graphite jambs a hand proud of it (the player still
 * clears them), a deep header above head height, amber beacons at the header's ends, and a brass guide strip down the
 * inside of each jamb.
 */
export function bayPortal(plan: WallPlan, door: { from: number; to: number; height: number }): Part[] {
  const { Manifold } = manifold();
  const { jamb, proud, header } = PORTAL, top = door.height + header;
  const jambs = [[door.from - jamb, door.from - 0.02], [door.to + 0.02, door.to + jamb]] as const;
  const frame = Manifold.union([
    ...jambs.map(([u0, u1]) => block([u0, 0, -proud], [u1, top, 0.02], 0.03)),
    block([door.from - jamb, door.height, -PORTAL.headerProud], [door.to + jamb, top, 0.02], 0.06),
  ]);
  // 45° stripes over each jamb's face and the header's, alternating with the graphite beneath.
  const stripes: Manifold[] = [];
  for (let u = door.from - jamb - top; u < door.to + jamb + top; u += PORTAL.stripe * 2 * Math.SQRT2)
    stripes.push(block([-PORTAL.stripe / 2, -top * 1.5, -PORTAL.headerProud - 0.1], [PORTAL.stripe / 2, top * 1.5, 0.05], 0.002).rotate(0, 0, -45).translate(u, top / 2, 0));
  const faces = Manifold.union([
    ...jambs.map(([u0, u1]) => block([u0 + 0.08, 0.35, -proud - 0.012], [u1 - 0.08, door.height - 0.1, -proud + 0.002], 0.002)),
    block([door.from - jamb + 0.08, door.height + 0.08, -PORTAL.headerProud - 0.012], [door.to + jamb - 0.08, top - 0.08, -PORTAL.headerProud + 0.002], 0.002),
  ]);
  const hazard = Manifold.union(stripes).intersect(faces);
  const beacons = [door.from - jamb / 2, door.to + jamb / 2].map(u => toMesh(block([u - 0.28, top - 0.05, -0.5], [u + 0.28, top + 0.3, -0.1], 0.06)));
  const guides = [door.from - PORTAL.guide - 0.06, door.to + 0.06].map(u => toMesh(block([u, 0.4, -proud - 0.015], [u + PORTAL.guide, door.height - 0.2, -proud + 0.005], 0.004)));
  return [
    meshPart("bay-portal", transform(toMesh(frame), plan.frame.matrix), PAINTS.graphite, false),
    meshPart("bay-portal-hazard", transform(toMesh(hazard), plan.frame.matrix), PAINTS.ochre, false),
    meshPart("bay-portal-beacons", transform(concat(beacons, "bay beacons"), plan.frame.matrix), AMBER_LIGHT, false),
    meshPart("bay-portal-guides", transform(concat(guides, "bay guides"), plan.frame.matrix), DECO_LIGHT, false),
  ];
}

/** The containment field's emitter strips: a cool light line along the sill and one under the header, where the field stands in the open bay. */
const FIELD_LIGHT = glow("field");
export function bayField(plan: WallPlan, door: { from: number; to: number; height: number }): Part[] {
  const strips = [
    block([door.from, 0.004, -0.14], [door.to, 0.03, 0.12], 0.004),
    block([door.from, door.height - 0.1, -0.1], [door.to, door.height - 0.04, 0.1], 0.004),
  ].map(strip => toMesh(strip));
  return [meshPart("bay-field-emitters", transform(concat(strips, "bay field emitters"), plan.frame.matrix), FIELD_LIGHT, false)];
}

// ---- the fuel manifold ------------------------------------------------------------------------------------------

export function fuelManifold(plan: WallPlan, u: number, feedY: number, feedOut: number): Part[] {
  const { Manifold } = manifold();
  const [v0, v1] = [2.25, 3.45], half = 1.15;
  const cabinet = Manifold.union([
    block([u - half, v0, -0.32], [u + half, v1, 0.24], 0.06),
    block([u - half - 0.08, v1, -0.4], [u + half + 0.08, v1 + 0.12, 0.24], 0.03),
  ]);
  const wheels: Manifold[] = [], pipes: Manifold[] = [], gauges: MeshData[] = [];
  for (const k of [-1, 0, 1]) {
    const cu = u + k * 0.72;
    wheels.push(manifold().Manifold.cylinder(0.06, 0.24, 0.24, 14, true).subtract(manifold().Manifold.cylinder(0.2, 0.17, 0.17, 14, true))
      .translate(cu, v0 + 0.45, -0.38), rod([cu, v0 + 0.45, -0.32], [cu, v0 + 0.45, -0.4], 0.04, 6));
    gauges.push(toMesh(block([cu - 0.12, v1 - 0.34, -0.345], [cu + 0.12, v1 - 0.12, -0.32], 0.006)));
  }
  for (const du of [-0.55, 0.55]) pipes.push(rod([u + du, v1 + 0.1, -feedOut], [u + du, feedY, -feedOut], 0.075, 10));
  for (const du of [-0.4, 0.2]) pipes.push(rod([u + du, 0, -0.075], [u + du, v0 + 0.05, -0.075], 0.06, 8));
  return [
    meshPart("fuel-manifold", transform(toMesh(cabinet), plan.frame.matrix), PAINTS.graphite),
    meshPart("fuel-wheels", transform(toMesh(Manifold.union(wheels)), plan.frame.matrix), PAINTS.ochre, false),
    meshPart("fuel-risers", transform(toMesh(Manifold.union(pipes)), plan.frame.matrix), PAINTS.terracotta),
    readout("fuel-gauges", transform(concat(gauges, "fuel gauges"), plan.frame.matrix)),
  ];
}

// ---- the floor --------------------------------------------------------------------------------------------------

/** Floor markings sit this far up: over the route strips (3 mm), under nothing. */
const MARK_LIFT = 0.004;

/** Ochre chevrons on the floor at `at` (x, z), pointing +x: the launch lane out through the bay doors. */
export function chevrons(name: string, at: readonly (readonly [number, number])[], floorY: number, size = 0.7): Part[] {
  const up = [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, floorY + MARK_LIFT, 0, 1] as const;
  const shapes = at.map(([x, z]) => {
    const [a, t] = [size / 2, 0.22];
    const outline: Vec2[] = [[x - a, -(z - a)], [x - a + t, -(z - a)], [x + t, -z], [x - a + t, -(z + a)], [x - a, -(z + a)], [x, -z]];
    return polygon([outline], [...up]);
  });
  return [meshPart(name, concat(shapes, name), PAINTS.ochre)];
}

/** A flush graphite cover plate over a floor trench, from rect [x0, z0, x1, z1]. */
export function coverPlate(name: string, rect: FloorRect, floorY: number): Part[] {
  const [x0, z0, x1, z1] = rect;
  return [meshPart(name, slab(x0, z0, x1, z1, floorY + MARK_LIFT), PAINTS.graphite)];
}
