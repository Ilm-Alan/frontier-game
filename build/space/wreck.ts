// `space-wreck`: the Kestrel, a derelict pulp freighter about 50 m long along +z, its nose toward −z
// (shared/space.ts SPACE_MODELS.wreck; shared/fields.ts fits solids to the bent bow, torn hold, engines and fins).
//
// The look (wrecks are recognisable pulp hulls, broken): the same streamlined language as the player's
// runabout at freighter scale. A rounded cigar hull in faded two-tone enamel (cream over a terracotta belly) with
// dulled chrome bands, broken in two at the cargo hold: the bow, with its bubble bridge and chrome nose cone, hangs
// bent off the keel across a gap; the hold is torn open on the port side and across its crown over its ribs, its
// edges scorched, plates and girders adrift out of the break; the engine section aft keeps two of its three bells and
// two of its three swept fins. An amber marker still burns on the bridge, and a few running lamps along the hull.
import type { Manifold } from "manifold-3d";
import { checkRootPlanes } from "../core/coplanar";
import { manifold, toMesh } from "../core/manifold";
import { glow } from "../core/paint";
import { concat, type AssetDocument, type MeshData, type Paint, type Part } from "../core/mesh";
import { rng } from "../core/random";
import type { Vec3 } from "../core/types";
import { flat } from "../core/paint";
import { block } from "../core/primitives";
import { hullOf, lathe, lofted, type Station } from "../ship/parts";
import { WRECK_BEND, WRECK_FINS } from "../../src/shared/fields";

const PAINT = {
  /** Faded enamel: the cream and the terracotta belly a step down from new, the chrome gone dull. */
  hull: flat("armour", 0.42),
  belly: flat("terracotta", 0.3),
  chrome: { ...flat("slate", 0.85), recipe: "polished" },
  frame: flat("graphite", 0.38),
  scorch: { ...flat("graphite", 0.12), recipe: "metal" },
  engine: { ...flat("graphite", 0.3), recipe: "metal" },
  /** The bridge's glass, dark and dead. */
  window: { ...flat("slate", 0.1), recipe: "dark-glass" },
  marker: glow("wreckMarker"),
  lamp: glow("wreckLamp"),
} as const satisfies Readonly<Record<string, Paint>>;

const part = (name: string, mesh: MeshData, paint: Paint, occludes = true): Part => ({ name, mesh, paint, occludes });

/** The two-tone break: the belly below this height in every section. */
const BELLY = -2.6;
/** The hull's lines, its three sections each lofted on its own: z, half width, belly, crown. */
const HOLD: readonly Station[] = [[-8.6, 5.5, -5.1, 5.3], [-4, 5.7, -5.2, 5.5], [4, 5.7, -5.2, 5.5], [8.2, 5.5, -5.1, 5.3]];
const BOW: readonly Station[] = [[-8.9, 5.4, -5.0, 5.2], [-13, 5.3, -4.8, 5.0], [-17, 4.7, -4.3, 4.4], [-20.5, 3.6, -3.4, 3.2], [-23, 2.3, -2.3, 1.9], [-24.4, 1.1, -1.4, 0.8]];
const AFT: readonly Station[] = [[8.0, 5.4, -5.0, 5.2], [12, 5.2, -4.8, 5.0], [16, 4.6, -4.3, 4.4], [18.6, 3.8, -3.6, 3.7], [19.4, 3.3, -3.2, 3.2]];

/**
 * A section's skin `grow` proud of its hull, stopping a hair short of its ends: a finish over the hull lies outside it,
 * never filling the hull's volume, so no face of it lies in one of the hull's planes (they would z-fight).
 */
function skin(stations: readonly Station[], grow: number): Manifold {
  const z0 = Math.min(stations[0]![0], stations.at(-1)![0]) + 0.02, z1 = Math.max(stations[0]![0], stations.at(-1)![0]) - 0.02;
  return lofted(stations, grow).subtract(lofted(stations)).intersect(block([-20, -20, z0], [20, 20, z1], 0.001));
}

