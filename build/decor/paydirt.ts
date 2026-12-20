// Pay Dirt's decor (content/items/arcade-cabinets.ts, arcade-prizes.ts): its cabinet and the keepsakes its game pays.
//
// Brief. A second golden-age cabinet from the same maker as Rock Cracker's, so the same carcass, coin door, stick and
// button, in the game's own dress: the prospector's suit orange down its sides over a deep rust body, a cream tunnel
// stepping down each side to a strongbox, a cyan button. Its glass and marquee show the game itself: the board's
// pictures (shared/paydirt-art.ts) and a moment of real play (shared/paydirt-screen.ts), every pixel a painted cell, each
// of the board's colours matched to the game's palette. The keepsakes are things from the game made real, each the
// size of the thing it would be: a felt mole a hand across, a brass miner's safety lamp with its gauze and guard rods,
// a banded oak strongbox, and the game's poster printed a centimetre to the pixel.
import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../core/manifold";
import type { MeshData, Part } from "../core/mesh";
import { glow, lamp, meshPart, tone } from "../core/paint";
import type { Vec2 } from "../core/types";
import { digSeed, KEY, newPayDirt, PD, stepPayDirt, type Enemy } from "../../src/shared/paydirt";
import { INK, MOLE, PROSPECTOR, SKY, STRATA, STRONGBOX, TUNNEL, type Sprite } from "../../src/shared/paydirt-art";
import { createPayDirtScreen, SCREEN } from "../../src/shared/paydirt-screen";
import { arcadeCabinet, flatCells, translation } from "./arcade";
import { colourPart, post, ring, swatchPart } from "./craft";
import { lathe, mixHex } from "./surface";

/** The cabinet's enamels: the suit's orange, a deep rust, cream, the visor's cyan. */
const ORANGE = mixHex(tone("terracotta", 0.8), tone("ochre", 0.7), 0.35);
const RUST = mixHex(tone("terracotta", 0.12), tone("graphite", 0.2), 0.35);
const CREAM = tone("armour", 0.9);
const VIOLET = mixHex(tone("slate", 0.3), tone("crimson", 0.3), 0.24);
const NIGHT = tone("graphite", 0.03);

/** Each of the board's colours as the nearest the game's palette gives: the board's own are for its screen alone. */
const PAINTED: Readonly<Record<string, string>> = {
  k: NIGHT, w: tone("armour", 0.95), g: tone("deck", 0.75), d: tone("graphite", 0.7),
  o: ORANGE, O: tone("terracotta", 0.3), r: tone("crimson", 0.9), R: tone("crimson", 0.3),
  y: tone("ochre", 0.9), Y: tone("ochre", 0.15), b: mixHex(tone("slate", 0.9), tone("cyan", 0.5), 0.45), B: tone("slate", 0.2),
  c: tone("cyan", 0.85), t: tone("sage", 0.75), T: tone("sage", 0.1), v: VIOLET,
  V: mixHex(tone("slate", 0.1), tone("crimson", 0.15), 0.22), p: mixHex(tone("crimson", 0.95), tone("armour", 0.9), 0.5), n: tone("wood", 0.5), N: tone("soil", 0.2),
};
const BY_INK = new Map<number, string>([
  ...Object.entries(INK).map(([letter, ink]): [number, string] => [ink, PAINTED[letter]!]),
  [SKY, NIGHT], [TUNNEL, NIGHT],
  ...([["deck", 0.4], ["ochre", 0.6], ["terracotta", 0.45], ["slate", 0.75]] as const).flatMap(([cls, at], band): [number, string][] => {
    const body = band === 3 ? mixHex(tone("slate", 0.75), tone("crimson", 0.5), 0.3) : tone(cls, at);
    return [[STRATA[band]![0], body], [STRATA[band]![1], mixHex(body, NIGHT, 0.25)], [STRATA[band]![2], mixHex(body, CREAM, 0.25)]];
  }),
]);
const painted = (ink: number): string => BY_INK.get(ink) ?? NIGHT;

/**
 * A picture of `cols` by `rows` pixels as painted cells on a panel `w` by `h` centred on the origin at depth `z`: each
 * row's run of one colour is one cell, so a plain sky is a few quads and never one to a pixel. `pixel` gives a pixel's
 * colour (row 0 the top), or null to leave it out.
 */
