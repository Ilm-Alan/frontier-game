// The transporter pad the person stands on in creation: the game's pad (build/station/props/respawn-pad.ts
// respawnPad, the cabins' pads) as a graphite medallion floating before Earth, so creation foreshadows the beam down. A
// turned graphite plinth, a step ringing the plate under the feet, its emitter ring glowing softly near the rim inside
// a riveted lip with a chrome bezel; the emitter lights the legs from below (fitted lamps, as every emitter's), and over
// it, drawn each frame, a soft halo, a faint haze rising round the feet with motes drifting up through it, and a contact
// shadow under the feet. Its light stays white-balanced so a picked suit colour shows true: the emitter's glass is a
// pale cool cyan, and the light it throws nearly neutral.
import { mat4, type Vec3 } from "../../engine/math";
import type { PackLight } from "../../engine/pack-format";
import type { Pack } from "../../engine/pack";
import type { SceneRenderer } from "../../engine/scene";
import type { Instance } from "../../engine/world";
import { FIXTURES, GLOW_COLORS, GLOW_LEVELS, LAMP_COLORS, LUMEN } from "../../shared/fixtures";
import { linearColor, type Paint } from "../../shared/look";
import { MACHINE_PAINTS } from "../../shared/machine-paint";
import { codePack, cylinderGeometry, latheGeometry, mergeGeometries, transformGeometry, type CodeGeometry } from "./code-mesh";

/**
 * The pad, metres, its deck at the feet (y 0): `radius` out to the chrome bezel, `depth` from the deck down to its
 * underside. A graphite step `inner` (its radii and height) rings the plate the feet stand on; the deck runs on out to
 * the emitter's glass (`channel`, laid flush, a millimetre proud), then the lip, `lip` above the deck, with `rivets`
 * round it out to the bezel; the side steps out round a `band` (its top, bottom and depth). The graphite is `graphite`
 * in the rough finish, near black as painted: the portrait's key (strong enough to lift the suit's charcoal to a mid
 * grey) and Earth's sheen lift its up faces to a dark graphite; at the machines' graphite or the matte finish they read
 * mid grey. `segments` round: at the pad's size a side strays under a millimetre from true.
 */
export const CREATION_PAD = {
  radius: 0.6, depth: 0.1, segments: 96, graphite: "#111113",
  inner: [0.32, 0.345, 0.006], channel: [0.49, 0.545], lip: 0.008, bezel: 0.592, band: [-0.034, -0.024, 0.005],
  rivets: { count: 16, at: 0.569, radius: 0.0065, height: 0.005 },
  /**
 * The emitter's glass (`glass`, a catalogue glow: a pale cool cyan) and its light: six tube lights (fixtures.ts PAD_TUBE)
 * along the glass's hexagon, `lift` over it, facing up, so the suit's colours keep their own.
 */
  glass: GLOW_COLORS.padGlass, lift: 0.05,
} as const;

/**
 * What is drawn over the pad each frame (display terms, linear): the emitter's `halo` (its radii, light and feather),
 * the `haze` rising round the feet (soft discs stacked up the column: each centre's height, radius and light), the
 * `motes` drifting up through it (how many, the band of radii they rise from, how high, their size, seconds per
 * rise and light), the whole breathing by `breath` over `breathSeconds`, and the contact `shadow` under the feet.
 */
const PAD_LIGHT = {
  color: "#D6ECF0",
  halo: { inner: 0.49, outer: 0.57, light: 0.3, softness: 0.2 },
  haze: [[0.12, 0.3, 0.12], [0.28, 0.36, 0.08], [0.46, 0.42, 0.045]] as const,
  motes: { count: 14, from: [0.42, 0.52], rise: 0.55, size: 0.012, seconds: [3.2, 4.6], light: 0.5 },
  breath: 0.12, breathSeconds: 5,
  shadow: { radius: 0.24, alpha: 0.45 },
} as const;

export interface CreationPad {
  /** Shows the pad, or hides it. */
  show(on: boolean): void;
  /** Stands the pad under feet at `at` and queues its halo, haze, motes and shadow for this frame, seen from `eye`. */
  frame(at: Readonly<Vec3>, eye: Readonly<Vec3>, seconds: number): void;
  /** Dev (`frontierCreationPad`): the pad at all, its switch for shots with and without it (true by default). */
  enabled: boolean;
}

