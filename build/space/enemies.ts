// `space-enemies`: the hostile craft of content/space-enemies.ts (`model`) (shared/space.ts SPACE_MODELS.enemies).
// Each is built to its hull, the ellipsoid half extents in content/space-enemies.ts ENEMY_HULLS (right, up, nose): its
// bounding box is centred on its origin and its length is exactly the hull's (`whole`), nose +z, up +y, right −x (the
// ships' frame). Sized against the starter Wayfarer (20.8 m long): drones the same, cutters 1.5×, the marauder 2×, the
// Colossus 3×.
//
// The look: hostile shapes against the player's cream streamlined yacht. The scout drone is a 1950s patrol robot: a cream
// enamel body banded in terracotta and chrome, one big red lens eye in a chrome housing forward, swept terracotta wings
// ending in pods with twin guns, a radar dish on a mast, harvesting arms with claws folded under the belly and an amber
// thruster aft. The Colossus is that body at three times the size, unarmed, its eye above a broad, empty lifting cradle.
// The pirates are scrap built in gunmetal with rust-red panels and mismatched plates: the cutter a lean dart on
// forward-swept blades (one tip sheared and patched), a dorsal spike-fin, a red visor slit and one hot bell; the
// marauder a heavy brick of a hull with a ram's jaws at the nose, engine pods on pylons either side, a twin-gun turret
// on its back, rust stripes, three hot bells; the scavenger skiff a stubby, wide, low open tub picking over a wreck's
// spill, a cargo well aft, a flat sponson either side (a stubby gun pod, a lashed fuel drum), a small hood with a red
// visor slit, one hot bell, a long grapple boom reaching forward under the nose to a pincer, a stolen ochre crate netted
// under its keel. Brightline Salvage's craft are tidy company hardware, square-shouldered
// and whole: safety-ochre enamel over a graphite chassis, the company's one bright chalk line round the waist, red work
// lamps, a cutting torch burning white-hot forward. Its work drone is a rounded box on two arms (a torch and a grapple
// claw); its cutter a plated work hull with a breach collar in hazard bands at the bow, the torch boom through it,
// grapple arms folded either side, a cab with red-lit glass and a stack of cream hull plate stripped from some old
// yacht strapped on its back. Lit eyes, visors, torches and bells carry them at 300–900 m. The pirate cutter and
// marauder and the Brightline craft are drawn at toy scale and grown to size (`fit`); the detail a craft that size
// carries (vents, seams, rails) is added in the finished metres. The skiff is drawn in finished metres throughout.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import { glow } from "../core/paint";
import { ENEMY_HULLS } from "../../content/space-enemies";
import type { AssetDocument, Paint, Part } from "../core/mesh";
import { rng } from "../core/random";
import type { Vec3 } from "../core/types";
import { flat, made } from "../core/paint";
import { block } from "../core/primitives";
import { hullOf, lathe, lofted, type Station } from "../ship/parts";
import { metalPart } from "../decor/surface";

const PAINT = {
  enamel: flat("armour", 0.6),
  rust: { ...flat("terracotta", 0.45), recipe: "metal" },
  gunmetal: { ...flat("graphite", 0.42), recipe: "metal" },
  scrap: { ...flat("soil", 0.4), recipe: "metal" },
  chrome: { ...flat("slate", 0.85), recipe: "polished" },
  barrel: { ...flat("graphite", 0.22), recipe: "metal" },
  /** Brightline Salvage's livery: safety-ochre enamel, a graphite enamel chassis and the bright chalk line. */
  livery: flat("ochre", 0.62),
  chassis: made("enamel", "graphite", 0.3),
  line: made("enamel", "chalk", 0.85),
  eye: glow("enemyEye"),
  visor: glow("enemyVisor"),
  engine: glow("enemyEngine"),
  torch: glow("enemyTorch"),
} as const satisfies Readonly<Record<string, Paint>>;

interface Piece { name: string; solid: Manifold; paint: Paint; chrome?: true }
interface Craft {
  id: "SCOUT_DRONE" | "SCAVENGER_SKIFF" | "COLOSSUS" | "PIRATE_CUTTER" | "PIRATE_MARAUDER" | "BRIGHTLINE_DRONE" | "BRIGHTLINE_CUTTER";
  pieces: Piece[];
}

/** A round rod from `a` to `b`. */
function rod(a: Vec3, b: Vec3, r: number): Manifold {
  const { Manifold } = manifold();
  return Manifold.hull([Manifold.sphere(r, 10).translate(a), Manifold.sphere(r, 10).translate(b)]);
}
/** A barrel along +z from z0 to z1 at (x, y). */
const barrel = (x: number, y: number, z0: number, z1: number, r: number) =>
  lathe([[0, z0], [r, z0], [r, z1], [r * 0.6, z1], [r * 0.6, z1 - 0.05], [0, z1 - 0.05]], [x, y, 0], 16);
/** An engine bell opening aft (toward −z) from `z0` over `length`, and the glow plug deep in its throat. */
function bell(x: number, y: number, z0: number, length: number, r: number): { bell: Manifold; glow: Manifold } {
  const z1 = z0 - length;
  return {
    bell: lathe([[r * 0.7, z0], [r, z1], [r * 0.85, z1], [r * 0.55, z0 - length * 0.3], [r * 0.55, z0 + 0.1], [r * 0.7, z0 + 0.1]], [x, y, 0], 28),
    glow: lathe([[0, z0 - length * 0.25], [r * 0.6, z0 - length * 0.3], [r * 0.7, z1 + length * 0.2], [0, z1 + length * 0.2]], [x, y, 0], 28),
  };
}
/** A craft's pieces grown `k` times about its origin and moved `dz` along its nose axis: toy-scale authoring, centred in its hit sphere. */
const fit = (pieces: readonly Piece[], k: number, dz = 0): Piece[] => pieces.map(p => ({ ...p, solid: p.solid.scale(k).translate(0, 0, dz) }));
/**
 * A louvred grille on a flank (`s` ±1 the side, `x` the hull's half width there): a plate set into the skin and `count`
 * slats proud of it, between heights `y0`–`y1` and `z0`–`z1`.
 */
function grille(s: number, x: number, y0: number, y1: number, z0: number, z1: number, count: number): { plate: Manifold; slats: Manifold } {
  const { Manifold } = manifold();
  const across = (a: number, b: number): [number, number] => s > 0 ? [x + a, x + b] : [-x - b, -x - a];
  const [p0, p1] = across(-0.4, 0.2), [l0, l1] = across(-0.2, 0.42), pitch = (y1 - y0) / count;
  return {
    plate: block([p0, y0, z0], [p1, y1, z1], 0.06),
    slats: Manifold.union(Array.from({ length: count }, (_, k) => block([l0, y0 + (k + 0.25) * pitch, z0 + 0.25], [l1, y0 + (k + 0.65) * pitch, z1 - 0.25], 0.03))),
  };
}
/**
 * The scout drone: r 11, a patrol robot the size of the Wayfarer. A cream enamel body with terracotta and chrome bands
 * and a lean tail, one deep red lens eye in a chrome housing at the nose, swept terracotta wings each ending in a pod
 * with twin guns, a radar dish on a dorsal mast, folded harvesting arms with claws under the belly, tail fins and one
 * big amber thruster bell between two small ones.
 */