function picture(w: number, h: number, cols: number, rows: number, z: number, pixel: (col: number, row: number) => string | null): [string, MeshData][] {
  const runs = new Map<string, number[]>();
  for (let row = 0; row < rows; row++) {
    let from = 0, colour = pixel(0, row);
    for (let col = 1; col <= cols; col++) {
      const here = col < cols ? pixel(col, row) : undefined;
      if (here === colour) continue;
      if (colour !== null) (runs.get(colour) ?? runs.set(colour, []).get(colour)!).push(from, col, row);
      from = col;
      colour = here ?? null;
    }
  }
  return [...runs].map(([color, list]) => {
    const count = list.length / 3, positions = new Float32Array(count * 12), normals = new Float32Array(count * 12), indices = new Uint32Array(count * 6);
    for (let k = 0; k < count; k++) {
      const x0 = -w / 2 + (list[k * 3]! * w) / cols, x1 = -w / 2 + (list[k * 3 + 1]! * w) / cols, y1 = h / 2 - (list[k * 3 + 2]! * h) / rows, y0 = y1 - h / rows;
      positions.set([x0, y0, z, x1, y0, z, x0, y1, z, x1, y1, z], k * 12);
      for (let v = 0; v < 4; v++) normals.set([0, 0, 1], k * 12 + v * 3);
      indices.set([k * 4, k * 4 + 1, k * 4 + 3, k * 4, k * 4 + 3, k * 4 + 2], k * 6);
    }
    return [color, { positions, normals, indices }];
  });
}

/** A moment of real play: the prospector has dug across the dust to a mole's pocket and has the cable on it, half charged. */
function playedFrame(): Uint32Array {
  const game = newPayDirt(digSeed("PAY_DIRT", 20_000)), screen = createPayDirtScreen({ score: "Score", best: "Best", dig: "Dig", air: "Air", ready: "Ready!", home: "Pay Dirt!" });
  // Down the lander's shaft, west along the dust until the pocket opens, then the cable held on the mole that comes.
  for (const [ticks, held] of [[PD.ready + 2, 0], [48, KEY.down], [125, KEY.left], [2, 0], [33, KEY.fire]] as const)
    for (let i = 0; i < ticks; i++) { stepPayDirt(game, held); screen.stepped(game); }
  screen.draw(game, 12_340, null);
  return screen.frame.slice();
}

export const payDirtCabinet = (): Part[] => arcadeCabinet({
  body: RUST, sides: ORANGE, art: CREAM, button: tone("cyan", 0.6),
  // A tunnel stepping down the side as the prospector digs it, the strongbox square at its end.
  sideArt() {
    const { CrossSection } = manifold(), wide = 0.075;
    const path: Vec2[] = [[-0.34, 1.52], [0.02, 1.52], [0.02, 1.14], [-0.26, 1.14], [-0.26, 0.76], [0.1, 0.76], [0.1, 0.44]];
    const legs = path.slice(1).map((to, i) => {
      const from = path[i]!, x0 = Math.min(from[0], to[0]) - wide / 2, y0 = Math.min(from[1], to[1]) - wide / 2;
      return CrossSection.square([Math.abs(to[0] - from[0]) + wide, Math.abs(to[1] - from[1]) + wide]).translate([x0, y0]);
    });
    return CrossSection.union([...legs, CrossSection.square([0.17, 0.15]).translate([0.1 - 0.085, 0.3])]);
  },
  screen(glass) {
    const frame = playedFrame(), cols = SCREEN.width / 2, rows = SCREEN.height / 2;
    const at = (col: number, row: number) => frame[row * 2 * SCREEN.width + col * 2]!;
    // The tube's brightest colours glow of themselves: the gold of ore, cable and strongbox, the cyan of visor and air.
    const lit = new Map<number, "lanternGlass" | "readout">([[INK.y!, "lanternGlass"], [INK.c!, "readout"]]);
    const cells = picture(glass.width, glass.height, cols, rows, 0, (col, row) => lit.has(at(col, row)) ? null : painted(at(col, row)));
    const glows = [...lit].map(([ink, key]) => {
      const [cell] = picture(glass.width, glass.height, cols, rows, 0.0005, (col, row) => at(col, row) === ink ? key : null);
      return cell ? glass.cells(`cabinet-screen-${key}`, [cell]).map(part => ({ ...part, paint: glow(key), occludes: false })) : [];
    });
    return [...glass.cells("cabinet-screen", cells), ...glows.flat()];
  },
  // The marquee: the mole, the prospector and the strongbox in a row on the night, their gold left clear for the lamp behind.
  emblem(u, v, aspect) {
    const rows = 18, cols = Math.round(rows * aspect), col = Math.floor(u * cols), row = Math.floor((1 - v) * rows) - 1;
    const spread: readonly [Sprite, number, boolean][] = [[MOLE[0], 0, true], [PROSPECTOR.side[0], 1, false], [STRONGBOX, 2, false]];
    const gap = Math.floor((cols - 48) / 4);
    for (const [sprite, place, flip] of spread) {
      const x = col - (gap + place * (16 + gap));
      if (x < 0 || x >= 16 || row < 0 || row >= 16) continue;
      const ink = sprite.pixels[row * 16 + (flip ? 15 - x : x)]!;
      if (ink) return ink === INK.y ? null : painted(ink);
    }
    return row >= 16 ? PAINTED.V! : NIGHT;
  },
});

