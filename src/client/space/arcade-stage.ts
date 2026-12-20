// The cabin arcade's stage (hud/arcade.ts plays it): a game's machine drawn in open space by the helm's own renderer, a
// way above the captain's ship, while its cabinet is played fullscreen. Rock Cracker is a big lit prize wheel: a static
// bezel ringed with bulbs, a drum at its crown holding the drill and the clapper, a lever at its side and the Jackpot
// hull on show on top. The wheel inside turns: an enamel wedge for each rock, as wide as its prize's chance
// (shared/arcade.ts arcadeWheel), with a lit strip at its rim, a peg at each boundary, and the rock seated in it with
// its prize lodged in its face (the decor piece's own model, credits as a stack of coins). A spin turns the wheel
// anticlockwise under the clapper, each peg flicking it; the drill comes down into the rock it stops on, the rock bursts,
// and its prize flies out to centre stage in a burst of light. Everything is the helm's size.
import { decorPackId } from "../../engine/assets";
import { mat4, type Mat4 } from "../../engine/math";
import type { Sprite } from "../../engine/forward";
import type { SpaceInstance } from "../../engine/space";
import type { InstanceOptions, MeshHandle, PackHandle } from "../../engine/world";
import type { ArcadePrize } from "../../../content/arcade";
import { arcadeGame, arcadeWheel, type ArcadeWedge } from "../../shared/arcade";
import { verticalFov } from "../../shared/camera";
import { CONTENT } from "../../shared/content";
import { FIELD_MODELS } from "../../shared/fields";
import { FIXTURES, GLOW_COLORS, GLOW_LEVELS, LAMP_COLORS, LUMEN } from "../../shared/fixtures";
import { add, axisAngle, lookRotation, multiply, normalize, rotate, scale, sub, type Quat, type Vec3 } from "../../shared/flight";
import { linearColor, type Paint } from "../../shared/look";
import { MACHINE_PAINTS } from "../../shared/machine-paint";
import { SOL, toSun } from "../../shared/space";
import { hullRadius } from "../../shared/traffic";
import { boxGeometry, codePack, cylinderGeometry, latheGeometry, mergeGeometries, transformGeometry, type CodeGeometry } from "../view/code-mesh";
import type { SceneContext } from "../scenes/context";
import { currentDisplay } from "../input/display";
import { createGlints } from "./glints";
import type { MiningFx } from "./mining-fx";
import { paintTint, partRoots } from "./ships";

/** What the game window plays this frame (hud/arcade.ts). */
export interface ArcadeShow {
  game: string;
  /** Where the spin is: the attract drift, the wheel turning, the drill at the stopped rock, the rock open. */
  mode: "IDLE" | "SPIN" | "DRILL" | "OPEN";
  /** The wheel's point under the clapper, in turns; it grows through a spin and the wheel turns anticlockwise with it. */
  turn: number;
  /** The lever's pull: 0 at rest, 1 hauled down. */
  lever: number;
  /** The drill's reach from home (0) into the heart of the rock under it (1), and how fast its bit turns (0–1). */
  drill: number;
  whirl: number;
  /** The rock the drill burst (its wedge in arcadeWheel) and seconds since. */
  opened: { wedge: number; age: number } | null;
  /**
   * A reveal a new spin cut short, which the stage takes back as the wheel starts: its rock, seconds since it opened
   * (running on) and seconds since the lever.
   */
  returning: { wedge: number; age: number; since: number } | null;
}

/** The camera the stage draws from, in system coordinates, and the shadowed sphere about its focus. */
export interface ArcadeView { eye: Vec3; rotation: Quat; fovY: number; near: number; focus: Vec3; radius: number }

export interface ArcadeStage {
  /**
   * Places the stage for `show` above `ship` (system position) and returns the view to draw it from; null while its
   * models load, or with no show, when it clears away.
   */
  frame(show: ArcadeShow | null, ship: Readonly<Vec3>, dt: number): ArcadeView | null;
  /** The forward sprites of this frame (the bulbs' halos, the glints, the burst, the reveal's light), inside the exterior's draw. */
  sprites(view: ArcadeView, dt: number): void;
}

/**
 * The machine's layout, metres in its own frame (x right, y up, z toward the eye; the wheel's face in z = 0): it stands
 * `lift` above the ship.
 * - The wheel: wedge faces from the `hub` out to `face`, a chrome `rim` round them, a lit `strip` along each wedge's rim
 *   and a `peg` at each boundary; each rock seated at radius `seat`, as wide as `fill` of its wedge's chord up to `rockMax`,
 *   its prize lodged upright in its face, `lodge.out` of its radius out from its heart at `lodge.size` of it, never under
 *   `lodge.least` (a keepsake `lodge.keepsake`, so it reads at a glance).
 * - The bezel round it, `bulbs.count` bulbs spaced round its face (none behind the crown's drum).
 * - The `crown`'s drum on top: the clapper hangs from it into the pegs' path and the drill's bit rests in it at `drill.home`,
 *   coming down in front of the pegs at `drill.z` and pushing in toward the rock to `drill.clear`, where its barrel clears
 *   the rim; the Jackpot hull turns on show above it at `jackpot`, lit by its own follow spot.
 * - `view` frames the whole machine at rest, `drillView` closer on the crown, `revealView` the machine at the left with
 *   the prize out in the clear to its right at `reveal.at`, flown there over `reveal.fly` while the machine falls
 *   `reveal.shade` into shade. A reveal a new spin cuts short goes back the way it came over `reveal.back`, its rock
 *   growing back round it, and the eye comes back from where it stood over `revealView.back`.
 * - `rush`: a fast wheel's strips burn brighter past `from` turns a second, fully `full` turns faster.
 * - `glow`: a lodged keepsake's own soft light (its tier's hue and a warm white, display terms) and the halo ringing it
 *   (`halo` of its size, `inner` its hole, at `level`, feathered `softness`), so a small dark piece in a narrow wedge
 *   still reads beside the coins.
 */
const STAGE = {
  lift: 1500,
  hub: 8.6, face: 45, rim: 47.6, gap: 0.32, strip: [41.6, 44.2] as const,
  seat: 30, rockMax: 9.2, fill: 0.8, lodge: { out: 0.78, size: 0.62, least: 3.4, keepsake: 6.6 },
  peg: { at: 46.3, radius: 0.55, length: 5 },
  bezel: { inner: 47.8, outer: 56.8, front: 2.4, back: -4.5 },
  bulbs: { count: 46, at: 52.3, radius: 1.1 },
  crown: { at: [0, 57.6, 2.5] as Vec3, radius: 9.6, depth: 13 },
  drill: { z: 6.9, home: 47.4, bit: 5.6, barrel: 12.5, clear: 3.8 },
  clapper: { pivot: [0, 49.8, 2.7] as Vec3 },
  lever: { at: [58, -9, 0.5] as Vec3, length: 18, rest: 0.32, pulled: 1.8 },
  jackpot: { at: [0, 81, 2.5] as Vec3, size: 17, spin: 0.08 },
  view: { eye: [-36, 4, 262] as Vec3, at: [0, 17, 0] as Vec3 },
  drillView: { eye: [-22, 16, 214] as Vec3, at: [0, 21, 0] as Vec3 },
  revealView: { eye: [60, 4, 266] as Vec3, at: [62, 13, 0] as Vec3, seconds: 1.1, back: 0.7 },
  reveal: { at: [112, 15, 40] as Vec3, size: 25, hull: 30, fly: 0.85, spin: 0.3, shade: 0.6, back: 0.5 },
  rush: { from: 0.25, full: 0.7 },
  glow: { hue: 0.16, warm: 0.12, halo: 1.3, inner: 0.78, level: 0.2, softness: 0.45 },
  near: 1,
} as const;