const DRONE_BODY: readonly Station[] = [[-8.4, 1.5, -1.4, 1.5], [-6.4, 2.5, -2.3, 2.5], [-3, 3.0, -2.8, 3.0], [1.5, 3.0, -2.8, 3.0], [4.4, 2.5, -2.3, 2.4], [5.9, 1.9, -1.7, 1.8]];
/** The drone's chassis; `armed` adds its wings, guns and harvesting arms (the berth's service drones carry none). */
function droneChassis(armed: boolean): Piece[] {
  const { Manifold } = manifold();
  const body = lofted(DRONE_BODY);
  const slice = (z0: number, z1: number, grow: number) => lofted(DRONE_BODY, grow).intersect(block([-9, -9, z0], [9, 9, z1], 0.001)).subtract(body);
  // Panel breaks: terracotta girth band, chrome seams either side of it and ahead of the eye neck, a terracotta crown plate.
  const girth = slice(-1.0, 1.2, 0.07);
  const seams = Manifold.union([[-3.4, -3.1], [-1.35, -1.1], [1.7, 1.95], [3.6, 3.85]].map(([a, b]) => slice(a!, b!, 0.1)));
  const crown = lofted(DRONE_BODY, 0.06).intersect(block([-2.0, 1.8, -5.4], [2.0, 6, 3.0], 0.001)).subtract(body);
  // The eye: a chrome housing, the lens deep in it, a chrome aperture ring on the lens.
  const housing = lathe([[0, 5.5], [2.55, 5.5], [2.75, 6.8], [2.5, 8.7], [2.1, 9.0], [2.1, 8.4], [0, 8.4]], [0, 0, 0], 48);
  const lens = Manifold.sphere(1.8, 48).scale([1, 1, 0.8]).translate(0, 0, 7.9);
  const aperture = lathe([[0.95, 9.05], [1.25, 9.03], [1.25, 9.25], [0.95, 9.3]], [0, 0, 0], 40);
  const hoodRib = Manifold.union([0, 90, 180, 270].map(a => block([-0.17, 2.45, 6.0], [0.17, 2.85, 8.5], 0.05).rotate([0, 0, a])));
  // Vent plates on the flanks (a gunmetal plate, chrome slats across it) and a sensor row on the crown behind the eye.
  const plate = (s: number, z0: number) => block([s * 2.95 - 0.14, -0.3, z0], [s * 2.95 + 0.14, 1.5, z0 + 1.4], 0.04);
  const slats = (s: number, z0: number) => Manifold.union(Array.from({ length: 4 }, (_, k) => block([s * 2.95 - 0.22, -0.15 + k * 0.4, z0 + 0.15], [s * 2.95 + 0.22, 0.0 + k * 0.4, z0 + 1.25], 0.02)));
  const vents = [-1, 1].flatMap(s => [-3.2, 0.6].map(z0 => ({ plate: plate(s, z0), slats: slats(s, z0) })));
  const SENSORS = [-1.2, 0, 1.2] as const;
  const sensorRims = Manifold.union(SENSORS.map(x => lathe([[0, 0], [0.5, 0], [0.5, 0.25], [0.34, 0.38], [0, 0.38]], [x, 0, 0], 24).rotate([-90, 0, 0]).translate(0, 2.15, 3.6)));
  const sensorLenses = Manifold.union(SENSORS.map(x => Manifold.sphere(0.27, 16).scale([1, 0.7, 1]).translate(x, 2.55, 3.6)));
  // The radar dish on its mast, tilted forward and up, a feed horn on a rod in front of it.
  const mast = rod([0, 2.6, -2.4], [0, 4.4, -2.7], 0.28);
  const dishAt: Vec3 = [0, 4.8, -2.8];
  const dish = lathe([[0, 0], [0.9, 0.06], [1.8, 0.22], [2.55, 0.5], [2.65, 0.6], [2.65, 0.78], [2.5, 0.68], [1.8, 0.38], [0.9, 0.2], [0, 0.14]], [0, 0, 0], 40)
    .rotate([-38, 0, 0]).translate(...dishAt);
  const feedTip: Vec3 = [0, dishAt[1] + 1.7 * 0.616, dishAt[2] + 1.7 * 0.788];
  const feed = Manifold.union([rod(dishAt, feedTip, 0.07), Manifold.sphere(0.2, 12).translate(...feedTip)]);
  // Tail fins swept back, and the thrusters: a big bell and two small ones in chrome nacelles.
  const fins = Manifold.union([
    hullOf([[-0.18, 1.0, -8], [0.18, 1.0, -8], [-0.18, 2.9, -4.0], [0.18, 2.9, -4.0], [-0.07, 5.8, -8.2], [0.07, 5.8, -8.2], [-0.07, 4.6, -7.2], [0.07, 4.6, -7.2]]),
    hullOf([[-0.14, -1.0, -7.8], [0.14, -1.0, -7.8], [-0.14, -2.6, -4.2], [0.14, -2.6, -4.2], [-0.06, -4.4, -7.6], [0.06, -4.4, -7.6]]),
  ]);
  const main = bell(0, 0, -8.2, 2.0, 1.75);
  const small = [-1, 1].map(s => bell(s * 2.1, -1.5, -6.9, 1.1, 0.62));
  const nacelles = Manifold.union([-1, 1].map(s => lathe([[0, -6.9], [0.82, -6.9], [0.82, -3.7], [0.6, -3.4], [0, -3.4]], [s * 2.1, -1.5, 0], 28)));
  // Swept-back wings from the flank, each ending in a pod with twin guns forward and a terracotta band round it.
  const WING = (s: number) => hullOf([[s * 2.4, -0.9, 3.0], [s * 2.4, -0.3, 3.0], [s * 2.4, -0.9, -3.5], [s * 2.4, -0.3, -3.5],
    [s * 6.9, -0.85, 0.4], [s * 6.9, -0.4, 0.4], [s * 6.9, -0.85, -2.4], [s * 6.9, -0.4, -2.4]]);
  const POD: readonly Station[] = [[-3.6, 0.7, -0.7, 0.7], [-2, 1.0, -1.0, 1.0], [1.6, 1.0, -1.0, 1.0], [3.8, 0.65, -0.65, 0.65]];
  const podAt = (s: number): Vec3 => [s * 6.9, -0.6, 0];
  const pod = (s: number) => lofted(POD).translate(...podAt(s));
  const podBand = (s: number) => lofted(POD, 0.06).intersect(block([-3, -3, -0.2], [3, 3, 1.0], 0.001)).subtract(lofted(POD)).translate(...podAt(s));
  const podCap = (s: number) => lathe([[0, 3.7], [0.7, 3.7], [0.7, 4.2], [0.45, 4.5], [0, 4.5]], podAt(s), 28);
  const guns = Manifold.union([-1, 1].flatMap(s => [-0.38, 0.38].flatMap(dx => [
    barrel(s * 6.9 + dx, -0.6, 3.9, 7.6, 0.24),
    lathe([[0.24, 6.6], [0.42, 6.65], [0.42, 7.6], [0.24, 7.6]], [s * 6.9 + dx, -0.6, 0], 16),
  ])));
  // Folded harvesting arms under the belly, each ending in a three-fingered claw.
  const shoulder: Vec3[] = [[-1.5, -2.4, 0.8], [1.5, -2.4, 0.8]], elbow: Vec3[] = [[-2.5, -4.4, 2.6], [2.5, -4.4, 2.6]], wrist: Vec3[] = [[-1.7, -4.2, 5.0], [1.7, -4.2, 5.0]];
  const arms = Manifold.union([0, 1].flatMap(k => [rod(shoulder[k]!, elbow[k]!, 0.46), rod(elbow[k]!, wrist[k]!, 0.38)]));
  const joints = Manifold.union([0, 1].flatMap(k => [
    Manifold.sphere(0.88, 20).translate(...shoulder[k]!), Manifold.sphere(0.62, 16).translate(...elbow[k]!),
    Manifold.cylinder(0.6, 0.42, 0.42, 16, true).translate(wrist[k]![0], wrist[k]![1], wrist[k]![2] + 0.1),
  ]));
  const claws = Manifold.union([0, 1].flatMap(k => [90, 210, 330].flatMap(deg => {
    const [cx, cy, cz] = wrist[k]!, a = deg * Math.PI / 180, d = [Math.cos(a), Math.sin(a)] as const;
    const at = (r: number, z: number): Vec3 => [cx + d[0] * r, cy + d[1] * r, cz + z];
    return [rod(at(0.35, 0.3), at(1.0, 1.3), 0.2), rod(at(1.0, 1.3), at(0.4, 2.3), 0.16)];
  })));
  const wingEdges = Manifold.union([-1, 1].map(s => hullOf([[s * 2.4, -0.93, 3.04], [s * 2.4, -0.27, 3.04], [s * 2.4, -0.93, 2.76], [s * 2.4, -0.27, 2.76],
    [s * 6.9, -0.88, 0.44], [s * 6.9, -0.37, 0.44], [s * 6.9, -0.88, 0.16], [s * 6.9, -0.37, 0.16]])));
  const podSeams = Manifold.union([-1, 1].flatMap(s => [[-2.7, -2.4], [2.4, 2.7]].map(([a, b]) =>
    lofted(POD, 0.07).intersect(block([-3, -3, a!], [3, 3, b!], 0.001)).subtract(lofted(POD)).translate(...podAt(s)))));
  return [
    { name: "body", solid: body.subtract(housing), paint: PAINT.enamel },
    { name: "girth", solid: girth, paint: PAINT.rust },
    { name: "crown-plate", solid: crown, paint: PAINT.rust },
    { name: "seams", solid: seams, paint: PAINT.chrome },
    { name: "eye-housing", solid: housing.subtract(lens), paint: PAINT.chrome },
    { name: "hood-ribs", solid: hoodRib, paint: PAINT.gunmetal },
    { name: "eye", solid: lens, paint: PAINT.eye },
    { name: "aperture", solid: aperture, paint: PAINT.chrome },
    { name: "vents", solid: Manifold.union(vents.map(v => v.plate)), paint: PAINT.gunmetal },
    { name: "vent-slats", solid: Manifold.union(vents.map(v => v.slats)), paint: PAINT.chrome },
    { name: "sensor-rims", solid: sensorRims, paint: PAINT.chrome },
    { name: "sensors", solid: sensorLenses, paint: PAINT.visor },
    { name: "mast", solid: mast, paint: PAINT.gunmetal },
    { name: "dish", solid: dish, paint: PAINT.chrome },
    { name: "feed", solid: feed, paint: PAINT.gunmetal },
    { name: "fins", solid: fins, paint: PAINT.rust },
    { name: "nacelles", solid: nacelles, paint: PAINT.chrome },
    { name: "thruster", solid: Manifold.union([main.bell, ...small.map(t => t.bell)]), paint: PAINT.gunmetal },
    { name: "thruster-glow", solid: Manifold.union([main.glow, ...small.map(t => t.glow)]), paint: PAINT.engine },
    ...armed ? [
      { name: "wing-edges", solid: wingEdges, paint: PAINT.chrome },
      { name: "pod-seams", solid: podSeams, paint: PAINT.chrome },
      { name: "wings", solid: Manifold.union([-1, 1].map(WING)), paint: PAINT.rust },
      { name: "pods", solid: Manifold.union([-1, 1].map(pod)), paint: PAINT.enamel },
      { name: "pod-bands", solid: Manifold.union([-1, 1].map(podBand)), paint: PAINT.rust },
      { name: "pod-caps", solid: Manifold.union([-1, 1].map(podCap)), paint: PAINT.chrome },
      { name: "guns", solid: guns, paint: PAINT.barrel },
      { name: "arms", solid: arms, paint: PAINT.enamel },
      { name: "arm-joints", solid: joints, paint: PAINT.gunmetal },
      { name: "claws", solid: claws, paint: PAINT.chrome },
    ] : [],
  ];
}
function drone(): Craft {
  return { id: "SCOUT_DRONE", pieces: droneChassis(true) };
}