/**
 * Pearl's spare cabinet mended (content/zones/sundown.ts worldChanges): only the cabinet's lit glass, set where the dead
 * spare stands (build/station/sundown-fittings.ts payDirtSpare, which is the cabinet without it).
 */
export const payDirtGlass = (): Part[] => payDirtCabinet().filter(part => part.name.startsWith("cabinet-screen"));

// ---- the Pay Dirt poster ---------------------------------------------------------------------------------------------

/** The poster's scene, staged: the prospector climbing his shaft with the strongbox, a mole on his heels, a cutter lit below. */
function posterFrame(): Uint32Array {
  const game = newPayDirt(7), screen = createPayDirtScreen({ score: "", best: "", dig: "", air: "", ready: "", home: "" });
  const tile = (col: number, row: number) => row * PD.cols + col;
  game.dug.fill(0); game.ore.fill(0);
  for (let col = 0; col < PD.cols; col++) game.dug[tile(col, PD.surface)] = 1;
  for (let row = PD.surface + 1; row <= 6; row++) game.dug[tile(PD.lander, row)] = 1;
  for (let col = 8; col <= 12; col++) game.dug[tile(col, 6)] = 1;
  for (const [col, row] of [[9, 4], [12, 3], [8, 8], [11, 8], [12, 5]] as const) game.ore[tile(col, row)] = 1;
  Object.assign(game.prospector, { x: PD.lander * PD.tile, y: 3 * PD.tile, dir: 1, facing: 1, carrying: true });
  game.box.state = "CARRIED";
  const enemy = (kind: "MOLE" | "CUTTER", x: number, y: number, state: "WALK" | "AIM", facing: 3 | 4): Enemy =>
    ({ kind, state, x, y, dir: 1, facing, homeX: x, homeY: y, charge: 0, ticks: 0, stuck: 0, ghostAfter: 999, cool: 0, reach: 0, fleeing: false });
  game.enemies = [{ ...enemy("MOLE", PD.lander * PD.tile, 5 * PD.tile + 4, "WALK", 4) }, { ...enemy("CUTTER", 12 * PD.tile, 6 * PD.tile, "AIM", 3) }];
  game.boulders = [{ x: 9 * PD.tile, y: 2 * PD.tile, state: "REST", ticks: 0, fell: 0, crushed: 0 }, { x: 11 * PD.tile, y: 4 * PD.tile, state: "REST", ticks: 0, fell: 0, crushed: 0 }];
  game.phase = "PLAY";
  screen.draw(game, 0, null);
  return screen.frame.slice();
}

export function payDirtPoster(): Part[] {
  const { Manifold } = manifold();
  const w = 0.7, h = 1, border = 0.018, depth = 0.025;
  const outer = Manifold.cube([w, h, depth], true), inner = Manifold.cube([w - 2 * border, h - 2 * border, depth * 2], true);
  const frame = outer.subtract(inner).translate([0, 0, depth / 2]);
  const backing = Manifold.cube([w - 0.01, h - 0.01, depth * 0.5], true).translate([0, 0, depth * 0.25]);
  // Printed a centimetre to the pixel, so its pixels are seen across a cabin: a window of the scene round the shaft.
  const iw = w - 2 * border + 0.002, ih = h - 2 * border + 0.002, cols = 68, rows = Math.round(cols * ih / iw), left = PD.lander * PD.tile + 8 - cols / 2, top = PD.tile + 1;
  const scene = posterFrame();
  const cells = picture(iw, ih, cols, rows, depth * 0.5 + 0.001, (col, row) => painted(scene[(top + row) * SCREEN.width + left + col]!));
  return [
    swatchPart("poster-frame", toMesh(frame), "brass"),
    colourPart("poster-backing", toMesh(backing), "matte", NIGHT),
    ...flatCells("poster", cells, translation([0, 0, 0])),
  ];
}

// ---- the mole plush -------------------------------------------------------------------------------------------------