/** The three kinds of what a rock holds, by their glow (fixtures.ts arcade*). */
type Tier = "arcadeCredits" | "arcadeKeepsake" | "arcadeJackpot";
const tierOf = (prize: ArcadePrize): Tier => prize.kind === "CREDITS" ? "arcadeCredits"
  : CONTENT.items[prize.item]?.kind === "HULL" ? "arcadeJackpot" : "arcadeKeepsake";
/** A vein's steady glow (its tier's hue, unit-bright) and the warm crack light the bite adds. */
const VEIN = { steady: 0.5, bite: 2.6 } as const;

/**
 * The wedges' enamel, by what they hold: credits in golds that deepen with the prize (one, two, four or more minutes),
 * a keepsake teal, the Jackpot rose. Neighbours always differ: the wheel alternates credits with the rest.
 */
const enamel = (color: string): Paint => ({ family: "actor", recipe: "enamel", tint: "colour", color });
const WEDGE_PAINTS = {
  credits: [enamel("#F2C766"), enamel("#E3962E"), enamel("#BD5A22")],
  arcadeKeepsake: enamel("#2F8F9D"),
  arcadeJackpot: enamel("#C23A78"),
} as const;
/** Coin gold: a bright gold enamel, which reads as gold in sunlight where a mirror finish would show the black of space. */
const GOLD = enamel("#F5C94F");
/** The bulbs' glass when dark, and the light they give lit (the bezel's chase), as linear colour. */
const BULB_GLASS: Paint = { family: "emissive", color: LAMP_COLORS.warm, level: 0.35 };
const BULB_LIGHT = linearColor(LAMP_COLORS.halogen);
/** A lit bulb's display level, and its halo sprite's radius (m) and share of it. */
const BULB = { level: 10, halo: 3.8, haloShare: 0.85 } as const;
/** A wedge strip's own glow (its paint, dim) and the most the show adds to it. */
const STRIP = { level: 0.7, lit: 5 } as const;

/** A wedge's angle in the wheel's own frame: turn 0 at the top, onward clockwise. */
const wedgeAngle = (turn: number) => Math.PI / 2 - Math.PI * 2 * turn;

const emptyGeometry = (): CodeGeometry => ({ positions: [], normals: [], uvs: [], indices: [] });
/** A flat quad `a b c d` with normal `n`, wound counter-clockwise seen from `n`'s side whichever way the corners run. */
function quad(g: CodeGeometry, a: Readonly<Vec3>, b: Readonly<Vec3>, c: Readonly<Vec3>, d: Readonly<Vec3>, n: Readonly<Vec3>) {
  const base = g.positions.length / 3;
  for (const p of [a, b, c, d]) { g.positions.push(p[0], p[1], p[2]); g.normals.push(n[0], n[1], n[2]); }
  g.uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
  const e1 = sub(b as Vec3, a as Vec3), e2 = sub(c as Vec3, a as Vec3);
  const facing = (e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * n[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[2];
  if (facing >= 0) g.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  else g.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
}

/** An annular sector slab facing +z: radii `r0`–`r1`, angles `a0`–`a1` (counter-clockwise), from `back` to `front` in z, its sides walled. */
function slabGeometry(r0: number, r1: number, a0: number, a1: number, front: number, back: number): CodeGeometry {
  const g = emptyGeometry(), steps = Math.max(1, Math.ceil((a1 - a0) / 0.035));
  const at = (r: number, a: number, z: number): Vec3 => [Math.cos(a) * r, Math.sin(a) * r, z];
  for (let i = 0; i < steps; i++) {
    const a = a0 + (a1 - a0) * i / steps, b = a0 + (a1 - a0) * (i + 1) / steps, m = (a + b) / 2;
    quad(g, at(r0, a, front), at(r1, a, front), at(r1, b, front), at(r0, b, front), [0, 0, 1]);
    quad(g, at(r1, a, front), at(r1, a, back), at(r1, b, back), at(r1, b, front), [Math.cos(m), Math.sin(m), 0]);
    quad(g, at(r0, a, front), at(r0, a, back), at(r0, b, back), at(r0, b, front), [-Math.cos(m), -Math.sin(m), 0]);
  }
  quad(g, at(r0, a0, front), at(r1, a0, front), at(r1, a0, back), at(r0, a0, back), [Math.sin(a0), -Math.cos(a0), 0]);
  quad(g, at(r0, a1, front), at(r1, a1, front), at(r1, a1, back), at(r0, a1, back), [-Math.sin(a1), Math.cos(a1), 0]);
  return g;
}

/** A convex polygon in the xy plane (counter-clockwise) extruded from z0 to z1, its edges walled. */
function prismGeometry(points: readonly (readonly [number, number])[], z0: number, z1: number): CodeGeometry {
  const g = emptyGeometry();
  for (const [z, n] of [[z1, 1], [z0, -1]] as const) {
    const base = g.positions.length / 3;
    for (const [x, y] of points) { g.positions.push(x, y, z); g.normals.push(0, 0, n); g.uvs.push(0, 0); }
    for (let i = 1; i + 1 < points.length; i++) g.indices.push(...(n > 0 ? [base, base + i, base + i + 1] : [base, base + i + 1, base + i]));
  }
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]!, [x1, y1] = points[(i + 1) % points.length]!, l = Math.hypot(x1 - x0, y1 - y0) || 1;
    quad(g, [x0, y0, z1], [x1, y1, z1], [x1, y1, z0], [x0, y0, z0], [(y1 - y0) / l, -(x1 - x0) / l, 0]);
  }
  return g;
}

/** A bar from `a` to `b` in the wheel's plane, `width` across, from `back` to `front` in z. */
function barGeometry(a: readonly [number, number], b: readonly [number, number], width: number, front: number, back: number): CodeGeometry {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), nx = -dy / l * width / 2, ny = dx / l * width / 2;
  return prismGeometry([[a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny], [a[0] + nx, a[1] + ny]], back, front);
}

/** Turns a +y-axis part to lie along +z (toward the eye), then moves it to `at`. */
const facing = (g: CodeGeometry, at: Readonly<Vec3>) =>
  transformGeometry(g, mat4.compose(mat4.create(), at, axisAngle([1, 0, 0], Math.PI / 2), [1, 1, 1]));
const moved = (g: CodeGeometry, at: Readonly<Vec3>) => transformGeometry(g, mat4.compose(mat4.create(), at, [0, 0, 0, 1], [1, 1, 1]));
/** A dome of `radius` and `height` on the xz plane about +y, turned in `bands` facets from its foot to its crown. */
function domeGeometry(radius: number, height: number, bands: number, segments: number): CodeGeometry {
  const profile: [number, number][] = [];
  for (let i = 0; i <= bands; i++) {
    const a = (i / bands) * Math.PI / 2;
    profile.push([Math.sin(a) * radius, Math.cos(a) * height]);
  }
  return latheGeometry([[0, height], ...profile.slice(1)], segments);
}
/** A ball of `radius` about the origin. */
function ballGeometry(radius: number, bands: number, segments: number): CodeGeometry {
  const profile: [number, number][] = [];
  for (let i = 0; i <= bands; i++) {
    const a = (i / bands) * Math.PI;
    profile.push([Math.sin(a) * radius, Math.cos(a) * radius]);
  }
  return latheGeometry(profile, segments);
}

/** Each wedge's boundary angle's half gap, as an angle at radius `r`, never more than a fifth of the wedge. */
const halfGap = (r: number, span: number) => Math.min(STAGE.gap / r, span * Math.PI * 2 * 0.2);

/**
 * The wheel for `wedges`: the rotor (the hub's boss, the chrome rim, a rib and a peg at each boundary, the backing disc),
 * and each wedge's face and lit strip as a root of its own (`wedge:<index>`), whose strip the show lights.
 */