/**
 * The Colossus, the Giant's Berth's heavy service drone: the scout drone's body at three times the size (r 33) with no guns,
 * its eye above a broad, empty lifting cradle swung from two arms under the hull.
 */
function colossus(): Craft {
  const { Manifold: M } = manifold();
  const K = 3;
  const arms = M.union([-1, 1].flatMap(s => [
    rod([s * 10, -7, 0], [s * 20, -9.5, -2], 2.3),
    rod([s * 20, -9.5, -2], [s * 25, -14, 4], 2.0),
    block([s * 25 - 2.4, -16, 1.5], [s * 25 + 2.4, -11.5, 7.5], 0.8),
  ]));
  const joints = M.union([-1, 1].flatMap(s => [
    M.cylinder(3.2, 2.7, 2.7, 32, true).rotate([0, 90, 0]).translate(s * 10, -7, 0),
    M.cylinder(3.4, 2.6, 2.6, 32, true).rotate([0, 90, 0]).translate(s * 20, -9.5, -2),
  ]));
  const jointRims = M.union([-1, 1].flatMap(s => [-1.7, 1.7].flatMap(dx => [
    M.cylinder(0.5, 2.9, 2.9, 32, true).rotate([0, 90, 0]).translate(s * 10 + dx, -7, 0),
    M.cylinder(0.5, 2.8, 2.8, 32, true).rotate([0, 90, 0]).translate(s * 20 + dx, -9.5, -2),
  ])));
  const basket = M.union([
    rod([-25, -14, 4], [25, -14, 4], 1.9),
    ...[-1, 1].map(s => rod([s * 25, -14, 4], [s * 25, -14, 11], 1.9)),
  ]);
  return {
    id: "COLOSSUS",
    pieces: [
      ...droneChassis(false).map(p => ({ ...p, solid: p.solid.scale(K), paint: p.paint === PAINT.rust ? flat("ochre", 0.5) : p.paint })),
      { name: "lifting-arms", solid: arms, paint: PAINT.enamel },
      { name: "arm-joints", solid: joints, paint: PAINT.gunmetal },
      { name: "elbow-bearing-rims", solid: jointRims, paint: PAINT.chrome, chrome: true },
      { name: "wide-open-U-cradle", solid: basket, paint: PAINT.chrome, chrome: true },
    ],
  };
}