export function molePlush(): Part[] {
  const { Manifold } = manifold();
  // A felt ball a hand across, flattened where it sits, the game's mole made soft: one great goggle eye, an aerial with a bobble.
  const body = Manifold.sphere(1, 48).scale([0.115, 0.105, 0.105]).translate([0, 0.108, 0]).warp(p => { if (p[1] < 0.012) p[1] = 0.012 - (0.012 - p[1]) * 0.1; });
  const belly = Manifold.sphere(1, 40).scale([0.118, 0.05, 0.108]).translate([0, 0.06, 0]).subtract(Manifold.cube([0.3, 0.2, 0.3], true).translate([0, -0.088, 0]));
  // The eye is the whole face, as it is on the screen: a cream disc in a grey goggle, dead ahead.
  const eyeAt = [0, 0.122, 0.101] as const;
  const goggle = ring(0.056, 0.01, 8, 40).rotate([80, 0, 0]).translate(eyeAt);
  const white = Manifold.sphere(1, 32).scale([0.054, 0.054, 0.02]).rotate([-10, 0, 0]).translate(eyeAt);
  const pupil = Manifold.sphere(1, 24).scale([0.017, 0.019, 0.008]).rotate([-10, 0, 0]).translate([eyeAt[0] - 0.012, eyeAt[1] - 0.004, eyeAt[2] + 0.017]);
  const glint = Manifold.sphere(0.007, 12).translate([eyeAt[0] + 0.002, eyeAt[1] + 0.012, eyeAt[2] + 0.024]);
  const aerial = post(0.07, 0.004).rotate([0, 0, -8]).translate([0.01, 0.2, 0]), bobble = Manifold.sphere(0.014, 20).translate([0.02, 0.275, 0]);
  const feet = [-0.06, 0.06].map(x => Manifold.sphere(1, 24).scale([0.036, 0.018, 0.05]).translate([x, 0.018, 0.05]));
  // The seam runs over the crown from side to side, behind the eye: across it, it read as a cut through the face.
  const seam = ring(0.113, 0.0035, 6, 48).rotate([90, 0, 0]).scale([1, 0.94, 1]).translate([0, 0.108, -0.01]);
  return [
    colourPart("mole-felt", toMesh(body), "cloth", tone("crimson", 0.8)),
    colourPart("mole-belly", toMesh(belly), "cloth", tone("crimson", 0.35)),
    colourPart("mole-seam", toMesh(seam), "cloth", tone("crimson", 0.5)),
    colourPart("mole-goggle", toMesh(goggle), "cloth", tone("graphite", 0.55)),
    colourPart("mole-eye", toMesh(Manifold.union([white, glint])), "cloth", tone("armour", 1)),
    colourPart("mole-pupil", toMesh(pupil), "cloth", NIGHT),
    colourPart("mole-aerial", toMesh(aerial), "cloth", tone("graphite", 0.6)),
    colourPart("mole-bobble", toMesh(bobble), "cloth", tone("ochre", 0.85)),
    colourPart("mole-feet", toMesh(Manifold.union(feet)), "cloth", tone("graphite", 0.6)),
  ];
}

// ---- the prospector's lamp ------------------------------------------------------------------------------------------

export function prospectorsLamp(): Part[] {
  const { Manifold } = manifold();
  // A miner's safety lamp: an oil font on a turned foot, a glass chimney round the flame, a gauze bonnet over it that
  // keeps the flame from the pit's gas, four guard rods from collar to crown, and a ring to carry it by.
  const font = lathe([[0, 0], [0.058, 0], [0.062, 0.006], [0.062, 0.05], [0.055, 0.062], [0.048, 0.066], [0, 0.066]], 40);
  const collar = lathe([[0.04, 0.066], [0.052, 0.066], [0.052, 0.08], [0.04, 0.08]], 40);
  const chimney = lathe([[0.034, 0.08], [0.04, 0.08], [0.04, 0.15], [0.034, 0.15]], 32);
  const flame = Manifold.sphere(1, 20).scale([0.012, 0.026, 0.012]).translate([0, 0.108, 0]);
  const wick = post(0.016, 0.006).translate([0, 0.08, 0]);
  const crown = lathe([[0.034, 0.15], [0.052, 0.15], [0.052, 0.162], [0.034, 0.162]], 40);
  // The gauze: a ribbed bonnet, a hoop of wire every few millimetres up it.
  const bonnet = lathe([[0.03, 0.162], [0.034, 0.162], [0.031, 0.25], [0.026, 0.262], [0, 0.266], [0, 0.262], [0.024, 0.258], [0.028, 0.248]], 32);
  const hoops = Array.from({ length: 9 }, (_, k) => ring(0.0335 - k * 0.00035, 0.0016, 6, 32).translate([0, 0.17 + k * 0.0095, 0]));
  const cap = lathe([[0, 0.262], [0.04, 0.262], [0.044, 0.268], [0.03, 0.282], [0, 0.288]], 40);
  const rods = Array.from({ length: 4 }, (_, k) => post(0.2, 0.003).translate([Math.cos(k * Math.PI / 2 + 0.6) * 0.047, 0.072, Math.sin(k * Math.PI / 2 + 0.6) * 0.047]));
  const loop = ring(0.022, 0.0035, 8, 32).rotate([90, 0, 0]).translate([0, 0.305, 0]);
  const filler = post(0.012, 0.008, 0.007).rotate([0, 0, -70]).translate([0.05, 0.05, 0]);
  return [
    swatchPart("lamp-brass", toMesh(Manifold.union([font, collar, crown, cap, ...rods, loop, filler])), "brass"),
    colourPart("lamp-gauze", toMesh(Manifold.union([bonnet, ...hoops])), "polished", tone("graphite", 0.5)),
    colourPart("lamp-wick", toMesh(wick), "matte", tone("graphite", 0.15)),
    meshPart("lamp-chimney", toMesh(chimney), glow("lanternGlass"), false),
    lamp("lamp-flame", toMesh(flame), "SHADED_LAMP"),
  ];
}