function wheelPack(game: string, wedges: readonly ArcadeWedge[], prizes: readonly ArcadePrize[]) {
  const ribs: CodeGeometry[] = [], pegs: CodeGeometry[] = [];
  const credits = [...new Set(prizes.flatMap(prize => prize.kind === "CREDITS" ? [prize.minutes] : []))].sort((a, b) => a - b);
  const faces = wedges.map((wedge, index) => {
    const a = wedgeAngle(wedge.start), b = wedgeAngle(wedge.start + wedge.span), c = Math.cos(a), s = Math.sin(a);
    const prize = prizes[wedge.prize]!, tier = tierOf(prize);
    const paint = prize.kind === "CREDITS" ? WEDGE_PAINTS.credits[Math.min(2, credits.indexOf(prize.minutes))]! : WEDGE_PAINTS[tier as "arcadeKeepsake" | "arcadeJackpot"];
    ribs.push(barGeometry([c * STAGE.hub, s * STAGE.hub], [c * STAGE.face, s * STAGE.face], 0.75, 0.75, -1.2));
    pegs.push(facing(cylinderGeometry(STAGE.peg.radius, STAGE.peg.radius, STAGE.peg.length, 10), [c * STAGE.peg.at, s * STAGE.peg.at, STAGE.peg.length / 2]));
    pegs.push(facing(domeGeometry(STAGE.peg.radius * 1.5, STAGE.peg.radius * 1.2, 3, 12), [c * STAGE.peg.at, s * STAGE.peg.at, STAGE.peg.length]));
    const span = a - b, hg = halfGap(STAGE.strip[0], wedge.span);
    return [
      { name: `wedge:${index}`, meshes: [
        { name: "face", paint, geometry: slabGeometry(STAGE.hub, STAGE.face, b + halfGap(STAGE.hub * 2, wedge.span), a - halfGap(STAGE.hub * 2, wedge.span), 0, -1.4) },
      ] },
      { name: `strip:${index}`, meshes: [
        { name: "strip", paint: { family: "emissive", color: GLOW_COLORS[tier], level: STRIP.level } satisfies Paint,
          geometry: slabGeometry(STAGE.strip[0], STAGE.strip[1], b + hg * 1.6, b + span - hg * 1.6, 0.35, -0.2) },
      ] },
    ];
  }).flat();
  const rim = facing(latheGeometry([[STAGE.face - 0.2, 1.1], [STAGE.rim - 0.6, 1.1], [STAGE.rim, 0.5], [STAGE.rim, -1.8], [STAGE.face - 0.2, -1.8], [STAGE.face - 0.2, 1.1]], 96), [0, 0, 0]);
  const back = facing(latheGeometry([[0, -1.4], [STAGE.face, -1.4], [STAGE.face, -3], [0, -3]], 64), [0, 0, 0]);
  const boss = facing(latheGeometry([[0, 3.6], [3.4, 3.6], [5.6, 3.1], [7.6, 2.1], [8.6, 0.8], [8.6, -1.2]], 48), [0, 0, 0]);
  const cap = facing(latheGeometry([[0, 5.6], [1.6, 5.4], [2.6, 4.8], [3.1, 3.9], [3.1, 3.3]], 32), [0, 0, 0]);
  const collar = facing(latheGeometry([[8.4, 1.0], [9.3, 1.0], [9.3, -0.6]], 48), [0, 0, 0]);
  return codePack(`arcade-wheel:${game}`, [
    { name: "rotor", meshes: [
      { name: "boss", paint: MACHINE_PAINTS.ochre, geometry: boss },
      { name: "chrome", paint: MACHINE_PAINTS.chrome, geometry: mergeGeometries([cap, rim, collar, ...ribs, ...pegs]) },
      { name: "back", paint: MACHINE_PAINTS.graphite, geometry: back },
    ] },
    ...faces,
  ]);
}

/** The bulbs' angles round the bezel (radians, the wheel's frame): evenly spaced, none behind the crown's drum. */
const BULB_ANGLES = Array.from({ length: STAGE.bulbs.count }, (_, i) => wedgeAngle(i / STAGE.bulbs.count))
  .filter(a => !(Math.sin(a) > 0 && Math.abs(Math.cos(a) * STAGE.bulbs.at) < STAGE.crown.radius + 1.6));

/**
 * The machine's fixed parts and moving ones: the bezel, a bulb, the crown (drum, the Jackpot's pedestal), the drill's
 * barrel and bit, the clapper, the lever and its pivot, a rock's seat, and the coin stacks for credits.
 */