/** The pirate cutter: r 16, a lean dart on forward-swept blades. */
function cutter(): Craft {
  const { Manifold } = manifold();
  const random = rng("space-enemies:cutter");
  const HULL: readonly Station[] = [[-3.3, 0.75, -0.6, 0.65], [-2, 0.95, -0.75, 0.85], [0.5, 0.85, -0.65, 0.8], [2.4, 0.5, -0.4, 0.45], [3.6, 0.12, -0.12, 0.1]];
  const hull = lofted(HULL);
  // The blades: swept forward from the hull's waist, drooping, the port tip sheared off and a scrap plate over the cut.
  const blade = (s: 1 | -1) => hullOf([[s * 0.6, -0.2, -2.6], [s * 0.6, 0.0, -2.6], [s * 0.6, -0.2, 0.4], [s * 0.6, 0.0, 0.4],
    [s * 3.3, -0.62, 1.0], [s * 3.3, -0.52, 1.0], [s * 3.4, -0.62, 1.7], [s * 3.4, -0.52, 1.7]]);
  const shear = block([2.6, -1.5, -1], [4, 1, 3], 0.001).rotate([0, -25, 0]);
  const wingStarboard = blade(-1);
  const wingPort = blade(1).subtract(shear);
  const patch = block([-0.05, -0.12, -0.5], [0.05, 0.12, 0.5], 0.02).rotate([0, -25, -8]).translate(2.55, -0.48, 0.7);
  // Rust panels over the crown's forward half and the blades' leading edges.
  const crown = lofted(HULL, 0.04).intersect(block([-2, 0.3, 0.6], [2, 2, 3.0], 0.001)).subtract(hull.translate(0, -0.02, 0));
  const edges = (s: 1 | -1) => hullOf([[s * 0.6, -0.22, 0.1], [s * 0.6, 0.02, 0.1], [s * 0.6, -0.22, 0.45], [s * 0.6, 0.02, 0.45],
    [s * 3.4, -0.64, 1.45], [s * 3.4, -0.5, 1.45], [s * 3.42, -0.64, 1.75], [s * 3.42, -0.5, 1.75]]);
  // Dorsal spike-fin swept back, a visor slit forward, scrap plates riveted on in no order.
  const fin = hullOf([[-0.08, 0.6, -3.1], [0.08, 0.6, -3.1], [-0.08, 0.7, -0.8], [0.08, 0.7, -0.8], [-0.03, 2.0, -3.55], [0.03, 2.0, -3.55]]);
  const visor = lofted([[0.8, 0.45, 0.55, 0.88], [1.3, 0.55, 0.5, 0.86], [1.9, 0.35, 0.35, 0.66]]);
  const plates: Manifold[] = [];
  for (let k = 0; k < 5; k++) {
    const z = -2.6 + random() * 3, s = random() < 0.5 ? -1 : 1, size = 0.3 + random() * 0.35;
    plates.push(block([-0.06, -size, -size * 1.3], [0.06, size, size * 1.3], 0.02).rotate([random() * 20 - 10, 0, s * 20]).translate(s * 0.88, -0.1 + random() * 0.4, z));
  }
  const engine = bell(0, 0, -3.2, 0.75, 0.62);
  const guns = Manifold.union([barrel(1.05, -0.32, -0.6, 3.5, 0.1), barrel(-1.05, -0.32, -0.6, 3.5, 0.1)]);
  // Grown to a 29 m craft, with the detail a craft that size carries: intake grilles on the flanks, cradles and collars
  // on the gun roots, muzzle rings, chrome frame seams round the hull. Measured in the finished craft's metres.
  const K = 4, DZ = 0.8;
  const big = HULL.map(([z, hw, bottom, top]) => [z * K + DZ, hw * K, bottom * K, top * K] as const satisfies Station);
  const seams = Manifold.union([[-5.0, -4.6], [-0.6, -0.2], [10.0, 10.4]].map(([a, b]) =>
    lofted(big, 0.12).intersect(block([-9, -9, a!], [9, 9, b!], 0.001))).map(m => m.subtract(lofted(big))));
  const vents = [-1, 1].map(s => grille(s, 3.7, -1.0, 1.8, -9.2, -6.4, 6));
  const GUN_X = 1.05 * K, GUN_Y = -0.32 * K;
  const cradles = Manifold.union([-1, 1].map(s => block([s * GUN_X - 0.95, GUN_Y - 0.9, -1.4], [s * GUN_X + 0.95, GUN_Y + 0.9, 2.4], 0.2)));
  const rings = Manifold.union([-1, 1].flatMap(s => [[4.6, 5.4], [12.4, 13.3]].map(([a, b]) =>
    lathe([[0.36, a!], [0.62, a!], [0.62, b!], [0.36, b!]], [s * GUN_X, GUN_Y, 0], 20))));
  return {
    id: "PIRATE_CUTTER",
    pieces: [
      ...fit([
        { name: "hull", solid: hull.subtract(visor), paint: PAINT.gunmetal },
        { name: "crown", solid: crown, paint: PAINT.rust },
        { name: "wing", solid: wingStarboard.subtract(edges(-1)), paint: PAINT.gunmetal },
        { name: "wing-edge", solid: edges(-1), paint: PAINT.rust },
        { name: "wing-port", solid: wingPort.subtract(edges(1)), paint: PAINT.gunmetal },
        { name: "wing-port-edge", solid: edges(1).subtract(shear), paint: PAINT.rust },
        { name: "plates", solid: Manifold.union([...plates, patch]), paint: PAINT.scrap },
        { name: "fin", solid: fin, paint: PAINT.rust },
        { name: "guns", solid: guns, paint: PAINT.barrel },
        { name: "bell", solid: engine.bell, paint: PAINT.chrome },
        { name: "visor", solid: visor.intersect(lofted(HULL, 0.03)), paint: PAINT.visor },
        { name: "bell-glow", solid: engine.glow, paint: PAINT.engine },
      ], K, DZ),
      { name: "seams", solid: seams, paint: PAINT.chrome },
      { name: "vents", solid: Manifold.union(vents.map(v => v.plate)), paint: PAINT.barrel },
      { name: "vent-slats", solid: Manifold.union(vents.map(v => v.slats)), paint: PAINT.chrome },
      { name: "gun-cradles", solid: cradles, paint: PAINT.gunmetal },
      { name: "gun-rings", solid: rings, paint: PAINT.chrome },
    ],
  };
}

/**
 * The Red Shadow scavenger skiff: r 10, a stubby, wide, low hull picking over a wreck's spill. An open gunmetal tub with
 * a cargo well aft, patched in rust and mismatched scrap plate, a small hood forward with a red visor slit, a flat
 * sponson either side (one carrying a stubby gun pod, the other a lashed fuel drum), one hot bell, and, its signature,
 * a long grapple boom reaching forward under the nose to a pincer claw, a stolen crate netted under the keel. Drawn in
 * the finished metres.
 */