// ---- the strongbox ---------------------------------------------------------------------------------------------------

export function strongbox(): Part[] {
  const { Manifold } = manifold();
  // The game's strongbox, life size: an oak chest with a barrel lid, three iron-grey brass bands over it, a hasp and
  // padlock on its front, a drop handle at each end, standing on four turned feet.
  const w = 0.62, d = 0.4, h = 0.26, lift = 0.03;
  const chest = Manifold.cube([w, h, d], true).translate([0, lift + h / 2, 0]);
  const lid: Manifold = Manifold.cylinder(w, d / 2, d / 2, 40, true).rotate([0, 90, 0]).scale([1, 0.55, 1]).translate([0, lift + h, 0])
    .subtract(Manifold.cube([w + 0.1, 0.4, d + 0.1], true).translate([0, lift + h - 0.2, 0]));
  // Planks: shallow grooves along the front, back and lid.
  const grooves = [0.08, 0.17].flatMap(y => [d / 2, -d / 2].map(z => Manifold.cube([w - 0.02, 0.004, 0.006], true).translate([0, lift + y, z])));
  const wood = Manifold.union([chest, lid]).subtract(Manifold.union(grooves));
  const band = (x: number) => Manifold.union([
    Manifold.cube([0.045, h + 0.004, d + 0.012], true).translate([x, lift + h / 2, 0]),
    Manifold.cylinder(0.045, d / 2 + 0.006, d / 2 + 0.006, 40, true).rotate([0, 90, 0]).scale([1, 0.55, 1]).translate([x, lift + h, 0])
      .subtract(Manifold.cube([0.1, 0.4, d + 0.1], true).translate([x, lift + h - 0.2, 0])),
  ]);
  const studs = [-0.27, 0, 0.27].flatMap(x => [0.05, 0.13, 0.21].map(y => Manifold.sphere(0.008, 10).translate([x, lift + y, d / 2 + 0.006])));
  const hasp = Manifold.cube([0.05, 0.09, 0.008], true).translate([0, lift + h - 0.01, d / 2 + 0.01]);
  const lock = Manifold.union([Manifold.cube([0.06, 0.05, 0.02], true).translate([0, lift + h - 0.085, d / 2 + 0.018]),
    ring(0.018, 0.004, 6, 24).rotate([90, 0, 0]).translate([0, lift + h - 0.055, d / 2 + 0.018])]);
  const handles = [-1, 1].map(side => ring(0.05, 0.006, 8, 24).rotate([0, 0, 90]).scale([1, 0.7, 1]).translate([side * (w / 2 + 0.008), lift + h * 0.5, 0]));
  const feet = [-1, 1].flatMap(x => [-1, 1].map(z => post(lift, 0.022, 0.028, 16).translate([x * (w / 2 - 0.05), 0, z * (d / 2 - 0.05)])));
  return [
    colourPart("strongbox-oak", toMesh(wood), "wood", tone("wood", 0.12)),
    swatchPart("strongbox-bands", toMesh(Manifold.union([band(-0.27), band(0), band(0.27), ...studs, hasp, ...handles])), "brass"),
    colourPart("strongbox-lock", toMesh(lock), "polished", tone("graphite", 0.5)),
    colourPart("strongbox-feet", toMesh(Manifold.union(feet)), "wood", tone("wood", 0.15)),
  ];
}