function rigPack() {
  const { inner, outer, front, back } = STAGE.bezel;
  const bezel = facing(latheGeometry([[inner - 0.5, front - 1], [inner + 0.4, front], [outer - 0.9, front], [outer, front - 1],
    [outer, back + 1], [outer - 0.9, back], [inner + 0.4, back], [inner - 0.5, back + 1], [inner - 0.5, front - 1]], 128), [0, 0, 0]);
  const trims = mergeGeometries([
    facing(latheGeometry([[inner + 0.8, front + 0.35], [inner + 1.9, front + 0.35], [inner + 1.9, front], [inner + 0.8, front], [inner + 0.8, front + 0.35]], 128), [0, 0, 0]),
    facing(latheGeometry([[outer - 2.1, front + 0.35], [outer - 1.1, front + 0.35], [outer - 1.1, front], [outer - 2.1, front], [outer - 2.1, front + 0.35]], 128), [0, 0, 0]),
  ]);
  const sockets = mergeGeometries(BULB_ANGLES.map(a => facing(latheGeometry([[STAGE.bulbs.radius * 0.95, 0.45], [STAGE.bulbs.radius * 1.4, 0.45], [STAGE.bulbs.radius * 1.55, 0.1], [STAGE.bulbs.radius * 1.55, 0]], 16),
    [Math.cos(a) * STAGE.bulbs.at, Math.sin(a) * STAGE.bulbs.at, front])));
  const bulb = facing(domeGeometry(STAGE.bulbs.radius, STAGE.bulbs.radius * 1.05, 4, 16), [0, 0, 0.35]);

  // The crown: a drum lying along z on the bezel's top, ochre-banded, its face plate and lens toward the eye.
  const { at: c, radius: cr, depth: cd } = STAGE.crown;
  const drum = facing(latheGeometry([[0, cd / 2], [cr - 0.8, cd / 2], [cr, cd / 2 - 0.8], [cr, -cd / 2 + 0.8], [cr - 0.8, -cd / 2], [0, -cd / 2]], 48), c);
  const bands = mergeGeometries([cd / 2 - 2.4, -cd / 2 + 2.4].map(z => facing(latheGeometry([[cr + 0.3, 0.7], [cr + 0.3, -0.7], [cr - 0.2, -0.7]], 48), [c[0], c[1], c[2] + z])));
  const plate = facing(latheGeometry([[0, 0.45], [cr - 2.4, 0.45], [cr - 1.8, 0], [cr - 1.8, -0.2]], 48), [c[0], c[1], c[2] + cd / 2]);
  const lens = facing(domeGeometry(3.1, 1.1, 3, 32), [c[0], c[1] + 1.2, c[2] + cd / 2 + 0.4]);
  const lensRim = facing(latheGeometry([[3, 0.7], [3.9, 0.7], [4.3, 0.2], [4.3, 0]], 32), [c[0], c[1] + 1.2, c[2] + cd / 2 + 0.4]);
  const top = c[1] + cr;
  const pedestal = moved(latheGeometry([[0, 2.6], [3.2, 2.6], [3.8, 2.1], [2.4, 1.4], [2.1, 0], [2.1, -1.4]], 32), [c[0], top, c[2]]);
  const halo = moved(latheGeometry([[3.3, 2.75], [4.3, 2.75], [4.3, 2.35]], 48), [c[0], top, c[2]]);

  // The drill, its origin at the bit's tip: a chalk barrel on a chrome chuck, ochre-banded, and the fluted bit below it.
  const { bit: bl, barrel: brl } = STAGE.drill;
  const barrel = moved(latheGeometry([[0, brl], [2.3, brl], [2.3, 0], [0, 0]], 24), [0, bl + 1.4, 0]);
  const drillBands = mergeGeometries([1.2, 3.4].map(y => moved(latheGeometry([[2.55, 0.6], [2.55, -0.6], [2.2, -0.6]], 24), [0, bl + 1.4 + y, 0])));
  const chuck = moved(latheGeometry([[2.3, 1.4], [2.3, 0.9], [1.6, 0], [1.1, 0]], 24), [0, bl, 0]);
  const bit = latheGeometry([[0, bl], [1.5, bl], [1.75, bl - 0.8], [1.25, bl * 0.35], [0.5, bl * 0.12], [0, 0]], 7);

  // The clapper: a terracotta pointer hung from a chrome hinge, its tip down in the pegs' path.
  const clapper = prismGeometry([[-2.3, 0.8], [-2.3, -2.9], [0, -8.4], [2.3, -2.9], [2.3, 0.8]], -0.6, 0.6);
  const hinge = facing(cylinderGeometry(0.95, 0.95, 2.4, 16), [0, 0, 0]);

  // The lever: a chrome rod and terracotta knob swinging about a graphite boss bolted to the bezel's side.
  const { length: ll } = STAGE.lever;
  const rod = moved(cylinderGeometry(0.85, 0.85, ll, 14), [0, ll / 2, 0]);
  const knob = moved(ballGeometry(3.2, 8, 24), [0, ll + 2.2, 0]);
  const boss = facing(latheGeometry([[0, 2.6], [2.4, 2.6], [3, 1.8], [3, -2], [0, -2]], 24), [0, 0, 0]);
  const bracket = barGeometry([STAGE.bezel.outer - 2 - STAGE.lever.at[0], 0], [0, 0], 4, 1.4, -3);

  // A rock's seat: an enamel cup ring the rock sits in, unit radius.
  const seat = facing(latheGeometry([[0.86, 0.22], [1.0, 0.22], [1.06, 0.1], [1.06, -0.25], [0.86, -0.25]], 32), [0, 0, 0]);

  // Credits: a coin with a raised rim, and a fan of them, 3, 6 or 10 by the prize's size, their faces to the eye.
  const coin = (at: Readonly<Vec3>, tipX: number, tipY: number) => transformGeometry(
    latheGeometry([[0, 0.22], [1.95, 0.22], [2.05, 0.34], [2.55, 0.34], [2.72, 0.18], [2.72, -0.18], [2.55, -0.34], [2.05, -0.34], [1.95, -0.22], [0, -0.22]], 36),
    mat4.compose(mat4.create(), at, multiply(multiply(axisAngle([0, 1, 0], tipY), axisAngle([1, 0, 0], tipX)), axisAngle([1, 0, 0], Math.PI / 2)), [1, 1, 1]));
  // A neat fan: the coins side by side, each overlapping the next, the middle one foremost; ten make two rows.
  const fan = (n: number, y: number, z: number) => Array.from({ length: n }, (_, i) => {
    const x = (i - (n - 1) / 2) * 2.7;
    return coin([x, y - 0.06 * x * x, z - 0.05 * x * x + i * 0.02], 0.12, -x * 0.06);
  });
  const stacks: Record<number, CodeGeometry[]> = { 3: fan(3, 0, 0), 6: fan(6, 0, 0), 10: [...fan(6, 2.4, 0), ...fan(4, -1.8, 1.2)] };

  return codePack("arcade-rig", [
    { name: "bezel", meshes: [
      { name: "bezel", paint: { family: "actor", recipe: "enamel", ramp: "crimson", range: [0.28, 0.62] }, geometry: bezel },
      { name: "trims", paint: MACHINE_PAINTS.ochre, geometry: trims },
      { name: "sockets", paint: MACHINE_PAINTS.chrome, geometry: sockets },
    ] },
    { name: "bulb", meshes: [{ name: "bulb", paint: BULB_GLASS, geometry: bulb }] },
    { name: "crown", meshes: [
      { name: "drum", paint: MACHINE_PAINTS.chalk, geometry: drum },
      { name: "bands", paint: MACHINE_PAINTS.ochre, geometry: bands },
      { name: "plate", paint: MACHINE_PAINTS.graphite, geometry: plate },
      { name: "lens", paint: MACHINE_PAINTS.visor, geometry: lens },
      { name: "chrome", paint: MACHINE_PAINTS.chrome, geometry: mergeGeometries([lensRim, pedestal]) },
      { name: "halo", paint: { family: "emissive", color: GLOW_COLORS.arcadeJackpot, level: GLOW_LEVELS.arcadeJackpot } satisfies Paint, geometry: halo },
    ] },
    { name: "drill", meshes: [
      { name: "barrel", paint: MACHINE_PAINTS.chalk, geometry: barrel },
      { name: "bands", paint: MACHINE_PAINTS.ochre, geometry: drillBands },
      { name: "chuck", paint: MACHINE_PAINTS.chrome, geometry: chuck },
    ] },
    { name: "bit", meshes: [{ name: "bit", paint: MACHINE_PAINTS.chrome, geometry: bit }] },
    { name: "clapper", meshes: [
      { name: "flap", paint: MACHINE_PAINTS.terracotta, geometry: clapper },
      { name: "hinge", paint: MACHINE_PAINTS.chrome, geometry: hinge },
    ] },
    { name: "lever", meshes: [
      { name: "rod", paint: MACHINE_PAINTS.chrome, geometry: rod },
      { name: "knob", paint: MACHINE_PAINTS.terracotta, geometry: knob },
    ] },
    { name: "lever-pivot", meshes: [{ name: "pivot", paint: MACHINE_PAINTS.graphite, geometry: mergeGeometries([boss, bracket]) }] },
    { name: "seat", meshes: [{ name: "seat", paint: MACHINE_PAINTS.chalk, geometry: seat }] },
    ...[3, 6, 10].map(n => ({ name: `coins:${n}`, meshes: [{ name: "coins", paint: GOLD, geometry: mergeGeometries(stacks[n]!) }] })),
    // The won prize's follow spot: a speck of its glowing face carrying the catalogue lamp's light every way.
    { name: "spot", meshes: [{
      name: "lamp", paint: { family: "emissive", color: LAMP_COLORS[FIXTURES.ARCADE_PRIZE_SPOT.color], level: FIXTURES.ARCADE_PRIZE_SPOT.face },
      geometry: boxGeometry([0.002, 0.002, 0.002]),
      lights: [{ position: [0, 0, 0], axis: [0, 0, 0], radius: 1.5, normal: [0, 0, 0], wrap: 1, power: FIXTURES.ARCADE_PRIZE_SPOT.lumens * LUMEN }],
    }] },
  ]);
}

/** Meshes placed together under one placement, each copy with its own matrix inside it. */
interface Part { items: SpaceInstance[]; meshes: readonly MeshHandle[]; local: Mat4 | null }
/** One rock and what it holds, round the wheel: its wedge's face, its seat, and the prize lodged in it (the Jackpot's is on the crown). */
interface Rock {
  wedge: ArcadeWedge; tier: Tier; radius: number; hue: Vec3;
  face: Part; strip: Part; rock: Part; seat: Part; token: Part | null; tokenSize: number; turn: Quat;
}

/** The union bounds of `meshes` (their own frames): centre and bounding radius. */
function boundsOf(meshes: readonly MeshHandle[]): { centre: Vec3; radius: number } {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k]!, mesh.boundsMin[k]!);
    hi[k] = Math.max(hi[k]!, mesh.boundsMax[k]!);
  }
  return { centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2], radius: Math.max(1e-3, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2) };
}