/** A geometry's value UVs for an actor paint: its face's tilt up across the paint's range (build/machines paintUvs). */
function valued(g: CodeGeometry, paint: Paint): CodeGeometry {
  const [lo, hi] = paint.range ?? [0, 1];
  for (let v = 0; v < g.uvs.length / 2; v++) g.uvs[v * 2 + 1] = lo + (hi - lo) * (0.5 + 0.5 * g.normals[v * 3 + 1]!);
  return g;
}

/** Copies of `g` round the pad's axis, `count` of them at radius `at`, the first `offset` radians round. */
function around(make: () => CodeGeometry, count: number, at: number, offset = 0): CodeGeometry {
  return mergeGeometries(Array.from({ length: count }, (_, k) => {
    const a = offset + (k / count) * Math.PI * 2;
    return transformGeometry(make(), mat4.compose(mat4.create(), [Math.sin(a) * at, 0, Math.cos(a) * at], [0, Math.sin(a / 2), 0, Math.cos(a / 2)], [1, 1, 1]));
  }));
}

function padGeometry() {
  const { radius: R, depth, segments: n, inner, channel, lip, bezel, band, rivets } = CREATION_PAD;
  // The plinth: the plate, the step round it, the deck out under the glass, the lip out to the bezel, down the side
  // round the band and in under a chamfer to the underside.
  const body = latheGeometry([
    [0, 0], [inner[0], 0], [inner[0], inner[2]], [inner[1], inner[2]], [inner[1], 0], [channel[0], 0], [channel[0], -0.002],
    [channel[1], -0.002], [channel[1], lip], [bezel, lip], [R, lip - 0.008], [R, band[1]], [R + band[2], band[1] - 0.002],
    [R + band[2], band[0] + 0.002], [R, band[0]], [R, -depth * 0.6], [R - 0.06, -depth], [0, -depth],
  ], n);
  // Chrome: the bezel's chamfer and the rivets round the lip.
  const trim = mergeGeometries([
    latheGeometry([[bezel, lip + 0.0005], [R + 0.0005, lip - 0.008]], n),
    around(() => transformGeometry(cylinderGeometry(rivets.radius * 0.7, rivets.radius, rivets.height, 8), mat4.compose(mat4.create(), [0, lip + rivets.height / 2, 0], [0, 0, 0, 1], [1, 1, 1])), rivets.count, rivets.at, Math.PI / rivets.count),
  ]);
  const glass = latheGeometry([[channel[0], 0.001], [channel[1], 0.001]], n);
  return { body: valued(body, GRAPHITE), trim: valued(trim, MACHINE_PAINTS.chrome), glass };
}

/** The pad's graphite: its own colour in the rough finish, its shade falling off down the sides. */
const GRAPHITE: Paint = { family: "actor", recipe: "rough", tint: "colour", color: CREATION_PAD.graphite, range: [0.3, 1] };

/**
 * The emitter's lights (its own space): a tube along each side of the hexagon about the glass's middle, `lift` over
 * it, facing up, so the deck under their plane takes none of their light (laid lower, inside the ring, they washed it
 * pale).
 */
function emitterLights(): PackLight[] {
  const { channel, lift } = CREATION_PAD;
  const apothem = (channel[0] + channel[1]) / 2, half = apothem * Math.tan(Math.PI / 6);
  // A tube's light is its kind's power (src/shared/fixtures.ts PAD_TUBE) × the emission and gain scales × the glass's
  // colour × the instance's tint, which makes the glass's colour the kind's own.
  return Array.from({ length: 6 }, (_, k) => {
    const a = (k + 0.5) * (Math.PI / 3);
    return {
      position: [Math.sin(a) * apothem, lift, Math.cos(a) * apothem], axis: [Math.cos(a) * half, 0, -Math.sin(a) * half],
      radius: 0.01, normal: [0, 1, 0], wrap: 0, power: FIXTURES.PAD_TUBE.lumens * LUMEN,
    };
  });
}

/** The pad's pack, made once for the page (a graphics recovery builds the menu again). */
let padPack: Pack | undefined;
function creationPadPack(): Pack {
  if (padPack) return padPack;
  const geometry = padGeometry();
  // The emitter's glass is a catalogue glow, shown the same in any look.
  const glassPaint: Paint = { family: "emissive", color: CREATION_PAD.glass, level: GLOW_LEVELS.padGlass };
  return padPack = codePack("creation-pad", [{
    name: "pad", meshes: [
      { name: "body", paint: GRAPHITE, geometry: geometry.body },
      { name: "trim", paint: MACHINE_PAINTS.chrome, geometry: geometry.trim },
      { name: "glass", paint: glassPaint, geometry: geometry.glass, lights: emitterLights() },
    ],
  }]);
}