/** The hull split at the belly's line: the cream above and the terracotta below, the break's dull chrome beading on `outer` (its skin). */
function twoTone(solid: Manifold, name: string, outer: Manifold): Part[] {
  const below = block([-20, -20, -40], [20, BELLY, 40], 0.001);
  const beading = outer.intersect(block([-20, BELLY - 0.15, -40], [20, BELLY + 0.15, 40], 0.001));
  return [
    part(name, toMesh(solid.subtract(below)), PAINT.hull),
    part(`${name}-belly`, toMesh(solid.intersect(below)), PAINT.belly),
    part(`${name}-beading`, toMesh(beading), PAINT.chrome),
  ];
}

/** Dull chrome bands round a section at the z ranges given. */
const bands = (stations: readonly Station[], spans: readonly (readonly [number, number])[]) =>
  manifold().Manifold.union(spans.map(([z0, z1]) => skin(stations, 0.12).intersect(block([-20, -20, z0], [20, 20, z1], 0.01))));

/**
 * The hold, z −8.6 to 8.2: a hollow shell torn open on the port (−x) side and across its crown over its ribs (what a
 * chase camera above sees), the tear's edges scorched.
 */
function hold(): Part[] {
  const { Manifold } = manifold();
  const random = rng("space-wreck:tear");
  const inner = lofted(HOLD, -0.45);
  const shell = lofted(HOLD).subtract(inner);
  // The tear: jagged blocks bitten out of the port wall, then over the crown toward the break; each bite's scorched rim
  // is the same block grown 15% about its own centre (every way, so no face of the rim lies in one of the bite's).
  const bites: Manifold[] = [], rims: Manifold[] = [];
  for (let k = 0; k < 10; k++) {
    const z = -6.5 + random() * 12, y = -3 + random() * 7, size = 1.6 + random() * 2.4, turn: Vec3 = [random() * 30 - 15, 0, random() * 40 - 20];
    for (const [list, grow] of [[bites, 1], [rims, 1.15]] as const)
      list.push(block([-1.6 * grow, -size * grow, -size * 0.8 * grow], [1.6 * grow, size * grow, size * 0.8 * grow], 0.05).rotate(turn).translate(-5.4, y, z));
  }
  for (let k = 0; k < 7; k++) {
    const z = -7.5 + random() * 9, x = -3.5 + random() * 5.5, size = 1.4 + random() * 1.8, turn: Vec3 = [random() * 30 - 15, random() * 60, random() * 30 - 15];
    for (const [list, grow] of [[bites, 1], [rims, 1.15]] as const)
      list.push(block([-size * grow, -1.4 * grow, -size * 0.9 * grow], [size * grow, 1.4 * grow, size * 0.9 * grow], 0.05).rotate(turn).translate(x, 5.4, z));
  }
  const tear = Manifold.union(bites), rim = Manifold.union(rims);
  const torn = shell.subtract(tear);
  // Ribs every 2 m inside the shell, following its curve, and a keel and spine beam between them.
  const ribs: Manifold[] = [];
  for (let z = -7; z <= 7; z += 2) ribs.push(inner.subtract(lofted(HOLD, -1.0)).intersect(block([-8, -8, z - 0.22], [8, 8, z + 0.22], 0.01)));
  ribs.push(block([-0.5, -4.9, -8.4], [0.5, -4.2, 8], 0.05), block([-0.4, 4.5, -8.4], [0.4, 5.1, 8], 0.05));
  // The scorched rim is the shell's own round the tear, cut from the enamel rather than laid over it; the beading
  // stops under the bands.
  const chrome = bands(HOLD, [[-8.6, -7.9], [7.5, 8.2]]).subtract(rim);
  return [
    ...twoTone(torn.subtract(rim), "hold", skin(HOLD, 0.08).subtract(rim).subtract(chrome)),
    part("hold-ribs", toMesh(Manifold.union(ribs)), PAINT.frame),
    part("hold-bands", toMesh(chrome), PAINT.chrome),
    part("hold-scorch", toMesh(torn.intersect(rim)), PAINT.scorch),
  ];
}