function skiff(): Craft {
  const { Manifold } = manifold();
  const random = rng("space-enemies:skiff");
  const HULL: readonly Station[] = [[-8.2, 4.2, -1.5, 1.2], [-5, 6.0, -1.8, 1.5], [-1, 6.4, -1.8, 1.4], [1.8, 5.2, -1.5, 1.1], [3.6, 3.0, -1.0, 0.7]];
  const hull = lofted(HULL);
  // The open cargo well in the back, a coaming round it, three cross beams over it.
  const well = block([-3.5, 0.15, -7.4], [3.5, 3, -1.6], 0.2);
  const coaming = block([-4.2, 1.1, -7.9], [4.2, 1.55, -1.1], 0.1).subtract(block([-3.4, 0.8, -7.5], [3.4, 2, -1.5], 0.001));
  const beams = Manifold.union([-6.4, -4.4, -2.4].map(z => block([-4.0, 1.05, z - 0.22], [4.0, 1.6, z + 0.22], 0.06)));
  // Rust patching: a crown panel forward and a ragged one down each flank, then plates of other paints riveted on in no order.
  const crown = lofted(HULL, 0.05).intersect(block([-3.0, 0.2, -0.4], [1.8, 3, 3.8], 0.001)).subtract(hull);
  const flank = (s: 1 | -1) => lofted(HULL, 0.05).intersect(block(s > 0 ? [3.6, -1.0, -3.6] : [-6.9, -1.0, -1.0], s > 0 ? [7, 0.8, -0.8] : [-3.6, 0.8, 1.4], 0.001)).subtract(hull);
  const plate = (count: number) => {
    const list: Manifold[] = [];
    for (let k = 0; k < count; k++) {
      const z = -5.6 + random() * 8, s = random() < 0.5 ? -1 : 1, w = 0.8 + random() * 1.0, h = 0.5 + random() * 0.6;
      list.push(block([-0.1, -h, -w], [0.1, h, w], 0.03).rotate([random() * 16 - 8, 0, s * (12 + random() * 12)]).translate(s * (5.7 + 0.2 * random()), -0.4 + random() * 0.9, z));
    }
    return Manifold.union(list);
  };
  const scrapPlates = plate(5), rustPlates = plate(3);
  // The sponsons: flat slabs out from the flanks, ragged at the tips, braced from the belly; both tips reach the hull's width.
  const sponson = (s: 1 | -1, trail: number, lead: number) => hullOf([[s * 5.4, -0.9, -5.2], [s * 5.4, -0.4, -5.2], [s * 5.4, -0.9, 2.0], [s * 5.4, -0.4, 2.0],
    [s * 9.2, -0.7, trail], [s * 9.2, -0.3, trail], [s * 9.2, -0.7, lead], [s * 9.2, -0.3, lead]]);
  const sponsonStarboard = sponson(-1, -3.8, 1.2), sponsonPort = sponson(1, -2.6, 0.2);
  const braces = Manifold.union([-1, 1].flatMap(s => [[-3.4, -1.9], [0.6, -1.0]].map(([z, y]) => rod([s * 4.4, y!, z!], [s * 8.6, -0.7, z! + 0.4], 0.22))));
  // The gun pod at the starboard tip, stubby, one barrel; the port tip's lashed fuel drum and its two straps.
  const POD: readonly Station[] = [[-3.4, 0.7, -0.7, 0.7], [-1.6, 1.0, -1.0, 1.0], [1.6, 1.0, -1.0, 1.0], [3.0, 0.7, -0.7, 0.7]];
  const pod = lofted(POD).translate(-8.2, -0.2, 0.4);
  const podBand = lofted(POD, 0.06).intersect(block([-3, -3, 0.4], [3, 3, 1.3], 0.001)).subtract(lofted(POD)).translate(-8.2, -0.2, 0.4);
  const gun = Manifold.union([barrel(-8.2, -0.2, 3.0, 5.6, 0.28), lathe([[0.28, 4.6], [0.5, 4.65], [0.5, 5.6], [0.28, 5.6]], [-8.2, -0.2, 0], 16)]);
  const drum = lathe([[0, -3.8], [0.9, -3.8], [1.0, -3.4], [1.0, 1.0], [0.9, 1.4], [0, 1.4]], [8.2, 0.65, -0.6], 28);
  const drumStraps = Manifold.union([-2.0, 0.2].map(z => lathe([[0.95, z - 0.12], [1.08, z - 0.12], [1.08, z + 0.12], [0.95, z + 0.12]], [8.2, 0.65, -0.6], 28)));
  // The hood: small and raised, a red visor slit across its face.
  const HOOD: readonly Station[] = [[-0.4, 1.6, 0.9, 2.3], [0.8, 1.9, 0.9, 3.5], [2.0, 1.6, 0.9, 3.2], [3.0, 0.9, 0.9, 2.2]];
  const hood = lofted(HOOD);
  const slit = block([-2.2, 2.05, 1.5], [2.2, 2.85, 5], 0.001);
  const visor = lofted(HOOD, 0.04).intersect(slit);
  const mast = Manifold.union([rod([-1.1, 3.2, -0.1], [-1.1, 4.0, -0.3], 0.1), Manifold.sphere(0.2, 12).translate(-1.1, 4.1, -0.3)]);
  // The grapple: a hinge cradle on the belly, two box-section boom arms with an elbow, a pincer on the end.
  const beam = (a: Vec3, b: Vec3, hw: number, hh: number) => hullOf([[a[0] - hw, a[1] - hh, a[2]], [a[0] + hw, a[1] - hh, a[2]], [a[0] - hw, a[1] + hh, a[2]], [a[0] + hw, a[1] + hh, a[2]],
    [b[0] - hw, b[1] - hh, b[2]], [b[0] + hw, b[1] - hh, b[2]], [b[0] - hw, b[1] + hh, b[2]], [b[0] + hw, b[1] + hh, b[2]]]);
  const cradle = block([-1.7, -2.7, -1.4], [1.7, -1.3, 0.8], 0.15);
  const boomRoot = beam([0, -2.1, -0.4], [0, -1.95, 6.6], 0.85, 0.65), boomTip = beam([0, -1.95, 6.4], [0, -1.6, 9.2], 0.65, 0.5);
  const elbow = Manifold.cylinder(2.0, 0.9, 0.9, 20, true).rotate([0, 90, 0]).translate(0, -1.95, 6.5);
  const wrist = Manifold.sphere(0.8, 18).translate(0, -1.6, 9.2);
  const jaw = (s: 1 | -1) => Manifold.union([rod([s * 0.4, -1.6, 9.2], [s * 2.7, -1.6, 9.5], 0.4), rod([s * 2.7, -1.6, 9.5], [s * 1.8, -1.6, 10.4], 0.3)]);
  const pincer = Manifold.union([jaw(1), jaw(-1)]);
  // The stolen crate netted under the keel aft: corner posts, straps over it, diagonal netting on its flanks; and a
  // bundle in the well under its own net.
  const crate = block([-3.2, -4.2, -6.8], [3.2, -1.5, -1.2], 0.12);
  const posts = Manifold.union([-1, 1].flatMap(s => [-6.8, -1.2].map(z => block([s * 3.2 - 0.2, -4.35, z - 0.2], [s * 3.2 + 0.2, -1.5, z + 0.2], 0.04))));
  const straps = Manifold.union([-5.7, -4.0, -2.3].map(z => block([-3.4, -4.4, z - 0.12], [3.4, -1.4, z + 0.12], 0.03)
    .subtract(block([-3.2, -4.2, z - 0.3], [3.2, -1.5, z + 0.3], 0.001))));
  const netting = Manifold.union([-1, 1].flatMap(s => [[-6.6, -3.9], [-3.9, -1.4], [-4.0, -6.6], [-1.4, -3.9]].map(([z0, z1]) => rod([s * 3.3, -4.0, z0!], [s * 3.3, -1.7, z1!], 0.1))));
  const bale = block([-2.8, 0.2, -6.6], [2.4, 1.8, -2.6], 0.3);
  const baleStraps = Manifold.union([-5.8, -4.6, -3.4].map(z => block([-3.0, 0.1, z - 0.14], [2.6, 2.0, z + 0.14], 0.03)
    .subtract(block([-2.7, 0.15, z - 0.3], [2.3, 1.7, z + 0.3], 0.001))));
  // The engine: one bell on a stub housing, a hot throat.
  const engine = bell(0, 0, -7.6, 2.8, 2.0);
  const housing = block([-2.6, -1.5, -8.6], [2.6, 1.3, -7.4], 0.25);
  return {
    id: "SCAVENGER_SKIFF",
    pieces: [
      { name: "hull", solid: Manifold.union([hull.subtract(well).subtract(hood).subtract(visor), housing, cradle]), paint: PAINT.gunmetal },
      { name: "coaming", solid: coaming, paint: PAINT.scrap },
      { name: "beams", solid: beams, paint: PAINT.gunmetal },
      { name: "crown", solid: crown, paint: PAINT.rust },
      { name: "flank", solid: Manifold.union([flank(1), flank(-1)]), paint: PAINT.rust },
      { name: "scrap-plates", solid: scrapPlates, paint: PAINT.scrap },
      { name: "rust-plates", solid: rustPlates, paint: PAINT.rust },
      { name: "sponson-port", solid: sponsonPort, paint: PAINT.gunmetal },
      { name: "sponson", solid: sponsonStarboard, paint: PAINT.rust },
      { name: "braces", solid: braces, paint: PAINT.gunmetal },
      { name: "pod", solid: pod, paint: PAINT.gunmetal },
      { name: "pod-band", solid: podBand, paint: PAINT.rust },
      { name: "gun", solid: gun, paint: PAINT.barrel },
      { name: "drum", solid: drum, paint: PAINT.scrap },
      { name: "drum-straps", solid: drumStraps, paint: PAINT.gunmetal },
      { name: "hood", solid: hood.subtract(slit), paint: PAINT.gunmetal },
      { name: "mast", solid: mast, paint: PAINT.gunmetal },
      { name: "boom", solid: Manifold.union([boomRoot, boomTip]), paint: PAINT.rust },
      { name: "boom-joints", solid: Manifold.union([elbow, wrist]), paint: PAINT.gunmetal },
      { name: "pincer", solid: pincer, paint: PAINT.rust },
      { name: "crate", solid: crate, paint: PAINT.livery },
      { name: "crate-frame", solid: Manifold.union([posts, straps, netting]), paint: PAINT.barrel },
      { name: "bale", solid: bale, paint: PAINT.livery },
      { name: "bale-straps", solid: baleStraps, paint: PAINT.barrel },
      { name: "bell", solid: engine.bell, paint: PAINT.chrome },
      { name: "visor", solid: visor, paint: PAINT.visor },
      { name: "bell-glow", solid: engine.glow, paint: PAINT.engine },
    ],
  };
}