const ease = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
const lerp3 = (a: Readonly<Vec3>, b: Readonly<Vec3>, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Where `turn` puts `x`, wrapped to −0.5…0.5 turns: a point's offset from the clapper. */
const offset = (x: number) => (((x % 1) + 1.5) % 1) - 0.5;

/** The clapper's spring (radians, seconds): its stiffness and damping once a peg lets it go, and how far a peg pushes it. */
const FLAP = { stiffness: 260, damping: 9, push: 0.62, contact: 2.4 } as const;
/** Where the won prize's follow spot stands from it (m, the stage's frame): up and off the eye's right shoulder. */
const SPOT: Vec3 = [11, 9, 13];

/**
 * A reveal as the stage draws it: the opened rock's, or one a new spin cut short on its way back. `age` is
 * seconds since the rock opened (what turns and sparkles by); `out` how far out it stands, as seconds of the way out
 * (what flies, shades and swells by); `gone` how far back it has gone, 0 to 1 (its rock and the machine's own show return by it).
 */
interface Reveal { wedge: number; age: number; out: number; gone: number }

/**
 * The eye and where it looks: the whole machine at rest and spinning, a little closer on the crown while the drill bites
 * (`drill`), then back to the whole machine with the prize at centre stage before it, `open` seconds after its rock burst.
 */
function eyeAt(mode: ArcadeShow["mode"], drill: number, open: number): [eye: Vec3, look: Vec3] {
  const toDrill = mode === "DRILL" ? ease(Math.min(1, drill * 1.6)) : mode === "OPEN" ? 1 - ease(open / STAGE.revealView.seconds) : 0;
  const toReveal = mode === "OPEN" ? ease(open / STAGE.revealView.seconds) * (1 - toDrill) : 0;
  return [lerp3(lerp3(STAGE.view.eye, STAGE.drillView.eye, toDrill), STAGE.revealView.eye, toReveal),
    lerp3(lerp3(STAGE.view.at, STAGE.drillView.at, toDrill), STAGE.revealView.at, toReveal)];
}

export function createArcadeStage(ctx: SceneContext, fx: MiningFx): ArcadeStage {
  const space = ctx.renderer.space, world = ctx.renderer.world;
  const rig = world.addPack(rigPack());
  /** Each game's wheel pack, built the first time it is played. */
  const wheels = new Map<string, PackHandle>();
  /** The packs a game draws from, loaded once (held for good, as the helm's are). */
  const loads = new Map<string, Promise<ReadonlyMap<string, ReadonlyMap<string, readonly MeshHandle[]>>>>();
  let built: {
    game: string; rocks: Rock[]; rotor: Part; bezel: Part; bulbs: Part[]; crown: Part; drill: Part; bit: Part; clapper: Part;
    lever: Part; pivot: Part; spot: Part; jackpotSpot: Part; jackpot: { part: Part; size: number; wedge: number } | null;
  } | null = null;
  let ready: { game: string; packs: ReadonlyMap<string, ReadonlyMap<string, readonly MeshHandle[]>> } | null = null;
  /** The stage's frame in the system: its origin, and the turn from its own axes to the system's. */
  let origin: Vec3 = [0, 0, 0], basis: Quat = [0, 0, 0, 1];
  /** The turn about the stage's up that shows a won prize's face to the eye and the sun together. */
  let showYaw = 0;
  let burst: number | null = null, seconds = 0;
  /** The clapper's angle and swing, and the last turn it saw. */
  let flap = 0, swing = 0;
  /** The wheel's turn last frame, for its speed (turns a second), which brightens the strips. */
  let lastTurn: number | null = null;
  /** This frame's lit bulbs (system positions, colour), the prizes' glints, and the reveal's light about the prize. */
  const halos: { at: Vec3; color: Vec3 }[] = [];
  const glinting: { at: Vec3; radius: number; id: string; tier: Tier }[] = [];
  /** This frame's lodged keepsakes' halos: where (system), how wide (m) and in what hue. */
  const rims: { at: Vec3; radius: number; hue: Vec3 }[] = [];
  /** The reveal's light about the prize: how far it has swelled in, its opening flash, and its rays' turn. */
  let shine: { at: Vec3; hue: Vec3; swell: number; flash: number; turn: number } | null = null;
  const glints = createGlints(ctx);
  const sprite = (): Sprite => ({ center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 1], shape: "disc", blend: "add", softness: 1 });
  const pool: Sprite[] = [];

  function load(game: string) {
    let known = loads.get(game);
    if (known) return known;
    const def = arcadeGame(game)!;
    const ids = new Set<string>(["space-rocks", "ship"]);
    for (const prize of def.prizes) if (prize.kind === "ITEM") {
      const item = CONTENT.items[prize.item];
      if (item?.kind === "DECOR" && item.model.startsWith("decor:")) ids.add(decorPackId(item.model));
    }
    known = Promise.all([...ids].map(id => ctx.pack(id).then(loaded => [id, loaded.handle.roots] as const))).then(entries => new Map(entries));
    loads.set(game, known);
    void known.then(packs => { ready = { game, packs }; }, error => console.error("arcade: stage models failed", error));
    return known;
  }

  const place = (meshes: readonly MeshHandle[], options: InstanceOptions = {}, local: Mat4 | null = null): Part => ({
    meshes, local,
    items: meshes.flatMap(mesh => (mesh.source.instances ?? [null]).map(copy => {
      const inner = copy ? mat4.multiply(mat4.create(), local ?? mat4.create(), new Float32Array(copy)) : local;
      return space.place(mesh, { position: origin, rotation: basis }, options, inner ? new Float32Array(inner) : null);
    })),
  });
  /** Moves `part` to `at` in the stage's frame, turned `rotation` and scaled `size`. */
  function move(part: Part, at: Readonly<Vec3>, rotation: Readonly<Quat> = [0, 0, 0, 1], size = 1) {
    const placement = { position: add(origin, rotate(basis, at)), rotation: multiply(basis, rotation), scale: size };
    for (const item of part.items) space.move(item, placement);
  }
  const show = (part: Part, on: boolean) => { for (const item of part.items) world.setVisible(item.instance, on); };
  const remove = (part: Part) => { for (const item of part.items) space.remove(item); };
  const system = (at: Readonly<Vec3>) => add(origin, rotate(basis, at));
  /** Lights `part`'s meshes named `name` (all, without one) with `color` (linear, display terms). */
  function light(part: Part, color: Readonly<Vec3>, name?: string) {
    for (const item of part.items) {
      if (name && item.instance.mesh.name !== name) continue;
      item.instance.glow.set(color);
      world.touch(item.instance);
    }
  }
  function veins(part: Part, hue: Readonly<Vec3>, vein: number, warm: number) {
    for (const item of part.items) {
      const mineral = item.instance.mesh.source.extras?.mineral === true ? vein : 0;
      item.instance.glow[0] = hue[0] * mineral + warm * 1.2;
      item.instance.glow[1] = hue[1] * mineral + warm * 0.55;
      item.instance.glow[2] = hue[2] * mineral + warm * 0.22;
      world.touch(item.instance);
    }
  }

  /**
   * A prize's model, fitted to radius 1 about its own centre (`fit`, its scale): the decor piece, the hull (by its own
   * radius about its origin, shown three-quarters from the bow) or a coin stack.
   */
  function tokenOf(prize: ArcadePrize, packs: ReadonlyMap<string, ReadonlyMap<string, readonly MeshHandle[]>>): { part: Part; fit: number } {
    const item = prize.kind === "ITEM" ? CONTENT.items[prize.item] : undefined;
    if (item?.kind === "HULL") {
      const turn = multiply(axisAngle([1, 0, 0], 0.22), axisAngle([0, 1, 0], 2.4)), tint = paintTint(item.hull);
      const part = place(partRoots(item.hull).flatMap(root => packs.get("ship")?.get(root) ?? []), { castsShadow: true }, mat4.compose(mat4.create(), [0, 0, 0], turn, [1, 1, 1]));
      // Only scheme-painted parts take the hull's colours, as ships.ts paints them.
      for (const placed of part.items) if (placed.instance.mesh.paint.tint?.startsWith("scheme")) {
        placed.instance.tint.set(tint);
        world.touch(placed.instance);
      }
      return { part, fit: 1 / hullRadius(item.hull) };
    }
    const meshes = prize.kind === "CREDITS" ? rig.roots.get(`coins:${prize.minutes >= 4 ? 10 : prize.minutes >= 2 ? 6 : 3}`)!
      : item?.kind === "DECOR" ? packs.get(decorPackId(item.model))?.get(item.model) ?? [] : [];
    const { centre, radius } = boundsOf(meshes);
    return { part: place(meshes, { castsShadow: true }, mat4.compose(mat4.create(), scale(centre, -1), [0, 0, 0, 1], [1, 1, 1])), fit: 1 / radius };
  }

  function build(game: string, packs: ReadonlyMap<string, ReadonlyMap<string, readonly MeshHandle[]>>) {
    const def = arcadeGame(game)!, wedges = arcadeWheel(def);
    let wheelPackHandle = wheels.get(game);
    if (!wheelPackHandle) wheels.set(game, wheelPackHandle = world.addPack(wheelPack(game, wedges, def.prizes)));
    const rockRoots = packs.get("space-rocks")!;
    let jackpot: { part: Part; size: number; wedge: number } | null = null;
    const rocks = wedges.map((wedge, index): Rock => {
      const prize = def.prizes[wedge.prize]!, tier = tierOf(prize);
      const radius = Math.min(STAGE.rockMax, STAGE.fill * STAGE.seat * Math.sin(Math.PI * wedge.span));
      const sizes = radius >= 7 ? FIELD_MODELS.rocks.large : radius >= 3 ? FIELD_MODELS.rocks.medium : FIELD_MODELS.rocks.small;
      const model = sizes[index % sizes.length]!;
      const rock = place(rockRoots.get(`${model}:ore`) ?? rockRoots.get(model) ?? [], { castsShadow: true });
      const face = place(wheelPackHandle.roots.get(`wedge:${index}`)!, { castsShadow: true });
      const strip = place(wheelPackHandle.roots.get(`strip:${index}`)!, {});
      const seat = place(rig.roots.get("seat")!, { castsShadow: true });
      const hue = linearColor(GLOW_COLORS[tier]);
      const { part, fit } = tokenOf(prize, packs);
      if (tier === "arcadeJackpot") jackpot ??= { part, size: fit, wedge: index };
      const token = tier === "arcadeJackpot" ? null : part;
      return { wedge, tier, radius, hue, face, strip, rock, seat, token, tokenSize: fit, turn: axisAngle(normalize([Math.sin(index * 2.3), Math.cos(index * 1.7), 0.6]), index * 1.9) };
    });
    const opts = { castsShadow: true };
    built = {
      game, rocks, jackpot,
      rotor: place(wheelPackHandle.roots.get("rotor")!, opts),
      bezel: place(rig.roots.get("bezel")!, opts),
      bulbs: BULB_ANGLES.map(() => place(rig.roots.get("bulb")!, {})),
      crown: place(rig.roots.get("crown")!, opts),
      drill: place(rig.roots.get("drill")!, opts),
      bit: place(rig.roots.get("bit")!, opts),
      clapper: place(rig.roots.get("clapper")!, opts),
      lever: place(rig.roots.get("lever")!, opts),
      pivot: place(rig.roots.get("lever-pivot")!, opts),
      spot: place(rig.roots.get("spot")!, {}),
      jackpotSpot: place(rig.roots.get("spot")!, {}),
    };
  }

  function clear() {
    if (!built) return;
    for (const rock of built.rocks) for (const part of [rock.face, rock.strip, rock.rock, rock.seat, rock.token]) if (part) remove(part);
    if (built.jackpot) remove(built.jackpot.part);
    for (const part of [built.rotor, built.bezel, ...built.bulbs, built.crown, built.drill, built.bit, built.clapper, built.lever, built.pivot, built.spot, built.jackpotSpot]) remove(part);
    lastTurn = null;
    rims.length = 0;
    built = null;
    burst = null;
    shine = null;
    halos.length = 0;
    glinting.length = 0;
  }

  /** Where the stage stands and which way it faces: above the ship, the eye looking away from the sun with it over the right shoulder. */
  function settle(ship: Readonly<Vec3>) {
    const up: Vec3 = [0, 1, 0], sun = toSun(SOL, ship);
    const flat = normalize(sub(sun, scale(up, sun[1])));
    const look = rotate(axisAngle(up, -0.95), scale(flat, -1));
    origin = add(ship as Vec3, scale(up, STAGE.lift));
    // The stage's +z faces the eye, its +x to the eye's right.
    basis = lookRotation(scale(look, -1), up);
    // A won prize turns to face between the reveal's eye and the sun, so its face is lit as it is shown.
    const sunHere = rotate([-basis[0], -basis[1], -basis[2], basis[3]], sun);
    const toEye = normalize(sub(STAGE.revealView.eye, STAGE.reveal.at));
    showYaw = Math.atan2(sunHere[0] + toEye[0], sunHere[2] + toEye[2]);
  }

  /**
   * The bezel's chase, each bulb's brightness (0–1): at rest a slow run round the ring; spinning, the lights run with the
   * wheel and slow as it slows; stopped, they blink in alternation.
   */
  function chaseLevel(index: number, angle: number, show: ArcadeShow): number {
    const at = (Math.PI / 2 - angle) / (Math.PI * 2);
    if (show.mode === "SPIN") return 0.08 + 0.92 * (0.5 + 0.5 * Math.cos(Math.PI * 2 * 9 * (at - show.turn))) ** 6;
    if (show.mode === "DRILL") return (index + Math.floor(seconds * 5)) % 2 ? 1 : 0.08;
    return 0.06 + 0.94 * (0.5 + 0.5 * Math.cos(Math.PI * 2 * (5 * at - seconds * 0.35))) ** 8;
  }
  /** A reveal's show on the bezel, `age` seconds after the rock opened, in the prize's hue: the bulbs flash, then sparkle round. */
  function revealLevel(angle: number, age: number): number {
    if (age < 1.4) return Math.floor(age * 7) % 2 ? 0.15 : 1;
    return 0.1 + 0.9 * (0.5 + 0.5 * Math.cos(Math.PI * 2 * (6 * (Math.PI / 2 - angle) / (Math.PI * 2) - age * 0.8))) ** 4;
  }

  return {
    frame(next, ship, dt) {
      if (!next) { clear(); return null; }
      seconds += dt;
      if (built && built.game !== next.game) clear();
      if (!built) {
        void load(next.game);
        if (ready?.game !== next.game) return null;
        settle(ship);
        build(next.game, ready.packs);
      }
      const stage = built!;
      const wheelTurn = axisAngle([0, 0, 1], Math.PI * 2 * next.turn);
      move(stage.rotor, [0, 0, 0], wheelTurn);
      move(stage.bezel, [0, 0, 0]);
      move(stage.crown, [0, 0, 0]);
      move(stage.pivot, STAGE.lever.at);
      const lever = STAGE.lever.rest + (STAGE.lever.pulled - STAGE.lever.rest) * next.lever;
      move(stage.lever, STAGE.lever.at, axisAngle([0, 0, 1], -lever));

      const opened = next.opened, returning = next.returning;
      // A reveal a new spin cut short goes back the way it came, from as far out as the lever caught it.
      const reveal: Reveal | null = opened ? { wedge: opened.wedge, age: opened.age, out: opened.age, gone: 0 }
        : returning && returning.since < STAGE.reveal.back ? {
          wedge: returning.wedge, age: returning.age,
          out: Math.min(returning.age - returning.since, STAGE.reveal.fly) * (1 - returning.since / STAGE.reveal.back),
          gone: ease(returning.since / STAGE.reveal.back),
        } : null;
      const won = reveal ? stage.rocks[reveal.wedge]! : null;
      const underIndex = stage.rocks.findIndex(rock => Math.abs(offset(rock.wedge.start + rock.wedge.span / 2 - next.turn)) < rock.wedge.span / 2);

      // The clapper: a peg coming up under it from the left pushes its tip over to the right; let go, it springs back past
      // the middle and settles.
      let contact = 0;
      for (const rock of stage.rocks) {
        const arc = offset(rock.wedge.start - next.turn) * Math.PI * 2 * STAGE.peg.at;
        if (arc > 0 && arc < FLAP.contact) contact = Math.max(contact, (1 - arc / FLAP.contact) * FLAP.push);
      }
      if (flap <= contact) { flap = contact; swing = 0; }
      else {
        const step = Math.min(dt, 1 / 30);
        swing += (-FLAP.stiffness * flap - FLAP.damping * swing) * step;
        flap = Math.max(contact, flap + swing * step);
      }
      move(stage.clapper, STAGE.clapper.pivot, axisAngle([0, 0, 1], -flap));

      // The drill comes straight down in front of the pegs, then pushes in toward the rock's heart and bites; it comes
      // home from the rock it opened, whatever a new spin has since brought under it.
      const target = stage.rocks[(opened ?? returning)?.wedge ?? underIndex] ?? stage.rocks[0]!, d = STAGE.drill;
      const above = STAGE.seat + target.radius * 0.8 + 1.5, heart = STAGE.seat + target.radius * 0.3;
      const reach = Math.min(1, next.drill), down = ease(reach / 0.6), inward = ease((reach - 0.6) / 0.4);
      const tip: Vec3 = [0, d.home + (above - d.home) * down + (heart - above) * inward, d.z + (Math.max(d.clear, target.radius * 0.35) - d.z) * inward];
      const shudder = next.mode === "DRILL" && next.drill > 0.65 ? 0.18 : 0;
      tip[0] += Math.sin(seconds * 83) * shudder;
      move(stage.drill, tip);
      move(stage.bit, tip, axisAngle([0, 1, 0], seconds * 34 * next.whirl));

      show(stage.spot, false);
      show(stage.jackpotSpot, false);
      // A fast wheel's strips burn brighter with the speed.
      const speed = lastTurn === null || dt <= 0 ? 0 : Math.abs(next.turn - lastTurn) / dt;
      lastTurn = next.turn;
      const rush = Math.min(1, Math.max(0, speed - STAGE.rush.from) / STAGE.rush.full);
      // Once a rock is open the machine falls back into shade, so the prize at centre stage and its light stand out.
      const shade = reveal ? 1 - STAGE.reveal.shade * ease(reveal.out / 0.6) : 1;
      // The bulbs: the chase, and over it a reveal's show in the prize's hue for as far as the reveal still stands.
      halos.length = 0;
      const stands = reveal ? 1 - reveal.gone : 0, bulbHue = won ? lerp3(BULB_LIGHT, normalize(won.hue), stands) : BULB_LIGHT;
      stage.bulbs.forEach((bulb, index) => {
        const angle = BULB_ANGLES[index]!, at: Vec3 = [Math.cos(angle) * STAGE.bulbs.at, Math.sin(angle) * STAGE.bulbs.at, STAGE.bezel.front + 0.35];
        move(bulb, at);
        const chase = chaseLevel(index, angle, next), level = reveal ? chase + (revealLevel(angle, reveal.age) - chase) * stands : chase;
        light(bulb, scale(bulbHue, level * BULB.level));
        if (level > 0.2) halos.push({ at: system(add(at, [0, 0, 1])), color: scale(bulbHue, level) });
      });

      // The wedges, their rocks and the prizes lodged in them.
      glinting.length = 0;
      rims.length = 0;
      shine = null;
      for (const [index, rock] of stage.rocks.entries()) {
        const centre = rock.wedge.start + rock.wedge.span / 2, a = wedgeAngle(centre - next.turn);
        const at: Vec3 = [Math.cos(a) * STAGE.seat, Math.sin(a) * STAGE.seat, 0];
        const revealed = reveal?.wedge === index ? reveal : null, isUnder = underIndex === index;
        move(rock.face, [0, 0, 0], wheelTurn);
        move(rock.strip, [0, 0, 0], wheelTurn);
        // Its strip lights as it passes the clapper, pulses when the wheel stops on it and blazes while its reveal stands.
        const pulse = next.mode === "DRILL" && isUnder ? 0.55 + 0.45 * Math.sin(seconds * 14) : 0;
        const lit = next.mode === "SPIN" ? Math.max(isUnder ? 0.6 : 0, 0.5 * rush) : pulse;
        const strip = revealed ? lit + (1 - lit) * stands : lit;
        light(rock.strip, scale(rock.hue, strip * STRIP.lit));

        // The rock under a biting drill shakes and glows hot through its cracks before it bursts.
        const biting = isUnder && next.mode === "DRILL" ? Math.max(0, (next.drill - 0.7) / 0.3) : 0;
        const shake: Vec3 = biting ? [Math.sin(seconds * 71) * 0.4 * biting, Math.sin(seconds * 53) * 0.35 * biting, 0] : [0, 0, 0];
        if (revealed && opened && burst !== index) {
          burst = index;
          fx.burst(system(add(at, [0, 0, rock.radius * 0.4])), rock.radius * 1.4, rock.hue, `arcade:${next.game}:${index}:${seconds.toFixed(3)}`);
        }
        // A burst rock is gone; it grows back as its prize comes home.
        const whole = revealed ? revealed.gone : 1;
        show(rock.rock, whole > 0.02);
        show(rock.seat, true);
        const rockTurn = multiply(wheelTurn, rock.turn);
        move(rock.rock, add(at, shake), rockTurn, rock.radius * Math.max(whole, 0.02));
        move(rock.seat, [at[0], at[1], -0.2], wheelTurn, rock.radius * 0.9);
        veins(rock.rock, rock.hue, VEIN.steady + VEIN.bite * biting, biting * 0.9);

        // Its prize sits lodged in its face, turning with the wheel; once open, it flies out to centre stage, and back if
        // a new spin calls it.
        const lodged: Vec3 = add(at, [0, 0, rock.radius * STAGE.lodge.out]);
        if (rock.token) {
          const lodgedSize = Math.max(rock.tier === "arcadeKeepsake" ? STAGE.lodge.keepsake : STAGE.lodge.least, rock.radius * STAGE.lodge.size) * rock.tokenSize;
          const tilt = axisAngle([1, 0, 0], -0.2), token = add(add(lodged, [0, 0, lodgedSize / rock.tokenSize * 0.4]), shake);
          if (revealed) placeReveal(rock.token, token, lodgedSize, tilt, rock.tokenSize, false, revealed, rock.hue);
          else {
            show(rock.token, whole > 0.02);
            move(rock.token, token, tilt, lodgedSize * Math.max(whole, 0.02));
            glinting.push({ at: system(add(lodged, [0, 0, rock.radius * 0.2])), radius: rock.radius * 0.5, id: `arcade:${next.game}:${index}`, tier: rock.tier });
          }
          // A keepsake lodged in its rock carries its own soft fill light and halo; flown out, the reveal's spot lights it.
          if (rock.tier === "arcadeKeepsake") {
            const fill = shade * whole, f = STAGE.glow;
            if (fill > 0) rims.push({ at: system(add(token, [0, 0, -lodgedSize / rock.tokenSize * 0.3])), radius: lodgedSize / rock.tokenSize * STAGE.glow.halo, hue: scale(rock.hue, fill) });
            light(rock.token, [(rock.hue[0] * f.hue + f.warm) * fill, (rock.hue[1] * f.hue + f.warm * 0.9) * fill, (rock.hue[2] * f.hue + f.warm * 0.75) * fill]);
          }
        }
      }
      if (!opened) burst = null;

      // The Jackpot hull turns on show above the crown; won, it flies down to centre stage.
      if (stage.jackpot) {
        const { part, size, wedge } = stage.jackpot, homeSize = STAGE.jackpot.size * size;
        const home = add(STAGE.jackpot.at, [0, Math.sin(seconds * 1.3) * 0.5, 0]), turning = axisAngle([0, 1, 0], seconds * Math.PI * 2 * STAGE.jackpot.spin);
        if (reveal?.wedge === wedge) placeReveal(part, home, homeSize, turning, size, true, reveal, stage.rocks[wedge]!.hue);
        else {
          move(part, home, turning, homeSize);
          show(stage.jackpotSpot, true);
          move(stage.jackpotSpot, add(STAGE.jackpot.at, SPOT));
          glinting.push({ at: system(STAGE.jackpot.at), radius: STAGE.jackpot.size * 0.9, id: `arcade:${next.game}:jackpot`, tier: "arcadeJackpot" });
        }
      }

      // The machine in shade (`shade`): all but the won prize.
      const wonToken = won ? won.token ?? (won.tier === "arcadeJackpot" ? stage.jackpot?.part : null) : null;
      for (const part of [stage.rotor, stage.bezel, stage.crown, stage.drill, stage.bit, stage.clapper, stage.lever, stage.pivot,
        ...stage.rocks.flatMap(rock => [rock.face, rock.strip, rock.rock, rock.seat, rock.token]), stage.jackpot?.part]) {
        if (!part || part === wonToken) continue;
        for (const item of part.items) {
          if (item.instance.paint[0] === shade) continue;
          item.instance.paint.fill(shade);
          world.touch(item.instance);
        }
      }
      // The eye; a new spin cutting a reveal short brings it back from where it stood.
      let [eye, look] = eyeAt(next.mode, next.drill, opened?.age ?? 0);
      if (returning && returning.since < STAGE.revealView.back) {
        const [fromEye, fromLook] = eyeAt("OPEN", 0, returning.age - returning.since), t = ease(returning.since / STAGE.revealView.back);
        eye = lerp3(fromEye, eye, t);
        look = lerp3(fromLook, look, t);
      }
      const aspect = innerWidth / Math.max(1, innerHeight);
      return {
        eye: system(eye), rotation: lookRotation(rotate(basis, sub(look, eye)), rotate(basis, [0, 1, 0])), fovY: verticalFov(aspect) * Math.PI / 180, near: STAGE.near,
        focus: system([0, 10, 10]), radius: 95,
      };
    },
    sprites(view, dt) {
      fx.draw({ eye: view.eye, rotation: view.rotation, fovY: view.fovY, seconds: dt }, [], []);
      const forward = ctx.renderer.forward, right = rotate(view.rotation, [1, 0, 0]), up = rotate(view.rotation, [0, 1, 0]);
      let used = 0;
      const put = (at: Readonly<Vec3>, radius: number, color: Readonly<Vec3>, shape: Sprite["shape"] = "disc", turn = 0, param?: number, softness = 1) => {
        const s = pool[used] ??= sprite();
        used++;
        const local = space.local(at as Vec3), c = Math.cos(turn), n = Math.sin(turn);
        for (let k = 0; k < 3; k++) {
          s.center[k] = local[k]!;
          s.right[k] = (right[k]! * c + up[k]! * n) * radius;
          s.up[k] = (up[k]! * c - right[k]! * n) * radius;
          (s.color as [number, number, number, number])[k] = color[k]!;
        }
        s.shape = shape;
        s.param = param;
        s.softness = softness;
        forward.add(s);
      };
      for (const halo of halos) put(halo.at, BULB.halo, scale(halo.color, BULB.haloShare));
      // Each lodged keepsake's soft halo.
      for (const rim of rims) put(rim.at, rim.radius, scale(rim.hue, STAGE.glow.level), "ring", 0, STAGE.glow.inner, STAGE.glow.softness);
      // The reveal's light: a soft glow behind the prize and slow-turning rays of its hue, swelling in as it arrives.
      if (shine) {
        const { swell, flash } = shine;
        const behind = sub(shine.at, scale(rotate(view.rotation, [0, 0, -1]), 6));
        put(behind, 26 * swell + 8, scale(shine.hue, 0.12 * swell + 2.5 * flash));
        put(behind, 10, scale([1, 0.9, 0.75], 0.25 * swell + 2 * flash));
        for (let i = 0; i < 16; i++) put(behind, 80 * swell, scale(shine.hue, 0.45 * swell), "sector", i * Math.PI * 2 / 16 + shine.turn, 0.05);
      }
      const display = currentDisplay();
      glints.frame(view.eye, right, up, 2 * Math.tan(view.fovY / 2) / Math.max(1, display.height / display.density), seconds);
      for (const glint of glinting)
        glints.add(glint.at, glint.radius, glint.id, glint.tier === "arcadeJackpot" ? "LEGENDARY" : glint.tier === "arcadeKeepsake" ? "EPIC" : "UNCOMMON", linearColor(GLOW_COLORS[glint.tier]), 60);
    },
  };

  /**
   * A won prize, from `home` (`homeSize`, turned `homeTurn`) out to centre stage: it flies out over `reveal.fly`, growing,
   * and turns there, upright, in the reveal's light; called back, it flies home the same way, its spot drawing off as it
   * goes. A hull grows to `reveal.hull`.
   */
  function placeReveal(part: Part, home: Readonly<Vec3>, homeSize: number, homeTurn: Readonly<Quat>, fit: number, hull: boolean, reveal: Reveal, hue: Vec3) {
    const { age, out } = reveal;
    show(part, true);
    const fly = ease(out / STAGE.reveal.fly), arc = Math.sin(Math.PI * Math.min(1, out / STAGE.reveal.fly)) * 10;
    const at = add(lerp3(home, STAGE.reveal.at, fly), [0, arc, 0]);
    const size = homeSize + ((hull ? STAGE.reveal.hull : STAGE.reveal.size) * fit - homeSize) * fly;
    const upright = hull ? multiply(axisAngle([0, 1, 0], age * STAGE.reveal.spin * Math.PI * 2), axisAngle([1, 0, 0], 0.12))
      : multiply(axisAngle([0, 1, 0], showYaw + 0.45 * Math.sin(age * 1.7)), axisAngle([1, 0, 0], -0.12 + 0.12 * Math.sin(age * 1.1)));
    move(part, at, fly < 1 ? slerpish(homeTurn, upright, fly) : upright, size);
    shine = { at: system(at), hue, swell: ease(out / 0.5), flash: Math.max(0, 1 - age / 0.35), turn: age * 0.18 };
    show(built!.spot, true);
    move(built!.spot, add(at, scale(SPOT, 1 + 6 * reveal.gone)));
  }
}

/** A quaternion `t` of the way from `a` to `b` (normalised lerp, the shorter way round). */
function slerpish(a: Readonly<Quat>, b: Readonly<Quat>, t: number): Quat {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = dot < 0 ? -1 : 1;
  const q: Quat = [a[0] + (b[0] * s - a[0]) * t, a[1] + (b[1] * s - a[1]) * t, a[2] + (b[2] * s - a[2]) * t, a[3] + (b[3] * s - a[3]) * t];
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}