/** Bent about the break, 22° and 14° off the keel (the nose up and to port), and pulled clear of the hold by a gap. */
const bend = (m: Manifold) => m.translate(0, 0, WRECK_BEND.pivot).rotate(WRECK_BEND.degrees).translate(WRECK_BEND.offset);

/** The bow, from the break at z −8.9 to its chrome nose cone: the bubble bridge on top, the break's edge jagged. */
function bow(): Part[] {
  const { Manifold } = manifold();
  const random = rng("space-wreck:break");
  const bites: Manifold[] = [];
  for (let k = 0; k < 8; k++) {
    const a = (2 * Math.PI * k) / 8 + random() * 0.4, r = 5.2;
    bites.push(block([-1.4, -1.4, -1.2], [1.4, 1.4, 1.2], 0.05).rotate([random() * 40, random() * 40, random() * 40]).translate(Math.cos(a) * r, Math.sin(a) * r, -9.1 + random() * 0.6));
  }
  const body = lofted(BOW).subtract(lofted(BOW, -0.45).intersect(block([-8, -8, -12.5], [8, 8, -8], 0.01))).subtract(Manifold.union(bites));
  // The bridge: a bubble over the forward hull, its glass dark, in a chrome frame.
  const BRIDGE: readonly Station[] = [[-19.5, 1.2, 2.8, 4.4], [-17.5, 2.4, 2.6, 5.7], [-14.5, 2.5, 2.8, 5.8], [-12.5, 1.6, 3.2, 5.1]];
  const glass = lofted(BRIDGE).subtract(lofted(BOW));
  const frame = Manifold.union([
    ...[-17.6, -15.9, -14.2].map(z => lofted(BRIDGE, 0.08).intersect(block([-4, 2, z - 0.18], [4, 7, z + 0.18], 0.01))),
    lofted(BRIDGE, 0.08).intersect(block([-0.16, 4.5, -20], [0.16, 7, -12], 0.01)),
  ]).subtract(lofted(BOW));
  const nose = lathe([[0, -24.2], [1.35, -24.2], [1.2, -25], [0.8, -25.6], [0.3, -26], [0, -26.1]], [0, -0.3, 0], 32);
  const marker = manifold().Manifold.sphere(0.35, 16).translate(0, 5.95, -16);
  return [
    ...twoTone(bend(body), "bow", bend(skin(BOW, 0.08).subtract(Manifold.union(bites)))),
    part("bow-bands", toMesh(bend(Manifold.union([bands(BOW, [[-13.3, -12.7], [-21.2, -20.7]]), nose]))), PAINT.chrome),
    part("bow-bridge", toMesh(bend(glass)), PAINT.window),
    part("bow-bridge-frame", toMesh(bend(frame)), PAINT.chrome),
    part("marker", toMesh(bend(marker)), PAINT.marker, false),
  ];
}

/**
 * The engine section aft of the hold, z 8 to 19.4: its bells (two left of three, cold) and its swept fins (one snapped);
 * its running lamps, and the bow's when `bowLamp`.
 */