/** The pirate marauder: r 22, a heavy brick with a ram's jaws, pods on pylons, a turret on its back. */
function marauder(): Craft {
  const { Manifold } = manifold();
  const random = rng("space-enemies:marauder");
  const HULL: readonly Station[] = [[-4.4, 1.5, -1.1, 1.2], [-2.5, 1.9, -1.35, 1.55], [1.2, 1.8, -1.25, 1.45], [3.3, 1.3, -0.95, 1.0], [4.3, 0.8, -0.6, 0.55]];
  const hull = lofted(HULL);
  const stripes = Manifold.union([[-3.3, -2.6], [-0.6, 0.1], [2.2, 2.7]].map(([z0, z1]) => lofted(HULL, 0.05).intersect(block([-3, -3, z0!], [3, 3, z1!], 0.001))));
  // The ram's jaws: two wedges reaching forward from the bow, converging, with a gap between.
  const jaw = (s: 1 | -1) => hullOf([[s * 0.35, -0.5, 3.2], [s * 1.2, -0.5, 3.2], [s * 0.35, 0.4, 3.2], [s * 1.2, 0.4, 3.2],
    [s * 0.25, -0.25, 5.6], [s * 0.45, -0.25, 5.6], [s * 0.25, 0.05, 5.6], [s * 0.45, 0.05, 5.6]]);
  const jaws = Manifold.union([jaw(1), jaw(-1)]);
  // Armour plates bolted along the flanks, mismatched.
  const plates: Manifold[] = [];
  for (let k = 0; k < 8; k++) {
    const s = k % 2 ? 1 : -1, z = -3.5 + (k >> 1) * 1.7 + random() * 0.5, h = 0.4 + random() * 0.35;
    plates.push(block([-0.08, -h, -0.65], [0.08, h, 0.65], 0.03).rotate([0, 0, s * (6 + random() * 10)]).translate(s * (1.85 + random() * 0.1), -0.2 + random() * 0.5, z));
  }
  // Engine pods on pylons, either side.
  const POD: readonly Station[] = [[-3.8, 0.6, -0.6, 0.6], [-2, 0.75, -0.72, 0.72], [0.6, 0.65, -0.62, 0.62], [1.5, 0.3, -0.3, 0.3]];
  const pod = (s: 1 | -1) => lofted(POD).translate(s * 3.15, -0.4, 0);
  const pylon = (s: 1 | -1) => hullOf([[s * 1.5, -0.1, -3], [s * 1.5, 0.2, -3], [s * 1.5, -0.1, -0.5], [s * 1.5, 0.2, -0.5],
    [s * 2.7, -0.45, -2.6], [s * 2.7, -0.3, -2.6], [s * 2.7, -0.45, -0.9], [s * 2.7, -0.3, -0.9]]);
  const podBand = (s: 1 | -1) => lofted(POD, 0.04).intersect(block([-2, -2, 0.0], [2, 2, 0.6], 0.001)).translate(s * 3.15, -0.4, 0);
  const podBell = (s: 1 | -1) => bell(s * 3.15, -0.4, -3.7, 0.7, 0.55);
  const main = bell(0, 0, -4.2, 0.9, 0.95);
  // The turret: a drum on the crown with twin barrels forward; a visor slit across the bow.
  const turret = Manifold.union([lathe([[0, 1.3], [0.85, 1.3], [0.75, 1.85], [0, 1.85]], [0, 0, 0], 32).rotate([-90, 0, 0]).translate(0, 0, -0.3),
    block([-0.45, 1.75, -0.8], [0.45, 2.25, 0.4], 0.1)]);
  const turretGuns = Manifold.union([barrel(0.22, 2.0, 0, 3.2, 0.09), barrel(-0.22, 2.0, 0, 3.2, 0.09)]);
  const visor = lofted([[2.4, 0.9, 0.7, 1.4], [3.2, 0.95, 0.55, 1.15], [3.9, 0.6, 0.4, 0.75]]);
  const fins = Manifold.union([1, -1].map(s => hullOf([[s * 1.2, 0.8, -4.2], [s * 1.2, 0.8, -2.2], [s * 1.1, 1.0, -4.2], [s * 1.1, 1.0, -2.2],
    [s * 2.0, 2.3, -4.8], [s * 1.9, 2.4, -4.8], [s * 2.0, 2.3, -4.2], [s * 1.9, 2.4, -4.2]])));
  // Grown to a 40 m craft: chrome frame seams round the hull, louvred engine-deck vents on its back, a bearing ring
  // under the turret. Measured in the finished craft's metres.
  const K = 3.7, DZ = -0.5;
  const big = HULL.map(([z, hw, bottom, top]) => [z * K + DZ, hw * K, bottom * K, top * K] as const satisfies Station);
  const seams = Manifold.union([[-9.6, -9.2], [-5.0, -4.6], [3.6, 4.0]].map(([a, b]) =>
    lofted(big, 0.14).intersect(block([-12, -12, a!], [12, 12, b!], 0.001)).subtract(lofted(big))));
  const deckVents = block([-3.4, 4.8, -13], [3.4, 5.3, -7], 0.08);
  const deckSlats = Manifold.union(Array.from({ length: 6 }, (_, k) => block([-3.05 + k * 1.22 - 0.28, 5.1, -12.6], [-3.05 + k * 1.22 + 0.28, 5.6, -7.4], 0.04)));
  const turretRing = lathe([[2.9, 0], [3.45, 0], [3.45, 0.55], [2.9, 0.55]], [0, 0, 0], 40).rotate([-90, 0, 0]).translate(0, 4.5, -0.3 * K + DZ);
  return {
    id: "PIRATE_MARAUDER",
    pieces: [
      ...fit([
        { name: "hull", solid: hull.subtract(visor).subtract(stripes.subtract(hull)), paint: PAINT.gunmetal },
        { name: "stripes", solid: stripes.subtract(visor), paint: PAINT.rust },
        { name: "jaws", solid: jaws, paint: PAINT.chrome },
        { name: "plates", solid: Manifold.union(plates), paint: PAINT.scrap },
        { name: "fins", solid: fins, paint: PAINT.rust },
        { name: "pod-port", solid: Manifold.union([pod(1), pylon(1)]), paint: PAINT.gunmetal },
        { name: "pod-port-band", solid: podBand(1), paint: PAINT.rust },
        { name: "pod", solid: Manifold.union([pod(-1), pylon(-1)]), paint: PAINT.gunmetal },
        { name: "pod-band", solid: podBand(-1), paint: PAINT.rust },
        { name: "bells", solid: Manifold.union([main.bell, podBell(1).bell]), paint: PAINT.chrome },
        { name: "pod-bell", solid: podBell(-1).bell, paint: PAINT.chrome },
        { name: "turret", solid: turret, paint: PAINT.gunmetal },
        { name: "turret-guns", solid: turretGuns, paint: PAINT.barrel },
        { name: "visor", solid: visor.intersect(lofted(HULL, 0.03)), paint: PAINT.visor },
        { name: "bell-glow", solid: Manifold.union([main.glow, podBell(1).glow, podBell(-1).glow]), paint: PAINT.engine },
      ], K, DZ),
      { name: "seams", solid: seams, paint: PAINT.chrome },
      { name: "deck-vents", solid: deckVents, paint: PAINT.barrel },
      { name: "deck-vent-slats", solid: deckSlats, paint: PAINT.chrome },
      { name: "turret-ring", solid: turretRing, paint: PAINT.chrome },
    ],
  };
}

/** A slab across a craft between heights y0 and y1, for cutting its livery out of a grown skin. */
const slab = (y0: number, y1: number) => block([-8, y0, -8], [8, y1, 8], 0.001);