export function createCreationPad(renderer: SceneRenderer): CreationPad {
  const world = renderer.world;
  const handle = world.addPack(creationPadPack());
  // The light's colour over the glass's: the kind's studio white (the tint takes the glass out of it).
  const glass = linearColor(CREATION_PAD.glass), lamp = linearColor(LAMP_COLORS[FIXTURES.PAD_TUBE.color]).map((c, k) => c / glass[k]!);
  const placed = mat4.create();
  const instances: Instance[] = handle.roots.get("pad")!.map(mesh => world.addInstance(mesh, placed, {
    dynamic: true, castsShadow: false, ...(mesh.name === "glass" ? { tint: [lamp[0]!, lamp[1]!, lamp[2]!, 1] } : {}),
  }));
  let shown = false, enabled = true;
  const sync = () => { for (const instance of instances) world.setVisible(instance, shown && enabled); };
  sync();

  const light = linearColor(PAD_LIGHT.color);
  const lit = (level: number): [number, number, number, number] => [light[0] * level, light[1] * level, light[2] * level, 1];
  const hash = (k: number) => { const s = Math.sin(k * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  return {
    show(on) {
      shown = on;
      sync();
    },
    get enabled() { return enabled; },
    set enabled(on) {
      enabled = on;
      sync();
    },
    frame(at, eye, seconds) {
      if (!enabled) return;
      if (placed[12] !== at[0] || placed[13] !== at[1] || placed[14] !== at[2]) {
        mat4.compose(placed, at, [0, 0, 0, 1], [1, 1, 1]);
        for (const instance of instances) {
          instance.world.set(placed);
          world.touch(instance);
        }
      }
      const [x, y, z] = at;
      // Billboards stand upright, turned to the eye about the pad's axis.
      const dx = at[0] - eye[0], dz = at[2] - eye[2], l = Math.hypot(dx, dz) || 1;
      const side: Vec3 = [dz / l, 0, -dx / l];
      const breath = 1 - PAD_LIGHT.breath * (0.5 + 0.5 * Math.sin((seconds / PAD_LIGHT.breathSeconds) * Math.PI * 2));
      const { halo, shadow, motes } = PAD_LIGHT;
      renderer.forward.add({
        center: [x, y + 0.001, z], right: [shadow.radius, 0, 0], up: [0, 0, shadow.radius],
        color: [0, 0, 0, shadow.alpha], shape: "disc", blend: "alpha", softness: 1,
      });
      renderer.forward.add({
        center: [x, y + 0.002, z], right: [halo.outer, 0, 0], up: [0, 0, halo.outer], color: lit(halo.light * breath),
        shape: "ring", blend: "add", param: halo.inner / halo.outer, softness: halo.softness,
      });
      // Each disc stands up through the pad's axis, so the legs and feet cross it: it fades into whatever stands within
      // its radius of it (soft particles) rather than lighting only what is behind its plane along a hard line.
      for (const [lift, radius, level] of PAD_LIGHT.haze)
        renderer.forward.add({
          center: [x, y + lift, z], right: [side[0] * radius, 0, side[2] * radius], up: [0, radius, 0], color: lit(level * breath),
          shape: "disc", blend: "add", softness: 1, depthFade: radius,
        });
      // Each mote rises once a round of its own, from a fresh place on the channel each round.
      for (let k = 0; k < motes.count; k++) {
        const period = motes.seconds[0] + (motes.seconds[1] - motes.seconds[0]) * hash(k), cycle = seconds / period + hash(k + 50);
        const round = Math.floor(cycle), u = cycle - round, a = hash(k * 31 + round) * Math.PI * 2;
        const r = motes.from[0] + (motes.from[1] - motes.from[0]) * hash(k * 17 + round * 3);
        const s = motes.size * (1 - 0.4 * u);
        renderer.forward.add({
          center: [x + Math.sin(a) * r * (1 - 0.25 * u), y + 0.01 + u * motes.rise, z + Math.cos(a) * r * (1 - 0.25 * u)],
          right: [side[0] * s, 0, side[2] * s], up: [0, s, 0], color: lit(motes.light * Math.sin(Math.PI * u) ** 2),
          shape: "disc", blend: "add", softness: 1,
        });
      }
    },
  };
}