function engines(bowLamp: boolean): Part[] {
  const { Manifold } = manifold();
  const body = lofted(AFT);
  // Three swept fins at 120° round the tail, the lower starboard one snapped off short.
  const fins: Manifold[] = [];
  WRECK_FINS.forEach(({ degrees, reach }) => {
    const a = (degrees * Math.PI) / 180, [c, s] = [Math.cos(a), Math.sin(a)];
    const along = (r: number, z: number, t: number): Vec3 => [c * r - s * t, s * r + c * t, z];
    fins.push(hullOf([along(3, 9.5, -0.35), along(3, 9.5, 0.35), along(3, 18.5, -0.35), along(3, 18.5, 0.35),
      along(reach, 17.5 + (reach - 3) * 0.55, -0.15), along(reach, 17.5 + (reach - 3) * 0.55, 0.15), along(reach, 20 + (reach - 3) * 0.3, -0.1), along(reach, 20 + (reach - 3) * 0.3, 0.1)]));
  });
  const bell = (x: number, y: number) => lathe([[1.2, 19.2], [1.6, 20.6], [2.3, 23], [2.1, 23], [1.4, 20.6], [1.0, 19.2]], [x, y, 0], 32);
  const bells = Manifold.union([bell(-2.1, 1.0), bell(2.1, 1.0)]);
  // The third bell's torn mount, and the collar the bells hang from.
  const stub = lathe([[0, 19.2], [1.3, 19.2], [1.2, 20.1], [0, 20.1]], [0, -2.1, 0], 24);
  const collar = lathe([[0, 19.0], [3.4, 19.0], [3.1, 19.6], [0, 19.6]], [0, 0, 0], 32);
  // Running lamps that still burn, standing on the skin: on the crown and at the waist either side aft, and on the bow.
  const lamps: MeshData[] = [];
  for (const [x, y, z] of [[0, 5.55, 2], [5.25, 0.9, 12.5], [-5.25, 0.9, 12.5], ...(bowLamp ? [[0, 2.6, -22] as const] : [])] as const) {
    const lamp = manifold().Manifold.sphere(0.4, 12).translate(x, y, z);
    lamps.push(toMesh(z < -8.5 ? bend(lamp) : lamp));
  }
  return [
    ...twoTone(body, "aft", skin(AFT, 0.08)),
    part("aft-bands", toMesh(bands(AFT, [[8.0, 8.7], [15.6, 16.1]])), PAINT.chrome),
    part("aft-fins", toMesh(Manifold.union(fins)), PAINT.belly),
    part("aft-bells", toMesh(Manifold.union([bells, stub, collar])), PAINT.engine),
    part("lamps", concat(lamps, "lamps"), PAINT.lamp, false),
  ];
}

/** Decorative plates, girders and ribs adrift about the break and out of the torn hold. */
function debris(): Part[] {
  const random = rng("space-wreck:debris");
  const plates: MeshData[] = [], girders: MeshData[] = [];
  const spin = (): Vec3 => [random() * 360, random() * 360, random() * 360];
  for (let k = 0; k < 18; k++) {
    const at: Vec3 = [-9 + random() * 10, -4 + random() * 10, -13 + random() * 10];
    const size: Vec3 = [0.15, 0.6 + random() * 2, 0.8 + random() * 2.6];
    plates.push(toMesh(block([-size[0], -size[1], -size[2]], size, 0.03).rotate(spin()).translate(at)));
  }
  for (let k = 0; k < 8; k++) {
    const at: Vec3 = [-8 + random() * 9, -3 + random() * 9, -12 + random() * 9];
    const half = 1.2 + random() * 2.4;
    girders.push(toMesh(block([-0.18, -0.25, -half], [0.18, 0.25, half], 0.03).rotate(spin()).translate(at)));
  }
  return [part("debris", concat(plates, "debris"), PAINT.hull), part("debris-girders", concat(girders, "debris-girders"), PAINT.frame)];
}

/**
 * The Kestrel whole (`wreck`) and the old days' hulks broken in two that fields scatter (shared/fields.ts
 * FIELD_MODELS.hulks): `wreck-bow`, the bent bow and what drifted out of the break, and `wreck-aft`, the torn hold on
 * its engines. Each half keeps the whole's frame, so it is scaled and collides about the same origin.
 */
export function generateWreck(): AssetDocument[] {
  const doc = (root: string, parts: Part[]): AssetDocument => ({ id: "space-wreck", root, anchors: [], parts });
  const docs = [
    doc("wreck", [...hold(), ...bow(), ...engines(true), ...debris()]),
    doc("wreck-bow", [...bow(), ...debris()]),
    doc("wreck-aft", [...hold(), ...engines(false)]),
  ];
  checkRootPlanes("generateWreck", docs);
  return docs;
}