/** Brightline's work drone: r 11, a rounded ochre box on a graphite chassis, a cutting torch and a grapple claw on two arms. */
function workDrone(): Craft {
  const { Manifold: M } = manifold();
  const BODY: readonly Station[] = [[-1.15, 0.8, -0.6, 0.55], [-0.75, 0.98, -0.72, 0.78], [0.55, 0.98, -0.72, 0.78], [1.05, 0.82, -0.6, 0.6]];
  const body = lofted(BODY);
  // The ochre shell over the upper body, the bright line round the waist, the graphite chassis under.
  const shell = lofted(BODY, 0.03).intersect(slab(0.14, 2)).subtract(body);
  const line = lofted(BODY, 0.045).intersect(slab(-0.12, 0.1)).subtract(body);
  // The sensor head forward: a graphite hood with two red work lenses in chrome rims.
  const hood = block([-0.62, -0.02, 0.8], [0.62, 0.5, 1.22], 0.06);
  const lenses = M.union([-1, 1].map(s => M.sphere(0.17, 24).scale([1, 1, 0.5]).translate(s * 0.27, 0.24, 1.24)));
  const rims = M.union([-1, 1].map(s => lathe([[0.15, 1.18], [0.23, 1.18], [0.23, 1.3], [0.15, 1.3]], [s * 0.27, 0.24, 0], 24)));
  // A red beacon on a stub mast aft, and four attitude pods at the shell's corners.
  const mast = rod([0, 0.7, -0.55], [0, 1.02, -0.55], 0.06);
  const beacon = M.sphere(0.15, 20).scale([1, 0.8, 1]).translate(0, 1.08, -0.55);
  const pods = M.union([-1, 1].flatMap(s => [-0.85, 0.6].map(z => block([s * 0.92 - 0.12, 0.42, z - 0.12], [s * 0.92 + 0.12, 0.64, z + 0.12], 0.04))));
  // Two arms forward and down from shoulder bearings: the torch on the right (−x), the claw on the left.
  const shoulder: Vec3[] = [[-1.12, -0.35, 0.45], [1.12, -0.35, 0.45]], elbow: Vec3[] = [[-1.3, -0.72, 1.25], [1.3, -0.72, 1.25]];
  const wrist: Vec3[] = [[-0.76, -0.55, 2.0], [0.76, -0.55, 1.95]];
  const arms = M.union([0, 1].flatMap(k => [rod(shoulder[k]!, elbow[k]!, 0.1), rod(elbow[k]!, wrist[k]!, 0.085)]));
  const joints = M.union([
    ...[-1, 1].map(s => M.cylinder(0.36, 0.2, 0.2, 20, true).rotate([0, 90, 0]).translate(s * 1.05, -0.35, 0.45)),
    ...elbow.map(at => M.sphere(0.14, 16).translate(at)),
    M.cylinder(0.12, 0.19, 0.19, 20, true).translate(wrist[1]![0], wrist[1]![1], wrist[1]![2] + 0.06),
  ]);
  const [cx, cy, cz] = wrist[1]!;
  const claw = M.union([90, 210, 330].flatMap(deg => {
    const a = deg * Math.PI / 180, d: Vec3 = [Math.cos(a), Math.sin(a), 0];
    const at = (r: number, z: number): Vec3 => [cx + d[0] * r, cy + d[1] * r, cz + z];
    return [rod(at(0.15, 0.1), at(0.32, 0.35), 0.045), rod(at(0.32, 0.35), at(0.16, 0.6), 0.045)];
  }));
  const [tx, ty] = wrist[0]!;
  const torch = lathe([[0, 1.92], [0.14, 1.92], [0.14, 2.18], [0.07, 2.46], [0.04, 2.46], [0, 2.46]], [tx, ty, 0], 20);
  const flame = M.sphere(0.07, 16).scale([1, 1, 1.6]).translate(tx, ty, 2.52);
  const thrusters = [-1, 1].map(s => bell(s * 0.45, -0.15, -1.15, 0.45, 0.28));
  // Grown to a 20 m craft: a louvred vent on each flank, grab rails over the shell, as a work craft that size carries.
  // Measured in the finished craft's metres.
  const K = 4.6, DZ = -2.3;
  const vents = [-1, 1].map(s => grille(s, 4.6, 1.0, 3.0, -4.8, -1.8, 5));
  const rails = M.union([-1, 1].flatMap(s => [
    ...[-4.6, -1.4].map(z => rod([s * 1.9, 3.4, z], [s * 1.9, 4.2, z], 0.13)),
    rod([s * 1.9, 4.2, -4.6], [s * 1.9, 4.2, -1.4], 0.13),
  ]));
  return {
    id: "BRIGHTLINE_DRONE",
    pieces: [
      ...fit([
        { name: "chassis", solid: M.union([body, hood, mast, pods]), paint: PAINT.chassis },
        { name: "shell", solid: shell.subtract(hood), paint: PAINT.livery },
        { name: "line", solid: line.subtract(hood), paint: PAINT.line },
        { name: "lens-rims", solid: rims, paint: PAINT.chrome },
        { name: "lenses", solid: lenses, paint: PAINT.eye },
        { name: "beacon", solid: beacon, paint: PAINT.eye },
        { name: "arms", solid: arms, paint: PAINT.livery },
        { name: "joints", solid: joints, paint: PAINT.gunmetal },
        { name: "claw", solid: claw, paint: PAINT.chrome },
        { name: "torch", solid: torch, paint: PAINT.chrome },
        { name: "torch-flame", solid: flame, paint: PAINT.torch },
        { name: "thrusters", solid: M.union(thrusters.map(t => t.bell)), paint: PAINT.chrome },
        { name: "thruster-glow", solid: M.union(thrusters.map(t => t.glow)), paint: PAINT.engine },
      ], K, DZ),
      { name: "vents", solid: M.union(vents.map(v => v.plate)), paint: PAINT.chassis },
      { name: "vent-slats", solid: M.union(vents.map(v => v.slats)), paint: PAINT.chrome },
      { name: "grab-rails", solid: rails, paint: PAINT.chrome },
    ],
  };
}

/**
 * The Brightline cutter: r 16, a plated work hull with a breach collar in hazard bands at the bow and the torch boom
 * through it, grapple arms folded either side, a cab with red-lit glass, and stripped cream hull plate strapped aft.
 */
function salvageCutter(): Craft {
  const { Manifold: M } = manifold();
  const random = rng("space-enemies:brightline-cutter");
  const HULL: readonly Station[] = [[-3.6, 1.15, -0.85, 0.8], [-2.8, 1.35, -1.0, 1.0], [1.4, 1.35, -1.0, 1.0], [2.7, 1.1, -0.85, 0.8], [3.25, 0.92, -0.7, 0.62]];
  const hull = lofted(HULL);
  const shell = lofted(HULL, 0.04).intersect(slab(0.16, 3)).subtract(hull);
  const line = lofted(HULL, 0.06).intersect(slab(-0.14, 0.1)).subtract(hull);
  // Graphite frame ribs round the hull: aft, between the cargo and the cab, and ahead of the cab.
  const ribs = M.union([-3.25, -0.35, 2.45].map(z => lofted(HULL, 0.07).intersect(block([-3, -3, z], [3, 3, z + 0.2], 0.001))));
  // The breach collar: a ring that seals on a hull to be cut, banded ochre and graphite, a chrome seal lip on its face.
  const collar = lathe([[0.55, 3.2], [1.1, 3.28], [1.1, 3.72], [0.95, 3.78], [0.55, 3.78]], [0, 0, 0], 48);
  const SECTORS = 12;
  const bands = M.union(Array.from({ length: SECTORS / 2 }, (_, k) => {
    const a0 = (2 * k + 0.5) * 2 * Math.PI / SECTORS, a1 = a0 + 2 * Math.PI / SECTORS;
    return hullOf([[0, 0, 3], [0, 0, 4], ...[a0, a1].flatMap(a => [[2 * Math.cos(a), 2 * Math.sin(a), 3], [2 * Math.cos(a), 2 * Math.sin(a), 4]] as Vec3[])]);
  }));
  const lip = lathe([[0.5, 3.76], [0.66, 3.76], [0.66, 3.84], [0.5, 3.84]], [0, 0, 0], 48);
  // The torch boom through the collar and its head, burning white-hot.
  const boom = rod([0, -0.05, 2.9], [0, -0.05, 4.1], 0.17);
  const torch = lathe([[0, 4.0], [0.26, 4.0], [0.26, 4.2], [0.12, 4.52], [0.07, 4.52], [0, 4.52]], [0, -0.05, 0], 24);
  const flame = M.sphere(0.12, 20).scale([1, 1, 1.8]).translate(0, -0.05, 4.6);
  // Grapple arms folded along the bow's shoulders, their claws hooked in toward the collar.
  const arms = M.union([-1, 1].flatMap(s => [
    rod([s * 1.45, 0.35, 1.6], [s * 1.55, 0.75, 2.7], 0.2), rod([s * 1.55, 0.75, 2.7], [s * 1.25, 0.35, 3.5], 0.17),
  ]));
  const armJoints = M.union([-1, 1].flatMap(s => [
    M.cylinder(0.46, 0.32, 0.32, 24, true).rotate([0, 90, 0]).translate(s * 1.4, 0.35, 1.6),
    M.sphere(0.24, 16).translate(s * 1.55, 0.75, 2.7),
    M.sphere(0.2, 16).translate(s * 1.25, 0.35, 3.5),
  ]));
  const claws = M.union([-1, 1].flatMap(s => [0.62, 0.08].flatMap(y => [
    rod([s * 1.25, 0.35, 3.5], [s * 1.27, y, 3.8], 0.08), rod([s * 1.27, y, 3.8], [s * 1.06, 0.35 + (y - 0.35) * 0.55, 4.02], 0.08),
  ])));
  // The cab on the crown forward, a band of red-lit glass round its front and sides.
  const CAB: readonly Station[] = [[0.2, 0.68, 0.75, 1.62], [1.1, 0.74, 0.75, 1.8], [1.9, 0.66, 0.75, 1.72], [2.35, 0.5, 0.75, 1.55]];
  const cab = lofted(CAB);
  const glass = lofted(CAB, 0.03).intersect(block([-2, 1.3, 0.9], [2, 1.52, 3], 0.001));
  const lamps = M.union([-1, 1].map(s => M.sphere(0.13, 16).translate(s * 0.48, 1.08, 3.5)));
  // Cradle saddles across the back, a stack of stripped cream hull plate on them, and the straps holding it down.
  const saddles = M.union([-2.7, -0.7].map(z => block([-1.1, 0.88, z - 0.16], [1.1, 1.2, z + 0.16], 0.04)));
  const plates = M.union(Array.from({ length: 3 }, (_, k) => {
    const w = 0.92 + random() * 0.12, z0 = -3.2 + random() * 0.25, z1 = -0.25 - random() * 0.3;
    return block([-w, 0, z0], [w, 0.11, z1], 0.03).rotate([0, random() * 6 - 3, random() * 4 - 2]).translate(random() * 0.1 - 0.05, 1.22 + k * 0.14, 0);
  }));
  const straps = M.union([-2.7, -0.7].map(z => block([-1.14, 0.95, z - 0.07], [1.14, 1.72, z + 0.07], 0.02)
    .subtract(block([-1.07, 0.9, z - 0.2], [1.07, 1.65, z + 0.2], 0.001))));
  // The engine housing across the stern and its two bells.
  const housing = block([-1.25, -0.75, -3.95], [1.25, 0.6, -3.3], 0.1);
  const bells = [-1, 1].map(s => bell(s * 0.62, -0.1, -3.9, 0.65, 0.48));
  // Grown to a 31 m craft: louvred vents low on the flanks aft, a work-lamp bar across the cab roof. Measured in the
  // finished craft's metres.
  const K = 3.25, DZ = -0.3;
  const vents = [-1, 1].map(s => grille(s, 4.4, 0.6, 2.2, -9.0, -5.6, 5));
  const lampBar = M.union([block([-1.55, 5.5, 5.3], [1.55, 5.85, 5.7], 0.08), ...[-1.5, 1.5].map(x => block([x - 0.18, 5.2, 5.35], [x + 0.18, 5.6, 5.65], 0.04))]);
  const roofLamps = M.union([-1.1, 0, 1.1].map(x => M.sphere(0.3, 16).scale([1, 0.8, 1]).translate(x, 6.0, 5.5)));
  return {
    id: "BRIGHTLINE_CUTTER",
    pieces: [
      ...fit([
        { name: "hull", solid: M.union([hull, housing, ribs]), paint: PAINT.chassis },
        { name: "shell", solid: shell.subtract(housing), paint: PAINT.livery },
        { name: "line", solid: line.subtract(housing), paint: PAINT.line },
        { name: "collar", solid: collar.subtract(bands), paint: PAINT.chassis },
        { name: "collar-bands", solid: collar.intersect(bands), paint: PAINT.livery },
        { name: "seal-lip", solid: lip, paint: PAINT.chrome },
        { name: "boom", solid: boom, paint: PAINT.gunmetal },
        { name: "torch", solid: torch, paint: PAINT.chrome },
        { name: "arms", solid: arms, paint: PAINT.livery },
        { name: "arm-joints", solid: armJoints, paint: PAINT.gunmetal },
        { name: "claws", solid: claws, paint: PAINT.chrome },
        { name: "cab", solid: cab.subtract(glass), paint: PAINT.livery },
        { name: "saddles", solid: M.union([saddles, straps]), paint: PAINT.chassis },
        { name: "plates", solid: plates, paint: PAINT.enamel },
        { name: "bells", solid: M.union(bells.map(b => b.bell)), paint: PAINT.chrome },
        { name: "glass", solid: glass, paint: PAINT.visor },
        { name: "lamps", solid: lamps, paint: PAINT.eye },
        { name: "torch-flame", solid: flame, paint: PAINT.torch },
        { name: "bell-glow", solid: M.union(bells.map(b => b.glow)), paint: PAINT.engine },
      ], K, DZ),
      { name: "vents", solid: M.union(vents.map(v => v.plate)), paint: PAINT.chassis },
      { name: "vent-slats", solid: M.union(vents.map(v => v.slats)), paint: PAINT.chrome },
      { name: "lamp-bar", solid: lampBar, paint: PAINT.chassis },
      { name: "roof-lamps", solid: roofLamps, paint: PAINT.eye },
    ],
  };
}

/**
 * The craft as the pack draws it: its pieces' common bounding box centred on the origin and the whole grown or shrunk
 * evenly until its length is exactly the hull's (`ENEMY_HULLS`, the ellipsoid the game fights it by), so the model and
 * its hull share one source of truth.
 */
function whole(craft: Craft): AssetDocument {
  const root = `enemy:${craft.id}`, hull = ENEMY_HULLS[root];
  if (!hull) throw new Error(`space-enemies: ${root} has no ENEMY_HULLS entry`);
  const boxes = craft.pieces.map(p => p.solid.boundingBox());
  const lo = [0, 1, 2].map(k => Math.min(...boxes.map(b => b.min[k]!))), hi = [0, 1, 2].map(k => Math.max(...boxes.map(b => b.max[k]!)));
  const centre = lo.map((v, k) => (v + hi[k]!) / 2) as Vec3, grow = (2 * hull[2]) / (hi[2]! - lo[2]!);
  const name = craft.id.toLowerCase().replaceAll("_", "-");
  const parts = craft.pieces.map(({ name: piece, solid, paint, chrome }): Part => {
    const placed = solid.translate(-centre[0], -centre[1], -centre[2]).scale(grow);
    return chrome
      ? metalPart(`${name}-${piece}`, toMesh(placed), "chrome")
      : { name: `${name}-${piece}`, mesh: toMesh(placed), paint, occludes: paint.family !== "emissive" };
  });
  return { id: "space-enemies", root, anchors: [], parts };
}

export function generateEnemies(): AssetDocument[] {
  return [drone(), skiff(), colossus(), cutter(), marauder(), workDrone(), salvageCutter()].map(whole);
}
