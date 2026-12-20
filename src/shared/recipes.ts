// Paint recipes: every opaque surface paints through one of these. A recipe
// painting in surface coordinates is baked once, at load, into a tiling texture (PAINT_TILE; src/engine/paint.ts
// `paintBake`) that the renderer samples; the rest (lenses, hazard hatches, foliage keys) and a run's crests, panels,
// weave and hull plating stay a few lines of shader math. A recipe's kind says how its surface's UVs are read; its fields
// are the old sheet layouts' constants carried over field by field, in metres (a 1024² world sheet's 256 px a metre).
// Pure data and its encoding: the renderer uploads `encodeRecipes` once, the CPU baker reads `paintCoarse`. Imports
// look.ts alone.
import { PALETTE, linearColor, type PaletteClass, type Paint } from "./look";

type Hex = string;
export type Rgb = [number, number, number];

// ---- shared constants ------------------------------------------------------------------------------------------------

/**
 * The brushwork the tiles carry: octaves of anisotropic strokes, each `aspect` × as long
 * along the surface's u as across it, posterised into `levels` with crisp `edge`s, each moving value by ± `value` and
 * leaning warm where light, cool where dark; the paint stands `relief` m proud along its strokes (impasto). The two
 * broad octaves carry most of the value and are drawn longest, so a wall 3–15 m off still reads as laid in strokes;
 * the fine two are the grit seen up close. Runs (props, people, ships) carry none: on a smooth part they read as grime;
 * so do enamel panels (PanelsRecipe `brush`).
 */
export const BRUSH = {
  octaves: [
    { cell: 0.8, value: 0.12, aspect: 5 }, { cell: 0.25, value: 0.22, aspect: 5 },
    { cell: 0.08, value: 0.08, aspect: 4 }, { cell: 0.025, value: 0.06, aspect: 4 },
  ],
  levels: 3, edge: 0.18, relief: 0.0015, warm: [1.05, 1.0, 0.93], cool: [0.95, 0.995, 1.06],
} as const;
/** A feature fades in between `from` and `to` pixels across (sky-view.ts craterField's rule). */
export const FADE = { from: 2, to: 6 } as const;
/** Unresolved relief's slope² added to roughness: what a pixel cannot show as bend it shows as a duller finish. */
export const ROUGHEN = 0.5;
/** Texels (vec4) a recipe row holds. */
export const RECIPE_VEC4S = 50;
/**
 * The paint's tiles: two `size`² texture arrays (A: albedo, or a hull plating's multiplier, and cavity; B: the bend,
 * roughness and metalness), each mip level baked at its own texel's footprint, so features fade and roughen with
 * distance exactly as they were painted. A field kind (panels, boards, ground) fills a layer, repeating every `tile` m
 * (its layout must repeat there: `tileLayout` checks), as does a hull's plating over its own tile; strips are bands
 * stacked down shared layers (a trim sheet) repeating every `along` m along u, each with `pad` rows of its edge repeated
 * above and below so a sample `bandLevels` mips down never reads a neighbour. Runs (props, ships, figures) are flat
 * colour: they bake nothing but a hull's plating. The arrays ship as `assets` (`/assets/<name>.ktx2`, BC7), baked
 * offline by `bun run build --tiles`. Publication also wraps their exact `coarseSize` mip suffix as
 * `<name>-coarse.ktx2`: arrival uses it, and explicit post-reveal refinement restores the original arrays.
 */
export const PAINT_TILE = { size: 1024, coarseSize: 128, pad: 16, bandLevels: 4, along: 4, field: [4, 4], assets: { a: "paint-tiles-a", b: "paint-tiles-b" } } as const;
/** PALETTE's classes in the order the encoded palette row (and the material's ramp class) indexes them. */
export const PALETTE_CLASSES = Object.keys(PALETTE) as PaletteClass[];

// ---- recipe types ----------------------------------------------------------------------------------------------------

/**
 * A painted shape field: warped value noise of lattice `cell / 2` m (`aspect` × as long along u), its domain warped by up
 * to `warp` m, cut into `levels` flat steps with soft `edge`s (of a step).
 */
export interface Field { cell: number; warp: number; levels: number; edge: number; aspect?: number }
/**
 * A broad wash: the painter's few broad strokes over a big surface, a little lighter or darker than its ground, `cell`
 * m wide, `aspect` × as long along the surface's u, waving across by up to `warp` m; laid where the stroke noise passes
 * `threshold` standard deviations either way (most of the surface is its ground), their edges softened over `edge` m.
 */
export interface Wash { cell: number; aspect: number; warp: number; threshold: number; edge: number }
/** A material's curated tones (cool darks → warm lights), the position its face sits at, its wash moving that ± `spread`. */
export interface Tones { tones: readonly Hex[]; base: number; spread: number; wash: Wash }
/** The coloured line in a groove, and the light painted on a crest at `lipOpacity`. */
export interface Edge { groove: Hex; lip: Hex; lipOpacity: number }
/** A seam's form: a groove `width` wide and `depth` deep, a rounded shoulder `bevel` wide rising `rise` to the face, a `lip` of painted light. */
export interface Seam { width: number; depth: number; bevel: number; rise: number; lip: number }
/** Roughness, metalness and clear coat. */
export interface Finish { rough: number; metal: number; coat: number }
/** A luma bound: sRGB Rec.709 luma 0–255, or a share of floor-deck's measured mean. */
export type LumaBound = number | { ofFloor: number };
/**
 * Mean sRGB Rec.709 luma (0–255) over the surface, or a share of floor-deck's measured mean; chroma = max − min channel
 * (0–1). A strip measures only the rows of its band in `across` (v 0 top … 1 bottom), as its sheet asserted its body.
 */
export interface Targets {
  luma: readonly [LumaBound, LumaBound] | { ofFloor: readonly [number, number] };
  chroma?: readonly [number, number];
  across?: readonly [number, number];
}

/**
 * Panels in metres on the surface's plane: plates, slabs, tiles or wall panels with seams, rivets, inlays, inset panels
 * and hatches. Owned (its tones are its colour) or, `colouring: "paint"`, a finish's carrier: its tones then are greys
 * whose ratio to the base tone multiplies the paint's colour (ramp or tint, as a finish's), the shade sitting mid-range.
 */
export interface PanelsRecipe {
  kind: "panels";
  paint: Tones & Edge;
  finish: Finish;
  /** Panel size along u and v, and the grid's offset from the origin. */
  cell: readonly [number, number];
  offset: readonly [number, number];
  /** Running bond: each row shifted this share of a panel along u. */
  bond: number;
  /** Seams on both axes, or across u only (a home wall's vertical seams). */
  seams: "grid" | "u";
  seam: Seam;
  /**
 * Tone shifts, one picked per panel by its hash: each panel is its own piece of material, so this is the surface's
 * main large difference, its wash only a quieter one across it.
   */
  shift: readonly number[];
  /** Each panel lighter toward its top by ± lift / 2. */
  lift: number;
  /** Roughness moved by ± scuffRough over the `scuff` field. */
  scuffRough: number;
  scuff: Field;
  colouring: "owned" | "paint";
  /** Owned colouring's value targets (a paint-coloured recipe is measured as a finish). */
  targets?: Targets;
  /** Paint colouring: the colour/worn carrier over the shade, as a finish's. */
  gain?: readonly [number, number];
  /** Each panel leaning warm or cool by ± lean (the hue lean every finish uses), picked by its hash. */
  lean?: number;
  /**
 * Domed rivets `radius` m: `pitch` 0, one `inset` from each panel corner; `pitch` > 0, a row `inset` inside each
 * panel's −v seam about `pitch` apart, doubled across a frame seam (`frameEvery`).
   */
  rivets?: { radius: number; inset: number; pitch: number; color: Hex; crest: Hex; finish: Finish };
  /**
 * A recessed enamel inlay in every other panel (column + row even): `size` m, corner `radius`, centred along u,
 * `fromEdge` m in from the panel's +v edge, `depth` deep down a fillet `bevel` wide, its tones and groove line.
   */
  inlays?: { size: readonly [number, number]; radius: number; fromEdge: number; depth: number; bevel: number; tones: readonly [Hex, Hex, Hex]; spread: number; groove: Hex; rough: number };
  /** A second tone set every other panel paints (column + row odd): a chequer. At most four tones; not with inlays. */
  alternate?: { tones: readonly Hex[]; base: number; spread: number; lip: Hex; lipOpacity: number };
  /**
 * A share `chance` of the panels carry an inset panel `margin` in from their seams, `step` m down inside a lit lip
 * and a lighter groove, its paint × (1 − `sunk`).
   */
  insets?: { chance: number; margin: number; step: number; sunk: number };
  /** A share `chance` of the panels carry a hatch: a `size` m square, corners `radius`, its own seam, `rivets` rivets in a ring `ring` m out. */
  hatches?: { chance: number; size: number; radius: number; rivets: number; ring: number };
  /** Every `frameEvery`-th row seam is a frame line `frameSeam` m wide. */
  frameEvery?: number;
  frameSeam?: number;
  /** Each panel's face tilted by up to ± tilt (slope) on each axis, by its hash. */
  tilt?: number;
  /** The tile's size (m, along u and v; default PAINT_TILE.field): the layout must repeat there. */
  tile?: readonly [number, number];
  /**
 * The share of BRUSH's strokes (their value, hue lean and impasto) the surface carries; 1 by default. Smooth enamel
 * carries none: under a lamp, strokes moving its value read as grime, as on a run.
   */
  brush?: number;
}

/**
 * Boards in metres running along v: columns `width` wide across u, each cut by butt joints into boards `length` long,
 * a neighbour's joints at least `stagger` away. Each board its own tone (± `boardShift`) and its own place in the
 * figure (a Field long along the board moving the tone ± `amount`, standing `relief` m proud where light). The tone's
 * wash runs along the boards; a groove and a lit lip between boards (`side`), thinner at the joints (`butt`); the coat
 * kept out of the joints. `seams: false` is one board: a veneer panel's figure alone. Owned, or (`colouring: "paint"`)
 * a finish's carrier as paint-coloured panels are: its tones the woods' ratios to their base, the paint the wood.
 */
export interface BoardsRecipe {
  kind: "boards";
  paint: Tones & Edge;
  finish: Finish;
  width: number;
  length: readonly [number, number];
  stagger: number;
  side: Seam;
  butt: Seam;
  figure: Field & { amount: number; relief: number };
  boardShift: number;
  seams: boolean;
  scuffRough: number;
  scuff: Field;
  colouring: "owned" | "paint";
  /** Owned colouring's value targets (a paint-coloured recipe is measured as a finish). */
  targets?: Targets;
  /** Paint colouring: the colour/worn carrier over the shade, as a finish's. */
  gain?: readonly [number, number];
  /** The tile's size (m; default PAINT_TILE.field): a whole, even number of columns across it. */
  tile?: readonly [number, number];
}

/** A scattered lump: `density` a m², radius `radius` (m), standing `relief` × its radius proud. */
export interface Lumps { density: number; radius: readonly [number, number]; relief: number }
/**
 * Ground in metres: soil in broad patches of its tones (`patches`, where it lies heaped: mounded `relief` m by them,
 * moving its tone ± `spread`), clods of the same soil at tones `tone`; moss clumps where warped noise (`cell`, `warp`,
 * its edge roughened by finer noise `edge`) crosses `threshold` standard deviations, mounded `mound` m over `rim`, its
 * hue patches `hue` m, piled with tufts from its tones (lighter by `lift` toward a clump's heart, `dome` deep in the
 * noise), a pale lip on each; pebbles scattered uniformly off the moss, each one of their tones with a coloured rim
 * `line` and a light crest.
 */
export interface GroundRecipe {
  kind: "ground";
  soil: Omit<Tones, "wash"> & Edge & { patches: Field; relief: number };
  finish: Finish;
  clods: Lumps & { tone: readonly [number, number] };
  moss: {
    tones: readonly Hex[]; cell: number; warp: number; threshold: number; edge: { cell: number; amount: number }; hue: number;
    mound: number; rim: number; lip: Hex; rough: number; tufts: Lumps & { lift: number; dome: number };
  };
  pebbles: Lumps & { tones: readonly Hex[]; line: Hex; crest: Hex; rough: number };
  targets: Targets;
  tile?: readonly [number, number];
  /** The share of BRUSH's strokes the ground carries; 1 by default. Over a plain a kilometre wide their one direction shows as ripples, so a wide ground carries fewer. */
  brush?: number;
  /** The rock its steep ground turns to (RockRecipe `ground`), painted in where its vertices' rockness says. */
  rock?: string;
}

/** A rounded bevel: the face `rise` proud of its edges, rounded over `top` below the top seam and `bottom` above the bottom one. */
export interface Bevel { top: number; bottom: number; rise: number }
/**
 * A trim strip `height` m tall (build/core/trim.ts mapBand): u metres along the band, v 0 at its top … 1 at its bottom.
 * Its paint's patches run along it; across it seam grooves at its edges and its `bevel`'s rounded shoulders, lit along
 * their crests; `rivets` every `every` m along its centre; `seam` a groove through its centre. `colouring: "accent"` is
 * a grey strip the room's accent tints (a paint `tint: "accent"`). `options` are the bands of one recipe: each its own
 * height, tones, finish or fittings over the recipe's (a paint names one as `<recipe>.<option>`; the recipe's own
 * fields are then only their common ground), each baked as its own band.
 */
export interface StripRecipe {
  kind: "strip";
  paint: Tones & Edge;
  finish: Finish;
  height: number;
  bevel: Bevel;
  rivets?: { every: number; radius: number };
  seam?: boolean;
  colouring: "owned" | "accent";
  targets: Targets;
  options?: Readonly<Record<string, Partial<Omit<StripRecipe, "kind" | "options">>>>;
}

/**
 * A finish along a part, flat colour as a prop, ship or figure wants it at the gameplay camera: u metres along it, v its
 * form value (0 underside … 1 top), the value posterised into `steps` (fewer than two levels: the value runs
 * unstepped). It carries a grey gain the paint's colour multiplies (colour/worn), or the paint's ramp or scheme colour
 * over the paint's range, or (with `tones`) its own painting; a light crest on its bevels; a ship's hull, its plating.
 */
export interface RunRecipe {
  kind: "run";
  finish: Finish;
  steps: { levels: number; edge: number };
  /** The colour/worn carrier: a gain on the paint's colour at the shade (0 … 1), linear or through stops. */
  gain: readonly [number, number] | { stops: readonly (readonly [number, number])[] };
  /** The bevel crests (build/core/edges.ts): the shade raised by `lift` there, the roughness moved to `rough`. */
  edge: { lift: number; rough: number };
  /**
 * Its own painting (owned: the paint brings no colour): `tones` at `positions` down the value (the ships' chrome,
 * brass and canopy bands), each `hintMix` of the way from the plain metal's `hint` where it has one (METAL_HINT).
   */
  tones?: { tones: readonly Hex[]; positions: readonly number[]; hint?: Hex; hintMix?: number };
  /** Riveted hull plating, read at the mesh's detail coordinates (tiles) × `tile` m (HullPlates): its tile is baked. */
  plates?: HullPlates;
  /**
   * A figure's wear (the actor family: machines, people), painted from where its vertices stand and how shut in they are
   * (build/bake/hollow.ts): `chips` how far its bevel crests are chipped to the dark under the paint within a stride of
   * the floor; `grime` how far dirt darkens its hollows; `dust` how much of the floor's dust its feet carry. Each is a
   * share of the whole effect, none without. Props and rooms take their wear from their marks instead (WEAR_CAUSES).
   */
  wear?: { chips: number; grime: number; dust: number };
}

/**
 * The ships' riveted hull plating (authored at 1024 px a
 * `tile`): plates `plate` m in running bond (odd rows shifted `bond`), the grid's corner at `origin`; seams `seam` wide,
 * rivet heads `rivet` across in a row `inset` beside each plate's −u and −v seams, spaced near `pitch`. Paint, as a
 * multiplier on the livery: each plate × 1 ± `shift` with a warm or cool `lean`;
 * seams a `groove` line, the crest light × (1 + `lip`) over `lipWidth`; rivets × (1 + `head`), their crest × (1 + `crest`).
 * Form: seams `depth` deep down walls `wall` wide, plates rounding `rise` up over `bevel`, rivet domes `dome` proud.
 */
export interface HullPlates {
  tile: number; plate: readonly [number, number]; bond: number; origin: readonly [number, number];
  seam: number; rivet: number; pitch: number; inset: number;
  shift: number; lean: number; groove: number; lip: number; lipWidth: number; head: number; crest: number;
  depth: number; wall: number; rise: number; bevel: number; dome: number;
}

/**
 * Foliage canopies: u a key 0 … 1 round the canopies (cyclic), v the height.
 * `keys` ramps blended between their centres, each up the curated `tones` from cool shade to warm light posterised into
 * `levels` bands over the height's span [bottom, top], leaning up to `lean` toward `olive` or `teal` on a cycle across
 * the keys and its value swinging ± `valueSwing` on a shifted cycle.
 */
export interface FoliageRecipe {
  kind: "foliage";
  tones: readonly Hex[]; keys: number; olive: Hex; teal: Hex; lean: number; levels: number; bottom: number; top: number; valueSwing: number;
  finish: Finish;
  targets: Targets;
}

/** The hazard hatch: u metres along x + y + z, stripes of two ramp colours, `period` m a pair. */
export interface HazardRecipe {
  kind: "hazard";
  period: number;
  light: readonly [PaletteClass, number];
  dark: readonly [PaletteClass, number];
  finish: Finish;
}

/**
 * A lens in its bezel (authored px ÷ the lens's 47): disc coordinates, |uv| = 1 at the glass's
 * rim, the sample `cell` a half-side. A `ground` round a metal bezel ring out to `bezel`, standing `bezelRise` proud and
 * rounded over `round` at its rim with a painted `crest` light on it, the glass inside a coloured `seat` line, a dome
 * `lensRise` high on a seat `seatRise` up, glowing toward its core in posterised rings of its paint's ramp (a paint
 * `ramp`: the lens is coloured by its paint) with a darker iris.
 */
export interface LensRecipe {
  kind: "lens";
  cell: number; bezel: number; round: number; bezelRise: number; lensRise: number; seatRise: number;
  crest: Hex; crestFrom: number; crestWidth: number; crestOpacity: number; seat: Hex; seatWidth: number;
  groundTone: readonly [PaletteClass, number]; metalTone: readonly [PaletteClass, number];
  iris: { at: number; width: number; depth: number }; glow: { levels: number; edge: number };
  /** The bezel's lip, stepping down to the seat over `width` from `from` outside the glass's rim. */
  lip: { from: number; width: number };
  /** The ground's finish; the bezel's and the glass's. */
  finish: Finish; bezelFinish: Finish; glass: Finish;
}

/**
 * Rock, painted in space where it stands (metres, no UVs): the same point of the world is the same paint whatever
 * face shows it, so it never repeats from one stone to the next, never stretches on a wall and has no tile to line up
 * far off. Soft masses of its `tones` (about `base`, moving ± `spread`), `mass` m across. `chunks` break it: `cell` m
 * across and `aspect` times as tall, their planes bent by `warp` m, each its own of `levels` values moving the tone
 * ± `step`; `cracked` of the planes between two show a dark `groove` line `crack` m wide, with a `lip` of light
 * `lipWidth` m wide on the lighter side. `streaks` run down its steep faces, `across` m wide and `long` m long,
 * moving the tone ± `amount`. A `grain` of `cell` m moves its value ± `amount`. `dust` lies on it where a face's
 * normal rises past `from` (whole by `to`) and wherever its vertices' spare paint byte says (128 + 127 × its share:
 * banked at a foot, lying in slides on a cliff); the streaks move that share ± `streaked`, so a face part in dust shows
 * it down its lighter streaks. The dust is in its own `tones`, moved ± `mottle` by the masses.
 *
 * A rock with a `ground` (a ground recipe that names it back as its `rock`) is steep ground: the two are one surface,
 * and its vertices' spare byte is their rockness (SCARP_SHARE), the same on the ground's part as on the face's, so
 * one paints into the other across every vertex they share. Its dust is that ground itself, laid on the level.
 */
export interface RockRecipe {
  kind: "rock";
  tones: readonly Hex[]; base: number; spread: number; mass: number;
  chunks: { cell: number; warp: number; levels: number; aspect: number; step: number; cracked: number };
  groove: Hex; grooveOpacity: number; crack: number; lip: Hex; lipOpacity: number; lipWidth: number;
  streaks: { across: number; long: number; amount: number };
  grain: { cell: number; amount: number };
  dust: { tones: readonly [Hex, Hex, Hex]; from: number; to: number; streaked: number; mottle: number };
  finish: Finish;
  targets: Targets;
  ground?: string;
}
/**
 * Steep ground's rockness (RockRecipe `ground`) as the share of the ground showing over its rock, which the rock's
 * streaks move ± its `streaked` and which shows whole past 0.75 and none under 0.25: the share at rockness 0, the
 * walked floor away from any face, high enough that no streak brings rock there, and at rockness 1, inside a face.
 */
export const SCARP_SHARE = { ground: 1.7, rock: -0.5 } as const;

export type Recipe = PanelsRecipe | RunRecipe | BoardsRecipe | GroundRecipe | StripRecipe | FoliageRecipe | HazardRecipe | LensRecipe | RockRecipe;
export type RecipeKind = Recipe["kind"];
export const RECIPE_KINDS = ["panels", "run", "boards", "ground", "strip", "foliage", "hazard", "lens", "rock"] as const satisfies readonly RecipeKind[];

// ---- recipes ---------------------------------------------------------------------------------------------------------

/** px of a 1024² world sheet (256 a metre) → metres. */
const m = (px: number) => px / 256;
/**
 * Big surfaces' wash (walls, decks, slabs, tiles): a painter's broad brush laid level along the wall or the deck's u, a
 * stroke half a metre wide and two long, over about a quarter of the surface.
 */
const FIELD_WASH: Wash = { cell: 0.5, aspect: 4, warp: 0.2, threshold: 1, edge: 0.12 };

/** Machines' value steps. */
const MACHINE_STEPS = { levels: 5, edge: 0.22 } as const;
/** The wood's figure, long along the board. */
const BOARD_GRAIN: Field = { cell: m(26), warp: m(10), levels: 3, edge: 0.12, aspect: 10 };

/** A finish whose bevel crests catch a painted light a third of a shade up, a little smoother than its face. */
const run = (finish: Finish, gain: RunRecipe["gain"], extra: Partial<RunRecipe> = {}): RunRecipe => ({
  kind: "run", finish, steps: MACHINE_STEPS, gain, edge: { lift: 0.35, rough: finish.rough * 0.8 }, ...extra,
});

// ---- spatial recipes' paints and layouts ------------------------------------------------------------------------

/** The scuffs' broad patches. */
const SCUFF: Field = { cell: m(300), warp: m(70), levels: 3, edge: 0.12 };
/** Trim strips' wash, long along the strip. */
const STRIP_WASH: Wash = { cell: 0.3, aspect: 6, warp: 0.08, threshold: 1, edge: 0.08 };
/** Floorboards' wash, along the boards, a couple of boards wide. */
const BOARD_WASH: Wash = { cell: 0.4, aspect: 5, warp: 0.1, threshold: 1, edge: 0.1 };
/** A home wall's softer-edged wash. */
const HOME_WASH: Wash = { cell: 0.6, aspect: 3.5, warp: 0.25, threshold: 1, edge: 0.2 };

/**
 * Chalk panels (CHALK): the station's light walls, a warm chalk cream in five close tones, lighter than its decks (the
 * value plan); stone grooves, a pale lip.
 */
const CHALK = {
  tones: ["#96928A", "#A39D93", "#B0A99B", "#BCB4A3", "#C7BEAA"], base: 0.5, spread: 0.05,
  wash: FIELD_WASH, groove: "#7E7B76", lip: "#DDD5C4", lipOpacity: 0.5,
} as const satisfies Tones & Edge;
/** The wainscot, the wall's darker base (WAINSCOT): slate, umber-grey, sandstone and tan, a step under the chalk; ink grooves, a sand lip. */
const WAINSCOT = {
  tones: ["#6A6B6C", "#76716A", "#847A6E", "#928571", "#9F8E74"], base: 0.42, spread: 0.08,
  wash: STRIP_WASH, groove: "#3C4250", lip: "#C9B898", lipOpacity: 0.6,
} as const satisfies Tones & Edge;
/** Graphite structure (GRAPHITE): blue graphite to warm umber-grey; ink-blue grooves, a warm grey lip. */
const GRAPHITE = {
  tones: ["#323844", "#403F47", "#4D494B", "#5A5450", "#665D56"], base: 0.4, spread: 0.1,
  wash: STRIP_WASH, groove: "#1E2534", lip: "#9A8E80", lipOpacity: 0.85,
} as const satisfies Tones & Edge;
/** The accent strip (ACCENT_GREY): greys only, as its room's accent tints it; its wash in value alone. */
const ACCENT_GREY = {
  tones: ["#828282", "#909090", "#9C9C9C", "#A6A6A6"], base: 0.5, spread: 0.12,
  wash: STRIP_WASH, groove: "#626262", lip: "#DCDCDC", lipOpacity: 0.8,
} as const satisfies Tones & Edge;

/** Structural surfaces: painted chalk panels; satin paint on the graphite structure and the accent band. */
const PAINTED_PANEL: Finish = { rough: 0.62, metal: 0, coat: 0 };
const SATIN: Finish = { rough: 0.5, metal: 0, coat: 0 };
/**
 * The value plan's targets: the decks' luma and near-neutral chroma, the wall's and the
 * wainscot's share of the deck's mean (the wall lighter than the deck, its base a step under it), the structure's luma,
 * the walls' chroma.
 */
const FLOOR_LUMA = [118, 146] as const;
const FLOOR_CHROMA = [0, 0.08] as const;
const WALL_TO_FLOOR = { ofFloor: [1.12, 1.4] } as const;
const WAINSCOT_TO_FLOOR = { ofFloor: [0.78, 1] } as const;
const STRUCTURE = [56, 82] as const;
const FIELD_CHROMA = [0.055, 0.2] as const;

/**
 * A structural strip's band `rows` authored px tall, its bevel's shoulders in px: its targets measured over its body,
 * 6 rows in from each edge, clear of its seam grooves and lips.
 */
function band(rows: number, paint: Tones & Edge, [top, bottom, rise]: readonly [number, number, number], finish: Finish, targets: Targets) {
  return { paint, finish, height: m(rows), bevel: { top: m(top), bottom: m(bottom), rise: m(rise) }, targets: { across: [6 / rows, 1 - 6 / rows], ...targets } } as const;
}

/** Floorboards' layout: 20 boards across 4 m, 1–2 m long, joints 96 px apart at least. */
const BOARD_LAYOUT = {
  width: m(1024 / 20), length: [1, 2], stagger: m(96),
  side: { width: m(2), depth: m(2), bevel: m(6), rise: m(2), lip: m(2) },
  butt: { width: m(1.5), depth: m(1.5), bevel: m(4), rise: m(2), lip: m(1.5) },
  boardShift: 0.24, scuffRough: 0.05, scuff: SCUFF,
} as const;
/**
 * A home's enamel wall: vertical V-seams every metre, each panel its own tone, nothing horizontal. Coloured by its
 * paint (the walls' cream, sage or fleet white): its tones are the homes' wall tones as ratios to their base (the
 * cream and fleet walls' own, the sage's a little quieter), carried on a grey.
 */
const HOME_WALL_TONES = {
  tones: ["#B4B2AF", "#BCBCBA", "#C4C4C4", "#CBCBCC", "#D1D2D5"], base: 0.5, spread: 0.06,
  wash: HOME_WASH, groove: "#979591", lip: "#DBDEEA", lipOpacity: 0.56,
} as const satisfies Tones & Edge;
/** Floorboards' tones: honey oak's and walnut's ratios to their base (the oak's own, the walnut's a little quieter) on a grey. */
const BOARD_TONES = {
  tones: ["#534E51", "#6A6869", "#7C7C7C", "#8B9191", "#9AA7A9"], base: 0.5, spread: 0.08,
  wash: BOARD_WASH, groove: "#3B3941", lip: "#B9DAEC", lipOpacity: 0.36,
} as const satisfies Tones & Edge;
/**
 * A paint-coloured surface's gain: its shade moves the paint's colour by half the brush's value, as an owned colour's
 * strokes move it (paint.ts paintBake), so a paint-coloured wall or floor in its base colour paints as an owned one.
 */
const CARRIER_GAIN = [0.75, 1.25] as const;
/**
 * Flat paint, plaster and paper in `matte` (a colour tint): its gain's upper two thirds, as flat paint was painted;
 * leather runs the whole, down into its dark folds.
 */
export const FLAT_RANGE = [1 / 3, 1] as const;

/**
 * Station plating (authored as a 20 m tile at 51.2 px a metre): greys around the plate grey whose ratio to the
 * base multiplies the paint, ± 10 % across the tones (0.74 at the base).
 */
const PLATE_PX = (px: number) => px / 51.2;

// ---- finishes' and owned specials' constants ---------------------------------------------------------------------

/** The figures' metal finish: neutral gain stops from ground through horizon to sky. */
const PERSON_METAL_STOPS = [[0, 0.15], [0.3, 0.55], [0.52, 0.8], [0.545, 0.12], [0.6, 0.2], [0.625, 1.6], [0.85, 2], [1, 2.3]] as const;
/** The ships' value steps. */
const SHIP_STEPS = { levels: 6, edge: 0.22 } as const;
/** A painting's value, unstepped: its tones stand as painted down the part. */
const UNSTEPPED = { levels: 0, edge: 0 } as const;
/** Hull plating's authored px (1024 to its 6 m tile) → metres. */
const HULL_PX = (px: number) => (px * 6) / 1024;
/** Riveted hull plating's layout and relief. */
const HULL_PLATES: HullPlates = {
  tile: 6, plate: [1.5, 1], bond: 0.75, origin: [0.375, 0.5], seam: 0.02, rivet: 0.025, pitch: 0.12, inset: 0.05,
  shift: 0.04, lean: 0.02, groove: 0.8, lip: 0.08, lipWidth: HULL_PX(1.5), head: 0.03, crest: 0.1,
  depth: HULL_PX(0.7), wall: HULL_PX(2.5), rise: HULL_PX(0.5), bevel: HULL_PX(6), dome: HULL_PX(0.6),
};
/**
 * The ships' chrome and brass as a pulp illustrator paints them, up the part (at METAL_AT): a warm ground at the bottom,
 * a crisp dark horizon just above the middle, a pale sky above; METAL_HINT: polished metal keeps `paint` of its painting
 * over the plain metal's colour, at metalness `metal`.
 */
const CHROME_PAINT = ["#4E4640", "#8C7C6A", "#B39E84", "#30343E", "#3A4250", "#9AAAB8", "#D2DCE4", "#F0F4F6"] as const;
const BRASS_PAINT = ["#5A3C1E", "#9A6A30", "#C08A44", "#4A3420", "#5A4028", "#D6A85C", "#ECCB86", "#FAE6B8"] as const;
const METAL_AT = [0, 0.3, 0.52, 0.545, 0.6, 0.625, 0.85, 1] as const;
const METAL_HINT = { paint: 0.7, metal: 0.75 } as const;
/** An owned finish: its painting unstepped and unleaned, crested on its bevels as any run. */
const painting = (finish: Finish, tones: NonNullable<RunRecipe["tones"]>, extra: Partial<RunRecipe> = {}): RunRecipe =>
  run(finish, [1, 1], { steps: UNSTEPPED, tones, ...extra });
/**
 * TRIM_MACHINE.lenses in units of the glass's radius (47 sheet px): a graphite ground, a bare-metal bezel, the glass
 * in its paint's ramp.
 */
const LENS_PX = (px: number) => px / 47;

export const RECIPES = {
  /** Gloss enamel: painted hardware, the tools' colours, the station's ochre and terracotta fittings, sheet-panelled cabinets and consoles. */
  enamel: run({ rough: 0.38, metal: 0, coat: 1 }, [0.7, 1], { wear: { chips: 0.8, grime: 0.6, dust: 0.6 } }),
  /**
 * Matte: flat paint and plaster (walls of props, frames, the station's chalk and graphite kit, paper, pictures) and
 * leather (belts, gloves, boots, straps). Its gain reaches down into leather's dark folds; flat paint in a colour
 * keeps to its upper two thirds (FLAT_RANGE).
   */
  matte: run({ rough: 0.62, metal: 0, coat: 0 }, [0.55, 1], { wear: { chips: 0.6, grime: 0.7, dust: 0.7 } }),
  /** Oiled wood. */
  wood: run({ rough: 0.3, metal: 0, coat: 0.2 }, [0.7, 1]),
  /** Rough: black rubber (tyres, bellows, grips, seals) and bark. */
  rough: run({ rough: 0.85, metal: 0, coat: 0 }, [0.6, 1], { wear: { chips: 0, grime: 0.5, dust: 0.55 } }),
  /**
 * The station's deck (FLOOR_DECK): 2 m plates with chunky rounded edges and a lit lip, rivets at the plate corners, a
 * recessed ochre inlay in every other plate. Sealed: glossy enough to mirror the room softly, scuffed duller in broad
 * patches. A quiet warm grey, darker than the walls and nearly one tone (the value plan): the
 * deck carries the light's shapes and a figure's, so its own plates differ by a few percent and its strokes are faint.
   */
  "floor-deck": {
    kind: "panels",
    paint: {
      tones: ["#6C6F73", "#797B7D", "#868684", "#92908A", "#9E9A90"], base: 0.5, spread: 0.04,
      wash: FIELD_WASH, groove: "#55585E", lip: "#B4B1A9", lipOpacity: 0.4,
    },
    finish: { rough: 0.3, metal: 0, coat: 0 },
    cell: [2, 2], offset: [1, 1], bond: 0, seams: "grid",
    seam: { width: m(5), depth: m(5), bevel: m(40), rise: m(10), lip: m(2.5) },
    shift: [0.08, -0.07, -0.035, 0.05], lift: 0, brush: 0.3,
    scuffRough: 0.08, scuff: { cell: m(300), warp: m(80), levels: 3, edge: 0.12 },
    colouring: "owned",
    rivets: { radius: m(8), inset: m(34), pitch: 0, color: "#8F8C86", crest: "#C9C4B8", finish: { rough: 0.38, metal: 0.85, coat: 0 } },
    inlays: {
      size: [m(256), m(34)], radius: m(11), fromEdge: m(76), depth: m(5), bevel: m(7),
      tones: ["#B07526", "#D9A441", "#F0C66A"], spread: 0.3, groove: "#7E4E22", rough: 0.22,
    },
    targets: { luma: FLOOR_LUMA, chroma: FLOOR_CHROMA },
  },
  // ---- spatial recipes (build/textures sheets, ported field by field) ----
  /**
 * The station's chalk walls (WALL_FIELD): 2 m panels whose seams sit a metre in from the origin, rounded edges and a
 * lit lip, each panel its own tone and lighter toward its top (the one gradient a wall carries). Its stencils are decals.
   */
  "wall-field": {
    kind: "panels", paint: CHALK, finish: PAINTED_PANEL,
    cell: [2, 2], offset: [1, 1], bond: 0, seams: "grid",
    seam: { width: m(5), depth: m(4), bevel: m(30), rise: m(7), lip: m(2) },
    shift: [0.1, -0.08, -0.05, 0.05], lift: 0.1, brush: 0.4, scuffRough: 0, scuff: SCUFF,
    colouring: "owned", targets: { luma: WALL_TO_FLOOR, chroma: FIELD_CHROMA },
  },
  /**
 * The garden terrace (FLOOR_TERRACE): honed stone slabs 2 × 1 m in running bond, a soft joint and rounded edge with a
 * faint lip, each slab tilted a little and its own stone within a few percent of its neighbours'; duller in broad
 * patches. A quiet warm grey under the walls' value, as the deck is.
   */
  "floor-terrace": {
    kind: "panels",
    paint: {
      tones: ["#707275", "#7D7D7D", "#8A8985", "#96938C", "#A29E94"], base: 0.5, spread: 0.04,
      wash: FIELD_WASH, groove: "#5A5B5D", lip: "#B9B6AE", lipOpacity: 0.3,
    },
    finish: { rough: 0.34, metal: 0, coat: 0 },
    cell: [2, 1], offset: [0.5, 0.5], bond: 0.5, seams: "grid",
    seam: { width: m(5), depth: m(4), bevel: m(24), rise: m(5), lip: m(2) },
    shift: [-0.12, -0.04, 0.04, 0.12], lift: 0, tilt: 0.008, brush: 0.3,
    scuffRough: 0.07, scuff: { cell: m(256), warp: m(70), levels: 3, edge: 0.12 },
    colouring: "owned", targets: { luma: FLOOR_LUMA, chroma: FLOOR_CHROMA },
  },
  /**
 * The garden bed (GARDEN_BED): soil in broad patches of cool umber to warm rust-brown, mounded by them, clods of the
 * same soil; moss clumps mounded and piled with tufts from cool blue-green shade to warm yellow-green light; pebbles
 * scattered off the moss (no longer the sheet's one band), each its own stone with a coloured rim. Its value sits
 * between the structure's floor and the wall's.
   */
  "garden-bed": {
    kind: "ground",
    soil: {
      tones: ["#3E3532", "#523F33", "#644A37", "#76573C", "#866642"], base: 0.45, spread: 0.36,
      patches: { cell: m(300), warp: m(45), levels: 4, edge: 0.12 },
      groove: "#2E2A2C", lip: "#9A7A52", lipOpacity: 0.6, relief: m(2.5),
    },
    finish: { rough: 0.93, metal: 0, coat: 0 },
    clods: { density: 150 / 16, radius: [m(6), m(16)], relief: 0.4, tone: [0.55, 0.85] },
    moss: {
      tones: ["#3B5A4C", "#557048", "#6F8A4C", "#8FA556", "#B1BE62"], cell: m(110), warp: m(110 / 4), threshold: 0.8,
      edge: { cell: m(30), amount: 0.22 }, hue: m(360), mound: m(7), rim: m(10), lip: "#D2D27E", rough: 0.8,
      tufts: { density: 3600 / 16, radius: [m(7), m(19)], relief: 0.4, lift: 0.3, dome: 0.8 },
    },
    pebbles: {
      density: 120 / 16, radius: [m(10), m(21)], relief: 0.5,
      tones: ["#6E7684", "#9A9488", "#B8A595", "#C9BCA6", "#D8CDB8"], line: "#4A4448", crest: "#EEE6D6", rough: 0.45,
    },
    targets: { luma: [STRUCTURE[0], { ofFloor: WAINSCOT_TO_FLOOR.ofFloor[0] }] },
  },
  /**
   * A crater floor's regolith (build/terrain): moon dust, an ash grey with no sand's yellow in it, in broad patches
   * from a cool dark grey to a pale grey a breath warm, mounded by them, with clods of packed dust; stones scattered
   * through it, each its own grey with a dark rim and a lit crest. No moss: its threshold lies past any noise. Its
   * tile is wide, so stones stand a stride or two apart as on a plain, and no patch repeats within a few steps.
   */
  regolith: {
    kind: "ground",
    soil: {
      tones: ["#6F7074", "#868688", "#9D9C9A", "#B3B1AC", "#C9C6BF"], base: 0.55, spread: 0.34,
      patches: { cell: m(960), warp: m(220), levels: 4, edge: 0.2 },
      groove: "#48494D", lip: "#E6E3DB", lipOpacity: 0.5, relief: m(8),
    },
    finish: { rough: 0.95, metal: 0, coat: 0 },
    clods: { density: 1.1, radius: [m(22), m(84)], relief: 0.35, tone: [0.3, 0.8] },
    moss: {
      tones: ["#6F7074", "#868688", "#9D9C9A"], cell: m(400), warp: m(100), threshold: 8,
      edge: { cell: m(60), amount: 0.1 }, hue: m(400), mound: m(4), rim: m(8), lip: "#E6E3DB", rough: 0.95,
      tufts: { density: 1, radius: [m(8), m(16)], relief: 0.2, lift: 0.1, dome: 0.5 },
    },
    pebbles: {
      density: 0.8, radius: [m(14), m(64)], relief: 0.55,
      tones: ["#5C5D61", "#717173", "#888785", "#9D9B96"], line: "#38393D", crest: "#EEEBE3", rough: 0.6,
    },
    targets: { luma: [140, 180] },
    tile: [16, 16], brush: 0.3, rock: "scarp",
  },
  /**
   * Impact glass (Tycho's ponds): melt that pooled and set, near black under a clear gloss that mirrors the sky. The
   * regolith's painter again: broad flow bands where it ran before it set, low swellings, a pale lip on every ripple
   * crest, and bright inclusions scattered through it that glint.
   */
  "pond-glass": {
    kind: "ground",
    soil: {
      tones: ["#090C10", "#0E141B", "#141D27", "#1C2834", "#273644"], base: 0.45, spread: 0.36,
      patches: { cell: m(1500), warp: m(560), levels: 4, edge: 0.22 },
      groove: "#040608", lip: "#9DB2BE", lipOpacity: 0.55, relief: m(4),
    },
    finish: { rough: 0.07, metal: 0, coat: 1 },
    clods: { density: 0.35, radius: [m(50), m(170)], relief: 0.2, tone: [0.55, 0.95] },
    moss: {
      tones: ["#090C10", "#0E141B", "#141D27"], cell: m(400), warp: m(100), threshold: 8,
      edge: { cell: m(60), amount: 0.1 }, hue: m(400), mound: m(4), rim: m(8), lip: "#9DB2BE", rough: 0.07,
      tufts: { density: 1, radius: [m(8), m(16)], relief: 0.2, lift: 0.1, dome: 0.5 },
    },
    pebbles: {
      density: 0.7, radius: [m(4), m(14)], relief: 0.3,
      tones: ["#6F8794", "#A2B6C1", "#D2DFE6"], line: "#05070A", crest: "#FFFFFF", rough: 0.05,
    },
    targets: { luma: [8, 45] },
    tile: [16, 16], brush: 0.2,
  },
  /**
   * Tycho's rock (its standing stones and its cliffs): a dark grey stone a clear step under the dust's value, cool in
   * its darks, massive and broken, never bedded: soft masses of lighter and darker, tall chunks a few metres across
   * with a dark crack between some, and streaks down every steep face. Quiet: the form's own light and shade carry a
   * rock, and its paint only breaks the faces up. The floor's pale dust lies on every face level enough to hold it,
   * is banked where its builder says, and runs down the lighter streaks.
   */
  rock: {
    kind: "rock",
    tones: ["#3B3C42", "#4D4E53", "#606165", "#747473", "#898883"], base: 0.5, spread: 0.3, mass: 9,
    chunks: { cell: 7, warp: 1.2, levels: 3, aspect: 2, step: 0.08, cracked: 0.45 },
    groove: "#1E1F23", grooveOpacity: 0.6, crack: 0.05, lip: "#CFCDC6", lipOpacity: 0.18, lipWidth: 0.05,
    streaks: { across: 2.6, long: 34, amount: 0.22 },
    grain: { cell: 0.22, amount: 0.07 },
    dust: { tones: ["#9D9C9A", "#B3B1AC", "#C9C6BF"], from: 0.68, to: 0.85, streaked: 0.45, mottle: 0.3 },
    finish: { rough: 0.9, metal: 0, coat: 0 },
    targets: { luma: [75, 130] },
  },
  /**
   * Tycho's rim wall (build/terrain/wall.ts): the same stone seen across a crater floor, so calmer, larger and a step
   * darker, the dark its benches' pale dust stands against. Its masses are forty metres across and a little apart in
   * value; its chunks only turn a face's planes a shade. Its form (benches, proud stones, gullies) is modelled, and
   * no joint is painted: painted joints over smooth faces read as crazy paving. Its dust keeps to where the wall's
   * builder banks it: let run down the streaks it drew flames up the wall's foot.
   */
  cliff: {
    kind: "rock",
    tones: ["#3B3C42", "#4D4E53", "#606165", "#747473", "#898883"], base: 0.32, spread: 0.1, mass: 40,
    chunks: { cell: 11, warp: 0.9, levels: 3, aspect: 0.75, step: 0.035, cracked: 0 },
    groove: "#1E1F23", grooveOpacity: 0, crack: 0.05, lip: "#CFCDC6", lipOpacity: 0, lipWidth: 0.05,
    streaks: { across: 3.5, long: 46, amount: 0.08 },
    grain: { cell: 0.22, amount: 0.06 },
    dust: { tones: ["#9D9C9A", "#B3B1AC", "#C9C6BF"], from: 0.68, to: 0.85, streaked: 0.06, mottle: 0.15 },
    finish: { rough: 0.9, metal: 0, coat: 0 },
    targets: { luma: [55, 130] },
  },
  /**
   * Tycho's steep ground (build/terrain/pack.ts): a bluff's, a scarp's or the trench's face, the floor's own stone a
   * few metres to tens of metres high. One broad tone a step under the dust, its chunks turning the planes a shade and
   * fine streaks running down the fall line inside that tone; the floor's own regolith runs up onto it and breaks
   * into tongues along its streaks, and its rock creeps down onto the floor's steep foot, so neither ends at a line.
   * Its masses six metres across and a third of its range apart, with dust left to its streaks, read as dark blotches
   * smeared down the trench's walls, and painted cracks as stray scratches over the facets. Two paints meeting along
   * the grid's triangles, the floor's pocked dust against the face's own, read as a hard seam at every foot and lip.
   */
  scarp: {
    kind: "rock",
    tones: ["#3B3C42", "#4D4E53", "#606165", "#747473", "#898883"], base: 0.7, spread: 0.1, mass: 18,
    chunks: { cell: 3, warp: 0.5, levels: 4, aspect: 1.6, step: 0.06, cracked: 0 },
    groove: "#1E1F23", grooveOpacity: 0, crack: 0.04, lip: "#CFCDC6", lipOpacity: 0, lipWidth: 0.04,
    streaks: { across: 0.5, long: 5, amount: 0.12 },
    grain: { cell: 0.18, amount: 0.1 },
    dust: { tones: ["#868688", "#9D9C9A", "#B3B1AC"], from: 0.9, to: 0.98, streaked: 0.9, mottle: 0.15 },
    finish: { rough: 0.9, metal: 0, coat: 0 },
    targets: { luma: [75, 130] },
    ground: "regolith",
  },
  /**
 * The wall's bands (TRIM_STRUCTURE): `wainscot` the wall's darker base, a metre tall; `accent` a grey band its room's
 * accent tints; `rivets` a chalk band with a seam through its centre and rivets every half metre along it.
   */
  "strip-wall": {
    kind: "strip", colouring: "owned", ...band(64, CHALK, [12, 10, 5], PAINTED_PANEL, { luma: WALL_TO_FLOOR }),
    options: {
      wainscot: band(256, WAINSCOT, [26, 18, 9], PAINTED_PANEL, { luma: WAINSCOT_TO_FLOOR }),
      accent: { ...band(64, ACCENT_GREY, [12, 10, 5], SATIN, { luma: [137, 161], chroma: [0, 0.05] }), colouring: "accent" },
      rivets: { rivets: { every: m(128), radius: m(9) }, seam: true },
    },
  },
  /** The graphite structure's band: the ring beam and the kick plate. */
  "strip-graphite": { kind: "strip", colouring: "owned", ...band(128, GRAPHITE, [20, 16, 8], SATIN, { luma: STRUCTURE }) },
  /**
 * Floorboards, coloured by their paint (honey oak, walnut): varnished boards, each its own tone, a dark groove and a
 * pale lip between them.
   */
  boards: {
    kind: "boards", paint: BOARD_TONES,
    finish: { rough: 0.3, metal: 0, coat: 0.2 }, ...BOARD_LAYOUT, seams: true,
    figure: { ...BOARD_GRAIN, amount: 0.18, relief: 0 },
    colouring: "paint", gain: CARRIER_GAIN,
  },
  /** Cream and near-black tiles, half a metre, one soft grout line with a lit lip; glossy. */
  "floor-chequer": {
    kind: "panels",
    paint: {
      tones: ["#CDBFA3", "#DACDB3", "#E5DAC3", "#EEE5D2"], base: 0.55, spread: 0.08,
      wash: FIELD_WASH, groove: "#8C8274", lip: "#FBF6EA", lipOpacity: 0.7,
    },
    alternate: { tones: ["#141316", "#1E1C20", "#2A2729", "#363132"], base: 0.45, spread: 0.08, lip: "#6E6660", lipOpacity: 0.6 },
    finish: { rough: 0.22, metal: 0, coat: 0 },
    cell: [0.5, 0.5], offset: [0.25, 0.25], bond: 0, seams: "grid",
    seam: { width: m(4), depth: m(2), bevel: m(6), rise: m(2), lip: m(2) },
    shift: [-0.09, -0.03, 0.03, 0.09], lift: 0, scuffRough: 0.04, scuff: SCUFF,
    colouring: "owned", targets: { luma: [114, 138], chroma: [0.04, 0.12] },
  },
  /** The fleet style's decks: two-metre plates in two close cool greys under a satin finish. */
  "floor-fleet": {
    kind: "panels",
    paint: {
      tones: ["#7D8285", "#868B8E", "#8F9396", "#979B9D"], base: 0.5, spread: 0.06,
      wash: FIELD_WASH, groove: "#4C5256", lip: "#C9CDCE", lipOpacity: 0.5,
    },
    alternate: { tones: ["#7A7F83", "#83888B", "#8C9093", "#94989A"], base: 0.5, spread: 0.06, lip: "#BCC0C2", lipOpacity: 0.5 },
    finish: { rough: 0.35, metal: 0, coat: 0 },
    cell: [2, 2], offset: [1, 1], bond: 0, seams: "grid",
    seam: { width: m(3), depth: m(2), bevel: m(6), rise: m(1), lip: m(2) },
    shift: [-0.045, -0.015, 0.015, 0.045], lift: 0, scuffRough: 0.03, scuff: SCUFF,
    colouring: "owned", targets: { luma: [118, 146], chroma: [0, 0.06] },
  },
  /**
 * A home's enamel walls, coloured by their paint (cream, sage, fleet white): vertical V-seams every metre
 * (HOME_WALL_TONES), smooth enamel without the brush's strokes.
   */
  "home-wall": {
    kind: "panels", paint: HOME_WALL_TONES, finish: { rough: 0.55, metal: 0, coat: 0 },
    cell: [1, 1], offset: [0.5, 0], bond: 0, seams: "u",
    seam: { width: m(2), depth: m(1.5), bevel: m(6), rise: m(1), lip: m(2) },
    shift: [-0.07, -0.025, 0.025, 0.07], lift: 0, scuffRough: 0, scuff: SCUFF,
    colouring: "paint", gain: CARRIER_GAIN, brush: 0,
  },
  /**
 * Walnut wainscot panels: one board, its grain running up the panel as long painted shapes,
 * standing proud where light so a grazing lamp catches it; satin under a thin varnish. (The board layout is unused.)
   */
  "panel-walnut": {
    kind: "boards",
    paint: {
      tones: ["#43221A", "#58301F", "#6C3D27", "#80492E", "#925737"], base: 0.5, spread: 0.08,
      wash: BOARD_WASH, groove: "#2E1A12", lip: "#B98458", lipOpacity: 0,
    },
    finish: { rough: 0.4, metal: 0, coat: 0.18 }, ...BOARD_LAYOUT, seams: false, scuffRough: 0.04,
    figure: { cell: m(22), warp: m(12), levels: 3, edge: 0.12, aspect: 12, amount: 0.16, relief: m(0.6) },
    colouring: "owned", targets: { luma: [59, 83], chroma: [0.21, 0.34] },
  },
  /**
 * Faraday's enamelled hull plating: 5 × 2.5 m plates in running bond, each a few per cent lighter
 * or darker with a faint warm or cool lean, bevelled seams a darker line with a lit crest, a frame line every fourth
 * row seam doubly riveted, a row of rivets inside each plate's lower seam, some plates an inset panel, a few a hatch
 * with its rivet ring. Coloured by the paint (build/space/plating.ts `plated`: a ramp over a narrow range).
   */
  "station-plate": {
    kind: "panels",
    paint: {
      tones: ["#D5D5D5", "#DADADA", "#DFDFDF", "#E4E4E4", "#E9E9E9"], base: 0.5, spread: 0.09,
      wash: { cell: 1.2, aspect: 4, warp: 0.5, threshold: 1, edge: 0.3 },
      groove: "#BEBEBE", lip: "#E7E7E7", lipOpacity: 1,
    },
    finish: { rough: 0.55, metal: 0, coat: 0.5 },
    cell: [5, 2.5], offset: [1.25, 0.625], bond: 0.5, seams: "grid",
    seam: { width: 0.07, depth: PLATE_PX(0.9), bevel: PLATE_PX(6), rise: PLATE_PX(0.5), lip: PLATE_PX(1.5) },
    shift: [-0.21, -0.07, 0.07, 0.21], lift: 0, lean: 0.025, scuffRough: 0, scuff: SCUFF, tile: [20, 20],
    colouring: "paint", gain: [0.6, 0.88],
    rivets: { radius: 0.03, inset: 0.12, pitch: 0.36, color: "#E2E2E2", crest: "#E7E7E7", finish: { rough: 0.55, metal: 0, coat: 0.5 } },
    insets: { chance: 0.22, margin: 0.45, step: PLATE_PX(0.35), sunk: 0.035 },
    hatches: { chance: 0.08, size: 1.4, radius: 0.25, rivets: 16, ring: 0.12 },
    frameEvery: 4, frameSeam: 0.14,
  },
  // ---- finishes and owned special recipes ------------------------------------------------------------------------
  /** Bare and painted metal: brackets, frames, iron, copper, gunmetal, riveted plate on frames, rails and hoppers. */
  metal: run({ rough: 0.45, metal: 0.8, coat: 0 }, [0.55, 1], { wear: { chips: 0, grime: 0.7, dust: 0.5 } }),
  /**
 * Polished metal: an illustrated reflection in the gain, a warm ground below a crisp dark
 * horizon just past the middle and a bright sky above.
   */
  polished: run({ rough: 0.18, metal: 0.8, coat: 0 }, { stops: PERSON_METAL_STOPS }, { wear: { chips: 0, grime: 0.5, dust: 0.3 } }),
  /** Cloth: suits, rugs, curtains, upholstery. */
  cloth: run({ rough: 0.82, metal: 0, coat: 0 }, [0.6, 0.97], { wear: { chips: 0, grime: 0.6, dust: 0.4 } }),
  /** Leaves and climbers. */
  leaf: run({ rough: 0.7, metal: 0, coat: 0 }, [0.6, 1]),
  /** Dark glass behind eyes and faces, opaque glass, solar cells: no painted crest on a bevel (glass has none). */
  "dark-glass": run({ rough: 0.08, metal: 0, coat: 0 }, [0.55, 1], { edge: { lift: 0, rough: 0.08 } }),
  /** The ships' livery under a full clear coat, in value steps, over the riveted hull plating. */
  hull: run({ rough: 0.45, metal: 0, coat: 1 }, [0.7, 1], { steps: SHIP_STEPS, plates: HULL_PLATES }),
  /** Polished chrome, outside and in the homes: its painting with METAL_HINT's hint of the plain metal. */
  chrome: painting({ rough: 0.2, metal: METAL_HINT.metal, coat: 0 }, { tones: CHROME_PAINT, positions: METAL_AT, hint: "#C9D0D6", hintMix: METAL_HINT.paint }),
  /** Polished brass fittings: the chrome's hint over a warmer painting. */
  brass: painting({ rough: 0.24, metal: METAL_HINT.metal, coat: 0 }, { tones: BRASS_PAINT, positions: METAL_AT, hint: "#DDB06A", hintMix: METAL_HINT.paint }),
  /**
 * Glass canopies and windows seen from outside: deep slate to teal up the part, a pale painted band near its top (the
 * sky it reflects) over a dark line. Glass: no crest.
   */
  canopy: painting({ rough: 0.05, metal: 0, coat: 0 }, {
    tones: ["#141C28", "#24404C", "#2E5660", "#1E2A36", "#9FC4D0", "#D6EAF0", "#9FC4D0", "#2E5660"], positions: [0, 0.5, 0.72, 0.76, 0.79, 0.88, 0.94, 1],
  }, { edge: { lift: 0, rough: 0.05 } }),
  /** Foliage canopies: eight keys round the canopies, banded up their height. */
  foliage: {
    kind: "foliage",
    tones: ["#2F4A42", "#46633F", "#627E43", "#83994B", "#A8B157", "#C6C467"], keys: 8, olive: "#8A7E3E", teal: "#3E6A60",
    lean: 0.3, levels: 6, bottom: 0, top: 0.7, valueSwing: 0.08,
    finish: { rough: 0.8, metal: 0, coat: 0 },
    targets: { luma: [76, 115] },
  },
  /** The hazard hatch: ochre and graphite stripes, two to every 12 cm, in enamel. */
  hazard: { kind: "hazard", period: 0.12, light: ["ochre", 0.8], dark: ["graphite", 0.3], finish: { rough: 0.5, metal: 0, coat: 1 } },
  /** A lens in its bezel, glowing in its paint's ramp (MACHINE_LENSES). */
  lens: {
    kind: "lens", cell: LENS_PX(64), bezel: LENS_PX(60), round: LENS_PX(9), bezelRise: LENS_PX(9), lensRise: LENS_PX(8), seatRise: LENS_PX(0.35 * 9),
    crest: "#F2E8DA", crestFrom: LENS_PX(0.35 * 9), crestWidth: LENS_PX(2.5), crestOpacity: 0.7, seat: "#1E2836", seatWidth: LENS_PX(2.5),
    groundTone: ["graphite", 0.2], metalTone: ["graphite", 0.6],
    iris: { at: 0.78, width: 0.09, depth: 0.18 }, glow: { levels: 6, edge: 0.2 }, lip: { from: LENS_PX(1), width: LENS_PX(3) },
    finish: { rough: 0.55, metal: 0, coat: 0 }, bezelFinish: { rough: 0.3, metal: 0.9, coat: 0 }, glass: { rough: 0.06, metal: 0, coat: 0 },
  },
} as const satisfies Readonly<Record<string, Recipe>>;

export type RecipeId = keyof typeof RECIPES;
export const RECIPE_IDS = Object.keys(RECIPES) as RecipeId[];
export const isRecipeId = (id: string): id is RecipeId => id in RECIPES;
/** What a paint names: a recipe, or one of a recipe's options (`<recipe>.<option>`, StripRecipe `options`). */
export type RecipeRef = { [Id in RecipeId]: (typeof RECIPES)[Id] extends { options: infer O } ? `${Id}.${keyof O & string}` : Id }[RecipeId];
/** Every recipe table row, in order: each recipe, or each of its options. */
export const RECIPE_REFS: readonly RecipeRef[] = RECIPE_IDS.flatMap(id => {
  const recipe: Recipe = RECIPES[id];
  return (recipe.kind === "strip" && recipe.options ? Object.keys(recipe.options).map(option => `${id}.${option}`) : [id]) as RecipeRef[];
});
/** Each ref's row in the recipe table (encodeRecipes). */
export const RECIPE_INDEX = Object.fromEntries(RECIPE_REFS.map((ref, i) => [ref, i])) as Record<RecipeRef, number>;
export const isRecipeRef = (ref: string): ref is RecipeRef => ref in RECIPE_INDEX;
/** The recipe a ref names. */
export const refRecipe = (ref: RecipeRef): RecipeId => ref.split(".")[0] as RecipeId;
/** The recipe a ref paints with: the recipe, or its option over it. */
export function recipeOf(ref: RecipeRef): Recipe {
  const [id, option] = ref.split(".") as [RecipeId, string | undefined];
  const recipe: Recipe = RECIPES[id];
  return option && recipe.kind === "strip" ? { ...recipe, ...recipe.options![option] } : recipe;
}
/**
 * A finish-coloured recipe: its colour comes from the paint (a ramp, or a colour, worn or scheme tint), not from itself
 *— a finish (`run` without tones of its own), paint-coloured panels or boards (station plating, home walls, floor
 * boards), or a lens (its glass in the paint's ramp).
 */
export const isFinish = (recipe: Recipe): boolean =>
  (recipe.kind === "run" && !("tones" in recipe && recipe.tones)) || ((recipe.kind === "panels" || recipe.kind === "boards") && recipe.colouring === "paint")
  || recipe.kind === "lens";
/** A `run` recipe: it reads value UVs (build/core/value.ts) and its parts' bevel crests (build/core/edges.ts). */
export const isRun = (recipe: Recipe): recipe is RunRecipe => recipe.kind === "run";
/**
 * The per-vertex inputs a recipe paints from beyond a surface's position, normal and paint gain (RECIPE_READS bits):
 * `uv` its UVs (never on a field or tile, which paint in the plane's metres: `surfaceReads`), `edge` its bevel crests (a
 * run), `detail` its detail coordinates (a run with plating: the hulls), `tangent` its UVs' frame on the surface (a
 * strip's slope, a lens's dome, a field kind laid off its plane). Packs carry, and the renderer reads, only these
 * (build/core/pack.ts, src/engine/material.ts).
 */
export const RECIPE_READS = { uv: 1, edge: 2, detail: 4, tangent: 8 } as const;
export function recipeReads(recipe: Recipe): number {
  const R = RECIPE_READS;
  switch (recipe.kind) {
    case "run": return R.uv | R.edge | (recipe.plates ? R.detail : 0);
    case "foliage": case "hazard": return R.uv;
    // Rock paints in space: no UVs. Its vertices' spare paint byte is its dust (RockRecipe), or its rockness as steep
    // ground's, as is a ground's that turns to rock.
    case "rock": return R.edge;
    case "ground": return R.uv | R.tangent | (recipe.rock ? R.edge : 0);
    default: return R.uv | R.tangent;
  }
}
/** What a paint's surfaces read (RECIPE_READS): its recipe's inputs, a field's or tile's none; UVs alone without a recipe. */
export function surfaceReads(paint: { family: string; recipe?: string }): number {
  const recipe = paint.recipe && isRecipeRef(paint.recipe) ? recipeOf(paint.recipe) : undefined;
  if (recipe?.kind === "rock") return recipeReads(recipe);
  if (paint.family === "field" || paint.family === "tile") return recipe?.kind === "ground" && recipe.rock ? RECIPE_READS.edge : 0;
  return recipe ? recipeReads(recipe) : RECIPE_READS.uv;
}

/** Each palette class's finish when a flat paint of it becomes a recipe (build/station/kit.ts `flat`). */
export const CLASS_RECIPE: Readonly<Record<PaletteClass, RecipeRef>> = {
  chalk: "matte", deck: "matte", slate: "matte", graphite: "matte", sage: "matte", olive: "matte", soil: "matte",
  armour: "enamel", ochre: "enamel", terracotta: "enamel", crimson: "enamel", cyan: "enamel",
  wood: "wood",
};

// ---- encoding --------------------------------------------------------------------------------------------------------

/**
 * Each recipe row's vec4 slots, by name. Kinds share the row past `kind`; paint.ts reads them through the constants
 * generated from this table, never by number.
 */
export const RECIPE_SLOTS = {
  /** Four: the coarse albedo (linear RGB) at value 0, ⅓, ⅔, 1 (recipeCoarse). */
  coarse: 0,
  /** (kind index, tone count, owned 0/1, a spatial kind's share of the brush's strokes). */
  header: 4,
  /** (roughness, metalness, coat, scuff roughness ±). */
  finish: 5,
  /** (base, spread, 0, lip opacity). */
  tone: 6,
  /** Field (cell, warp, levels, edge): a run's hue patches, the ground's soil patches. */
  patches: 7,
  /** Wash (cell, warp, threshold, edge): the panels', boards' and strips' broad wash. */
  wash: 8,
  /** (the patches' or the wash's aspect, 0, 0, hue lean). */
  lean: 9,
  /** Six: sRGB tones (w: position 0 … 1). */
  tones: 10,
  /** sRGB groove line. */
  groove: 16,
  /** sRGB lip light. */
  lip: 17,
  kind: 18,
  // panels
  panelCell: 18, // (cell u, cell v, bond, seams across u only 0/1)
  panelOffset: 19, // (offset u, offset v, lift, PANEL_FEATURES bits)
  panelSeam: 20, // (width, depth, bevel, rise)
  panelShift: 21, // (count, warm/cool lean, 0, lip width) then four shifts in panelShifts
  panelShifts: 22,
  rivets: 23, // (radius, inset, pitch, 0 none / 1)
  rivetColor: 24, // sRGB, w roughness
  rivetCrest: 25, // sRGB, w metalness
  inlay: 26, // (size u, size v, radius, depth)
  inlayPlace: 27, // (from edge, bevel, roughness, 0)
  inlayTones: 28, // three sRGB tones (w of the first: spread)
  inlayGroove: 31, // sRGB
  altTones: 26, // the alternate's four sRGB tones (w: position), in the inlay's slots (a chequer has none)
  altTone: 30, // (base, spread, 0, lip opacity)
  altLip: 31, // sRGB lip, w: tone count
  scuff: 32, // Field
  means: 33, // area shares: (groove, lip, rivets, inlays)
  fieldGain: 34, // panels and boards: (gain lo, gain hi, paint-coloured 0/1, the base tone's luminance)
  panelInsets: 35, // (chance, margin, step, sunk)
  panelHatches: 36, // (chance, size, corner radius, ring)
  panelFrame: 37, // (frame every, frame seam width, tilt, hatch rivets)
  panelAreas: 38, // area means: (inset sunk, inset groove, hatch groove, 0)
  // run
  steps: 18, // (levels, edge, 0, 0)
  gain: 20, // (lo, hi, stop count, 0)
  gainStops: 21, // four: (t, gain, t, gain)
  runEdge: 27, // (lift, roughness, 0, 0)
  runWear: 28, // (chips, grime, dust, 0)
  // boards
  boardCell: 18, // (width, length min, length max, stagger)
  boardSide: 19, // Seam (width, depth, bevel, rise)
  boardButt: 20, // Seam (width, depth, bevel, rise)
  boardLook: 21, // (side lip, butt lip, board shift, seams 0/1)
  boardFigure: 22, // Field
  boardFigureLean: 23, // (aspect, amount, relief, 0)
  boardScuff: 24, // Field
  boardMeans: 25, // area shares: (groove, lip, 0, 0)
  // ground
  groundSoil: 18, // (relief, its rock's row + 1 (0: none), 0, 0)
  clods: 19, // (density, radius lo, radius hi, relief)
  clodTone: 20, // (tone lo, tone hi, 0, 0)
  moss: 21, // (cell, warp, threshold, edge amount)
  mossLook: 22, // (edge cell, mound, rim, hue cell)
  mossTones: 23, // five sRGB tones (w: position)
  mossLip: 28, // sRGB, w: tone count
  tufts: 29, // (density, radius lo, radius hi, relief)
  tuftLook: 30, // (lift, dome, moss roughness, 0)
  pebbles: 31, // (density, radius lo, radius hi, relief)
  pebbleTones: 32, // five sRGB tones
  pebbleLine: 37, // sRGB, w: tone count
  pebbleCrest: 38, // sRGB, w: roughness
  groundMeans: 39, // area shares: (moss, pebbles, clods, tufts within the moss)
  // strip
  stripShape: 18, // (bevel top, bevel bottom, bevel rise, height)
  stripRivets: 19, // (every, radius, 0 none / 1, centre seam 0/1)
  // run, past its steps and gain
  runHint: 32, // the plain metal's linear RGB under an owned painting, w: the painting's share (1: none)
  runTones: 33, // eight sRGB tones of an owned painting (w: position)
  plateGrid: 41, // (plate u, plate v, bond, tile)
  plateOrigin: 42, // (origin u, origin v, seam half-width, wall)
  plateRivets: 43, // (inset, radius, along u count, along v count)
  plateShade: 44, // (shift, lean, groove line, 0)
  plateLight: 45, // (lip, lip width, head, crest)
  plateForm: 46, // (depth, rise, bevel, dome)
  plateMeans: 47, // area shares: (seam line, lip, rivet heads, 0 none / 1)
  // foliage (its tones in `tones`)
  foliage: 18, // (keys, lean, value swing, levels)
  foliageSpan: 19, // (bottom, top, posterise edge, 0)
  foliageOlive: 20, // sRGB
  foliageTeal: 21, // sRGB
  // hazard
  hazard: 18, // (period, 0, 0, 0)
  hazardLight: 19, // linear RGB
  hazardDark: 20, // linear RGB
  // rock (its tones in `tones`, its chunks in `patches`, its crack's line in `groove` and lit edge in `lip`; in
  // `tone` z its chunks' step; in `lean` its chunks' aspect, its masses' size m, its grain's size m and amount)
  rockStreaks: 18, // (a streak's width m, its length m, how far it moves the tone, its ground's row + 1 (0: none))
  rockLines: 19, // (crack width m, lit edge width m, crack opacity, –)
  rockDust: 20, // (the normal's rise where dust begins to lie, where it lies whole, how far the streaks move it, its mottle)
  rockDustTones: 21, // three sRGB tones (w: position)
  // lens (lens units: the glass's radius)
  lensShape: 18, // (bezel, round, bezel rise, lens rise)
  lensBands: 19, // (seat rise, crest from, crest width, seat line width)
  lensGround: 20, // linear RGB, w roughness
  lensBezel: 21, // linear RGB, w roughness
  lensCrest: 22, // sRGB, w opacity
  lensSeat: 23, // sRGB seat line, w the bezel's metalness
  lensGlass: 24, // (iris at, iris width, iris depth, the glass's roughness): it glows in its paint's ramp
  lensGlow: 25, // (levels, edge, lip from, lip width)
  // every kind, past the kinds' own slots
  tile: 48, // its tile (tileLayout): (layer, band top, band rows, period along u), the band's as shares of the layer; layer −1: none
  tileMore: 49, // (period along v (0: a band, clamped across), 0, 0, 0)
} as const;
/** The panels kind's optional features, as bits in its row (RECIPE_SLOTS.panelOffset w). */
export const PANEL_FEATURES = { inlays: 1, alternate: 2, insets: 4, hatches: 8 } as const;

// ---- tiles -----------------------------------------------------------------------------------------------------------

/**
 * Where a recipe's paint is baked (PAINT_TILE): its layer, its band's first row and its rows (a field and a hull's
 * plating fill their layer), and its period (m) along u and v (0: a band, read at its value and clamped across).
 */
export interface PaintTile { layer: number; top: number; rows: number; period: readonly [number, number] }

let layout: { tiles: Partial<Record<RecipeRef, PaintTile>>; layers: number } | undefined;
/**
 * Every baked row's tile: the field kinds and the hulls' plating a layer each, then the strips' bands (each option its
 * own) packed down the layers left. A run without plating is flat colour and bakes nothing.
 */
export function tileLayout(): { tiles: Partial<Record<RecipeRef, PaintTile>>; layers: number } {
  if (layout) return layout;
  const { size, pad, along } = PAINT_TILE;
  const tiles: Partial<Record<RecipeRef, PaintTile>> = {};
  let layers = 0;
  for (const ref of RECIPE_REFS) {
    const recipe = recipeOf(ref);
    if (recipe.kind === "panels" || recipe.kind === "boards" || recipe.kind === "ground") {
      tiles[ref] = { layer: layers++, top: 0, rows: size, period: recipe.tile ?? PAINT_TILE.field };
    } else if (isRun(recipe) && recipe.plates) {
      const { tile } = recipe.plates;
      tiles[ref] = { layer: layers++, top: 0, rows: size, period: [tile, tile] };
    }
  }
  let layer = -1, y: number = size;
  for (const ref of RECIPE_REFS) {
    const recipe = recipeOf(ref);
    if (recipe.kind !== "strip") continue;
    // A strip keeps its sheet's 256 rows a metre (as along u).
    const rows = (recipe.height * size) / along;
    if (y + rows + 2 * pad > size) { layer = layers++; y = 0; }
    tiles[ref] = { layer, top: y + pad, rows, period: [along, 0] };
    y += rows + 2 * pad;
  }
  layout = { tiles, layers };
  return layout;
}

/**
 * What each tile layer bakes, for the renderer's bakes: the recipe's row and the rows it covers (a field's or a
 * plating's the whole layer; a band its rows and padding).
 */
export function tileDraws(): { recipe: number; top: number; rows: number }[][] {
  const { layers, tiles } = tileLayout();
  const draws: { recipe: number; top: number; rows: number }[][] = Array.from({ length: layers }, () => []);
  RECIPE_REFS.forEach((ref, recipe) => {
    const tile = tiles[ref];
    if (!tile) return;
    const band = tile.period[1] === 0 ? PAINT_TILE.pad : 0;
    draws[tile.layer]!.push({ recipe, top: tile.top - band, rows: tile.rows + 2 * band });
  });
  return draws;
}

export const MAX_TONES = 6;
export const MAX_STOPS = 8;

function srgb(hex: Hex): Rgb {
  const v = Number.parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** Tones evenly spaced (or at `positions`) at f, interpolated on sRGB values, linear out. */
export function toneColor(tones: readonly Hex[], f: number, positions?: readonly number[]): Rgb {
  const at = positions ?? tones.map((_, k) => k / (tones.length - 1));
  const t = Math.min(1, Math.max(0, f));
  let k = 0;
  while (k < tones.length - 2 && t > at[k + 1]!) k++;
  const w = Math.min(1, Math.max(0, (t - at[k]!) / (at[k + 1]! - at[k]!)));
  const a = srgb(tones[k]!), b = srgb(tones[k + 1]!);
  return [0, 1, 2].map(c => toLinear(a[c]! + (b[c]! - a[c]!) * w)) as Rgb;
}
/** A PALETTE ramp at t (stops at 0, 0.55, 1), interpolated in sRGB, linear out (build/station/kit.ts `tone`). */
export function rampColor(cls: PaletteClass, t: number): Rgb {
  return toneColor(PALETTE[cls], t, [0, 0.55, 1]);
}
const mixRgb = (a: Rgb, b: Rgb, f: number): Rgb => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
export const luminance = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

/** A finish-coloured recipe's colour/worn carrier at shade t (0 … 1): a finish's gain or stops, paint-coloured panels' or boards' gain. */
export function recipeGain(recipe: Recipe, t: number): number {
  if (recipe.kind === "panels" || recipe.kind === "boards") {
    const [lo, hi] = recipe.gain ?? [1, 1];
    return lo + (hi - lo) * Math.min(1, Math.max(0, t));
  }
  if (recipe.kind !== "run") return 1;
  const { gain } = recipe;
  if (!("stops" in gain)) return gain[0] + (gain[1] - gain[0]) * Math.min(1, Math.max(0, t));
  const stops = gain.stops;
  if (t <= stops[0]![0]) return stops[0]![1];
  for (let k = 1; k < stops.length; k++)
    if (t <= stops[k]![0]) {
      const [t0, g0] = stops[k - 1]!, [t1, g1] = stops[k]!;
      return g0 + ((g1 - g0) * (t - t0)) / (t1 - t0);
    }
  return stops[stops.length - 1]![1];
}

/** Box-filtered share of a cell (cu × cv) its seams' band [from, to] m out from each edge covers, on both axes or u alone. */
function bandShare(cu: number, cv: number, from: number, to: number, grid: boolean): number {
  const inner = (d: number) => Math.max(0, 1 - (2 * d) / cu) * (grid ? Math.max(0, 1 - (2 * d) / cv) : 1);
  return inner(from) - inner(to);
}

/**
 * A panels recipe's area shares: its grooves (seams, frame seams, inset and hatch edges), its lips, its rivets (corners,
 * rows and hatch rings) and its inlays; and its inset panels' sunk area, their edges' groove and the hatches' groove.
 */
function panelMeans(recipe: PanelsRecipe): { means: [number, number, number, number]; areas: [number, number, number, number] } {
  const [cu, cv] = recipe.cell, grid = recipe.seams === "grid", g = recipe.seam.width / 2, area = cu * cv;
  let rivetCount = 0;
  if (recipe.rivets && recipe.rivets.pitch > 0) {
    const span = cu - 2 * recipe.rivets.inset;
    rivetCount = (Math.max(1, Math.round(span / recipe.rivets.pitch)) + 1) * (1 + (recipe.frameEvery ? 1 / recipe.frameEvery : 0));
  } else if (recipe.rivets) rivetCount = 4;
  if (recipe.hatches) rivetCount += recipe.hatches.chance * recipe.hatches.rivets;
  const rivets = recipe.rivets ? (rivetCount * Math.PI * recipe.rivets.radius ** 2) / area : 0;
  const inlays = recipe.inlays ? (0.5 * (recipe.inlays.size[0] * recipe.inlays.size[1])) / area : 0;
  const frame = recipe.frameEvery && recipe.frameSeam ? (recipe.frameSeam - recipe.seam.width) / (cv * recipe.frameEvery) : 0;
  let sunk = 0, insetGroove = 0, hatchGroove = 0;
  if (recipe.insets) {
    const iu = cu - 2 * recipe.insets.margin, iv = cv - 2 * recipe.insets.margin;
    sunk = (recipe.insets.chance * iu * iv) / area;
    insetGroove = (recipe.insets.chance * 2 * (iu + iv) * 0.6 * recipe.seam.width * 0.6) / area;
  }
  if (recipe.hatches) {
    const { chance, size, radius } = recipe.hatches;
    hatchGroove = (chance * (4 * size - (8 - 2 * Math.PI) * radius) * recipe.seam.width) / area;
  }
  return {
    means: [bandShare(cu, cv, 0, g, grid) + frame + insetGroove + hatchGroove, bandShare(cu, cv, g, g + recipe.seam.lip, grid), rivets, inlays],
    areas: [sunk, insetGroove, hatchGroove, 0],
  };
}

/** A world sheet's pixel: the strips' bevels keep the seams and lips they were drawn with in it. */
const SHEET_PX = 1 / 256;
/** A strip's seam grooves (one sheet row at its top, two at its bottom), the lip on its crests (three rows). */
export const STRIP_SEAM = { top: SHEET_PX, bottom: 2 * SHEET_PX, depth: 2 * SHEET_PX, lip: 3 * SHEET_PX } as const;

/**
 * Where a strip's row `s` m down its height is groove or lip: its bevel's coverage, unfiltered. The shader paints the
 * same band with its relief.
 */
function stripSection(recipe: StripRecipe, s: number): { lip: number; groove: number } {
  const h = recipe.height, band = (d: number, from: number, width: number) => (d >= from && d < from + width ? 1 : 0);
  if (s < STRIP_SEAM.top || s >= h - STRIP_SEAM.bottom || (recipe.seam && Math.abs(s - h / 2) < SHEET_PX)) return { lip: 0, groove: 1 };
  return { lip: Math.max(band(s - STRIP_SEAM.top, 0, STRIP_SEAM.lip), band(h - STRIP_SEAM.bottom - s, 0, STRIP_SEAM.lip)), groove: 0 };
}

/** A boards recipe's area shares: its grooves and its lips (side seams across u, butt joints along v). */
function boardMeans(recipe: BoardsRecipe): [number, number] {
  if (!recipe.seams) return [0, 0];
  const length = (recipe.length[0] + recipe.length[1]) / 2;
  return [recipe.side.width / recipe.width + recipe.butt.width / length, (2 * recipe.side.lip) / recipe.width + (2 * recipe.butt.lip) / length];
}

/** A ground recipe's area shares: its moss, its pebbles (off the moss), its clods and its tufts within the moss. */
function groundMeans(recipe: GroundRecipe): [number, number, number, number] {
  const { moss, pebbles, clods } = recipe;
  // The moss field is unit noise plus its edge noise; its share over the threshold, by the logistic normal CDF.
  const mossShare = 1 / (1 + Math.exp((1.702 * moss.threshold) / Math.hypot(1, moss.edge.amount)));
  /** E[r²] of a radius drawn lo + (hi − lo) uᵖ. */
  const r2 = ([lo, hi]: readonly [number, number], p: number) => lo * lo + (2 * lo * (hi - lo)) / (p + 1) + (hi - lo) ** 2 / (2 * p + 1);
  // Squashes as the sheet's lumps: pebbles 0.6–0.9, clods 0.55–0.9, tufts 0.75–1.
  const pebbleShare = pebbles.density * Math.PI * r2(pebbles.radius, 1.5) * 0.75 * (1 - mossShare);
  const clodShare = clods.density * Math.PI * r2(clods.radius, 2) * 0.725;
  const tuftShare = 1 - Math.exp(-moss.tufts.density * Math.PI * r2(moss.tufts.radius, 1) * 0.875);
  return [mossShare, pebbleShare, clodShare, tuftShare];
}

/** An owned painting's colour (linear) at value t: its tones there, `hintMix` of the way from its plain metal. */
function paintingColor(tones: NonNullable<RunRecipe["tones"]>, t: number): Rgb {
  const painted = toneColor(tones.tones, t, tones.positions);
  return tones.hint ? mixRgb(linearColor(tones.hint) as Rgb, painted, tones.hintMix ?? 1) : painted;
}

/** Earth's soft posterisation: `levels` flat steps of 0 … 1, their edges `edge` of a step wide. */
function posteriseValue(v: number, levels: number, edge: number): number {
  const scaled = Math.min(1, Math.max(0, v)) * (levels - 1), step = Math.floor(scaled), x = Math.min(1, Math.max(0, (scaled - step - 0.5 + edge) / (2 * edge)));
  return (step + x * x * (3 - 2 * x)) / (levels - 1);
}

/** Foliage key `key`'s colour (linear) at height t: its banded tones, leaning olive or teal. */
function foliageKey(recipe: FoliageRecipe, key: number, t: number): Rgb {
  const phase = (2 * Math.PI * key) / recipe.keys, lean = recipe.lean * Math.sin(phase), shift = recipe.valueSwing * Math.cos(phase + 1);
  return mixRgb(toneColor(recipe.tones, posteriseValue(t + shift, recipe.levels, 0.2)), linearColor(lean > 0 ? recipe.olive : recipe.teal) as Rgb, Math.abs(lean));
}

/**
 * A lens's colour (linear) at `r` lens units from its centre, its glass in `ramp`, unfiltered (machine.ts trimMachine's
 * lens row; tools/recipes measures by it).
 */
export function lensColor(recipe: LensRecipe, ramp: PaletteClass, r: number): Rgb {
  if (r >= recipe.bezel) return rampColor(...recipe.groundTone);
  if (r >= 1) {
    const crest = r <= recipe.bezel - recipe.crestFrom && r >= recipe.bezel - recipe.crestFrom - recipe.crestWidth ? recipe.crestOpacity : 0;
    const metal = mixRgb(rampColor(...recipe.metalTone), linearColor(recipe.crest) as Rgb, crest);
    return r - 1 <= recipe.seatWidth ? linearColor(recipe.seat) as Rgb : metal;
  }
  const iris = Math.exp(-(((r - recipe.iris.at) / recipe.iris.width) ** 2));
  return rampColor(ramp, posteriseValue(1.02 - 0.75 * r ** 1.4 - recipe.iris.depth * iris, recipe.glow.levels, recipe.glow.edge));
}

/** The recipe's coarse albedo (linear) at value 0 … 1: what a pixel far off, GI and the baker see of it uncoloured. */
export function recipeCoarse(ref: RecipeRef, value: number): Rgb {
  const recipe = recipeOf(ref);
  if (recipe.kind === "run") {
    if (recipe.tones) return paintingColor(recipe.tones, value);
    const g = recipeGain(recipe, value);
    return [g, g, g];
  }
  if (recipe.kind === "foliage") {
    // The mean over the keys at that height.
    const t = recipe.bottom + (recipe.top - recipe.bottom) * Math.min(1, Math.max(0, value));
    const sum: Rgb = [0, 0, 0];
    for (let k = 0; k < recipe.keys; k++) foliageKey(recipe, k, t).forEach((c, i) => (sum[i as 0 | 1 | 2] += c / recipe.keys));
    return sum;
  }
  if (recipe.kind === "hazard") return mixRgb(rampColor(...recipe.light), rampColor(...recipe.dark), 0.5);
  // A lens far off is its paint's ramp (paintCoarse).
  if (recipe.kind === "lens") return [1, 1, 1];
  if (recipe.kind === "boards") {
    const [groove, lip] = boardMeans(recipe), paint = recipe.paint, base = toneColor(paint.tones, paint.base);
    const face = mixRgb(base, linearColor(paint.lip) as Rgb, paint.lipOpacity * lip);
    const coarse = mixRgb(face, linearColor(paint.groove) as Rgb, groove);
    if (recipe.colouring === "owned") return coarse;
    // Paint-coloured: the carrier at the value × the boards' mean against their base tone.
    const g = (recipeGain(recipe, value) * luminance(coarse)) / luminance(base);
    return [g, g, g];
  }
  // Rock far off: its middle tone.
  if (recipe.kind === "rock") return toneColor(recipe.tones, recipe.base);
  if (recipe.kind === "ground") {
    const [mossShare, pebbleShare, clodShare, tuftShare] = groundMeans(recipe), { soil, moss, pebbles, clods } = recipe;
    const pebble = pebbles.tones.map((_, k) => toneColor(pebbles.tones, k / (pebbles.tones.length - 1)))
      .reduce((sum, c) => [sum[0] + c[0] / pebbles.tones.length, sum[1] + c[1] / pebbles.tones.length, sum[2] + c[2] / pebbles.tones.length], [0, 0, 0] as Rgb);
    const mossColour = mixRgb(toneColor(moss.tones, 0.3), toneColor(moss.tones, 0.3 + moss.tufts.lift * 0.5 + 0.125 + 0.04), tuftShare);
    let ground = mixRgb(toneColor(soil.tones, soil.base), toneColor(soil.tones, (clods.tone[0] + clods.tone[1]) / 2), clodShare);
    ground = mixRgb(ground, pebble, pebbleShare);
    return mixRgb(ground, mossColour, mossShare);
  }
  if (recipe.kind === "strip") {
    const paint = recipe.paint, face = toneColor(paint.tones, paint.base), lip = linearColor(paint.lip) as Rgb, groove = linearColor(paint.groove) as Rgb;
    const rows = 2048;
    let sum: Rgb = [0, 0, 0];
    for (let k = 0; k < rows; k++) {
      const section = stripSection(recipe, ((k + 0.5) / rows) * recipe.height);
      const c = mixRgb(mixRgb(face, lip, paint.lipOpacity * section.lip), groove, section.groove);
      sum = [sum[0] + c[0] / rows, sum[1] + c[1] / rows, sum[2] + c[2] / rows];
    }
    if (!recipe.rivets) return sum;
    return mixRgb(sum, toneColor(paint.tones, 0.85), (Math.PI * recipe.rivets.radius ** 2) / (recipe.rivets.every * recipe.height));
  }
  const { means, areas } = panelMeans(recipe), paint = recipe.paint;
  const meanShift = recipe.shift.reduce((sum, s) => sum + s, 0) / recipe.shift.length;
  let face = mixRgb(toneColor(paint.tones, paint.base + meanShift), linearColor(paint.lip) as Rgb, paint.lipOpacity * means[1]);
  if (recipe.alternate) {
    const alt = recipe.alternate;
    face = mixRgb(face, mixRgb(toneColor(alt.tones, alt.base + meanShift), linearColor(alt.lip) as Rgb, alt.lipOpacity * means[1]), 0.5);
  }
  if (recipe.insets) face = face.map(c => c * (1 - recipe.insets!.sunk * areas[0])) as Rgb;
  if (recipe.rivets) face = mixRgb(face, linearColor(recipe.rivets.color) as Rgb, means[2]);
  if (recipe.inlays) face = mixRgb(face, toneColor(recipe.inlays.tones, 0.5, [0, 0.5, 1]), means[3]);
  const coarse = mixRgb(face, linearColor(paint.groove) as Rgb, means[0]);
  if (recipe.colouring === "owned") return coarse;
  // Paint-coloured: the carrier at the value × the plating's mean against its base tone.
  const g = (recipeGain(recipe, value) * luminance(coarse)) / luminance(toneColor(paint.tones, paint.base));
  return [g, g, g];
}

/** The scheme's stand-in colours where none is known (the baker): a mid grey. */
const NEUTRAL: Rgb = [0.5, 0.5, 0.5];

/**
 * A paint's coarse colour (linear) at value 0 … 1, its colour source applied: the CPU baker's albedo. `accent` is the
 * room's accent; a worn or scheme tint, which only an instance knows, reads `tints` (mid grey by default).
 */
export function paintCoarse(paint: Paint, value: number, accent: readonly number[], tints: readonly (readonly number[])[] = [NEUTRAL, NEUTRAL, NEUTRAL]): Rgb {
  if (!paint.recipe || !isRecipeRef(paint.recipe)) throw new Error(`paintCoarse: ${paint.recipe ?? "no recipe"}`);
  const recipe = recipeOf(paint.recipe);
  const coarse = recipeCoarse(paint.recipe, value);
  if (!isFinish(recipe)) {
    if (paint.tint === "accent") { const grey = luminance(coarse) * 2; return [grey * accent[0]!, grey * accent[1]!, grey * accent[2]!]; }
    return coarse;
  }
  const [lo, hi] = paint.range ?? [0, 1];
  // A finish's shade is its value; paint-coloured panels and boards, and a lens, sit mid-range, wherever their UVs run.
  const t = Math.min(1, Math.max(0, lo + (hi - lo) * (recipe.kind === "run" ? value : 0.5)));
  if (paint.ramp && !paint.tint) return rampColor(paint.ramp, t);
  const scheme = (c: readonly number[]) => c.map(v => v * (0.48 + 0.32 * t)) as Rgb;
  switch (paint.tint) {
    case "colour": case "worn": {
      const color = paint.color ? linearColor(paint.color) : tints[0]!;
      const g = recipeGain(recipe, t);
      return [color[0]! * g, color[1]! * g, color[2]! * g];
    }
    case "schemePrimary": return scheme(tints[0]!);
    case "schemeSecondary": return scheme(tints[1]!);
    case "schemeAccent": return scheme(tints[2]!);
    default: return coarse;
  }
}

/** An encoded recipe table: `width` × `height` rgba32float texels. */
export interface RecipeTable { data: Float32Array; width: number; height: number }
/**
 * Every recipe as a row of RECIPE_VEC4S vec4s (RECIPE_SLOTS), then the palette row: each class's three ramp stops
 * (linear), class-major. rgba32float, `width` × `height` texels. Without `tiles` (before they have loaded, or on a GPU
 * that cannot read them) no recipe names a tile, and every surface paints in its flat colour. Both tables are made at the
 * first ask, which the renderer makes while loading, so the tiles' later arrival finds its table made; the tables are
 * shared: read, never written.
 */
export function encodeRecipes(tiles = true): RecipeTable {
  encoded ??= { flat: encodeTable(false), tiled: encodeTable(true) };
  return tiles ? encoded.tiled : encoded.flat;
}
let encoded: { flat: RecipeTable; tiled: RecipeTable } | undefined;
function encodeTable(tiles: boolean): RecipeTable {
  const width = RECIPE_VEC4S, height = RECIPE_REFS.length + 1;
  const data = new Float32Array(width * height * 4);
  RECIPE_REFS.forEach((ref, row) => data.set(recipeRow(ref, tiles), row * width * 4));
  const palette = height - 1;
  PALETTE_CLASSES.forEach((cls, c) => PALETTE[cls].forEach((hex, s) => data.set([...linearColor(hex), 1], (palette * width + c * 3 + s) * 4)));
  return { data, width, height };
}

/** One recipe table row (`tiles`: naming its tile, if it has one). */
export function recipeRow(id: RecipeRef, tiles = true): Float32Array {
  const recipe = recipeOf(id);
  const row = new Float32Array(RECIPE_VEC4S * 4);
  const put = (slot: number, values: readonly number[]) => row.set(values.slice(0, 4), slot * 4);
  const field = (f: Field) => [f.cell, f.warp, f.levels, f.edge];
  const S = RECIPE_SLOTS;
  for (let k = 0; k < 4; k++) put(S.coarse + k, recipeCoarse(id, k / 3));
  const owned = !isFinish(recipe);
  put(S.finish, [recipe.finish.rough, recipe.finish.metal, recipe.finish.coat, recipe.kind === "panels" || recipe.kind === "boards" ? recipe.scuffRough : 0]);
  const tones = (slot: number, list: readonly Hex[]) => list.forEach((hex, k) => put(slot + k, [...srgb(hex), k / (list.length - 1)]));
  /** Another recipe's row, as a recipe names it (a rock's ground, a ground's rock). */
  const rowOf = (ref: string): number => {
    if (!isRecipeRef(ref)) throw new Error(`recipe ${id} names ${ref}, which is no recipe`);
    return RECIPE_INDEX[ref];
  };
  /** A spatial kind's paint: its tones, their place, its wash (the ground: its soil patches) with its aspect, its groove and lip. */
  const painted = (toned: Omit<Tones, "wash"> & Edge & ({ wash: Wash } | { patches: Field })) => {
    put(S.header, [RECIPE_KINDS.indexOf(recipe.kind), toned.tones.length, owned ? 1 : 0, recipe.kind === "panels" || recipe.kind === "ground" ? recipe.brush ?? 1 : 1]);
    put(S.tone, [toned.base, toned.spread, 0, toned.lipOpacity]);
    if ("wash" in toned) {
      const { cell, warp, threshold, edge, aspect } = toned.wash;
      put(S.wash, [cell, warp, threshold, edge]);
      put(S.lean, [aspect, 0, 0, 0]);
    } else {
      put(S.patches, field(toned.patches));
      put(S.lean, [toned.patches.aspect ?? 1, 0, 0, 0]);
    }
    tones(S.tones, toned.tones);
    put(S.groove, [...srgb(toned.groove), 0]);
    put(S.lip, [...srgb(toned.lip), 0]);
  };
  if (recipe.kind === "panels") {
    const paint = recipe.paint;
    painted(paint);
    const features = (recipe.inlays ? PANEL_FEATURES.inlays : 0) | (recipe.alternate ? PANEL_FEATURES.alternate : 0)
      | (recipe.insets ? PANEL_FEATURES.insets : 0) | (recipe.hatches ? PANEL_FEATURES.hatches : 0);
    put(S.panelCell, [recipe.cell[0], recipe.cell[1], recipe.bond, recipe.seams === "u" ? 1 : 0]);
    put(S.panelOffset, [recipe.offset[0], recipe.offset[1], recipe.lift, features]);
    put(S.panelSeam, [recipe.seam.width, recipe.seam.depth, recipe.seam.bevel, recipe.seam.rise]);
    put(S.panelShift, [recipe.shift.length, recipe.lean ?? 0, 0, recipe.seam.lip]);
    put(S.panelShifts, [...recipe.shift]);
    if (recipe.rivets) {
      const r = recipe.rivets;
      put(S.rivets, [r.radius, r.inset, r.pitch, 1]);
      put(S.rivetColor, [...srgb(r.color), r.finish.rough]);
      put(S.rivetCrest, [...srgb(r.crest), r.finish.metal]);
    }
    if (recipe.inlays) {
      const n = recipe.inlays;
      put(S.inlay, [n.size[0], n.size[1], n.radius, n.depth]);
      put(S.inlayPlace, [n.fromEdge, n.bevel, n.rough, 0]);
      n.tones.forEach((hex, k) => put(S.inlayTones + k, [...srgb(hex), k === 0 ? n.spread : 0]));
      put(S.inlayGroove, [...srgb(n.groove), 0]);
    }
    if (recipe.alternate) {
      const alt = recipe.alternate;
      tones(S.altTones, alt.tones);
      put(S.altTone, [alt.base, alt.spread, 0, alt.lipOpacity]);
      put(S.altLip, [...srgb(alt.lip), alt.tones.length]);
    }
    put(S.scuff, field(recipe.scuff));
    const { means, areas } = panelMeans(recipe);
    put(S.means, means);
    put(S.panelAreas, areas);
    put(S.fieldGain, [recipe.gain?.[0] ?? 1, recipe.gain?.[1] ?? 1, recipe.colouring === "paint" ? 1 : 0, luminance(toneColor(paint.tones, paint.base))]);
    if (recipe.insets) put(S.panelInsets, [recipe.insets.chance, recipe.insets.margin, recipe.insets.step, recipe.insets.sunk]);
    if (recipe.hatches) put(S.panelHatches, [recipe.hatches.chance, recipe.hatches.size, recipe.hatches.radius, recipe.hatches.ring]);
    put(S.panelFrame, [recipe.frameEvery ?? 0, recipe.frameSeam ?? recipe.seam.width, recipe.tilt ?? 0, recipe.hatches?.rivets ?? 0]);
  } else if (recipe.kind === "boards") {
    painted(recipe.paint);
    put(S.fieldGain, [recipe.gain?.[0] ?? 1, recipe.gain?.[1] ?? 1, recipe.colouring === "paint" ? 1 : 0, luminance(toneColor(recipe.paint.tones, recipe.paint.base))]);
    const { figure } = recipe;
    put(S.boardCell, [recipe.width, recipe.length[0], recipe.length[1], recipe.stagger]);
    put(S.boardSide, [recipe.side.width, recipe.side.depth, recipe.side.bevel, recipe.side.rise]);
    put(S.boardButt, [recipe.butt.width, recipe.butt.depth, recipe.butt.bevel, recipe.butt.rise]);
    put(S.boardLook, [recipe.side.lip, recipe.butt.lip, recipe.boardShift, recipe.seams ? 1 : 0]);
    put(S.boardFigure, field(figure));
    put(S.boardFigureLean, [figure.aspect ?? 1, figure.amount, figure.relief, 0]);
    put(S.boardScuff, field(recipe.scuff));
    put(S.boardMeans, [...boardMeans(recipe), 0, 0]);
  } else if (recipe.kind === "ground") {
    const { soil, clods, moss, pebbles } = recipe;
    painted(soil);
    put(S.groundSoil, [soil.relief, recipe.rock ? rowOf(recipe.rock) + 1 : 0, 0, 0]);
    put(S.clods, [clods.density, clods.radius[0], clods.radius[1], clods.relief]);
    put(S.clodTone, [clods.tone[0], clods.tone[1], 0, 0]);
    put(S.moss, [moss.cell, moss.warp, moss.threshold, moss.edge.amount]);
    put(S.mossLook, [moss.edge.cell, moss.mound, moss.rim, moss.hue]);
    tones(S.mossTones, moss.tones);
    put(S.mossLip, [...srgb(moss.lip), moss.tones.length]);
    put(S.tufts, [moss.tufts.density, moss.tufts.radius[0], moss.tufts.radius[1], moss.tufts.relief]);
    put(S.tuftLook, [moss.tufts.lift, moss.tufts.dome, moss.rough, 0]);
    put(S.pebbles, [pebbles.density, pebbles.radius[0], pebbles.radius[1], pebbles.relief]);
    tones(S.pebbleTones, pebbles.tones);
    put(S.pebbleLine, [...srgb(pebbles.line), pebbles.tones.length]);
    put(S.pebbleCrest, [...srgb(pebbles.crest), pebbles.rough]);
    put(S.groundMeans, groundMeans(recipe));
  } else if (recipe.kind === "strip") {
    painted(recipe.paint);
    put(S.stripShape, [recipe.bevel.top, recipe.bevel.bottom, recipe.bevel.rise, recipe.height]);
    put(S.stripRivets, [recipe.rivets?.every ?? 0, recipe.rivets?.radius ?? 0, recipe.rivets ? 1 : 0, recipe.seam ? 1 : 0]);
  } else if (recipe.kind === "foliage") {
    put(S.header, [RECIPE_KINDS.indexOf(recipe.kind), recipe.tones.length, 1, 0]);
    put(S.lean, [1, 0, 0, 0]);
    tones(S.tones, recipe.tones);
    put(S.foliage, [recipe.keys, recipe.lean, recipe.valueSwing, recipe.levels]);
    put(S.foliageSpan, [recipe.bottom, recipe.top, 0.2, 0]);
    put(S.foliageOlive, [...srgb(recipe.olive), 0]);
    put(S.foliageTeal, [...srgb(recipe.teal), 0]);
  } else if (recipe.kind === "rock") {
    put(S.header, [RECIPE_KINDS.indexOf(recipe.kind), recipe.tones.length, 1, 0]);
    put(S.tone, [recipe.base, recipe.spread, recipe.chunks.step, recipe.lipOpacity]);
    put(S.patches, [recipe.chunks.cell, recipe.chunks.warp, recipe.chunks.levels, recipe.chunks.cracked]);
    put(S.lean, [recipe.chunks.aspect, recipe.mass, recipe.grain.cell, recipe.grain.amount]);
    tones(S.tones, recipe.tones);
    put(S.groove, [...srgb(recipe.groove), 0]);
    put(S.lip, [...srgb(recipe.lip), 0]);
    put(S.rockStreaks, [recipe.streaks.across, recipe.streaks.long, recipe.streaks.amount, recipe.ground ? rowOf(recipe.ground) + 1 : 0]);
    put(S.rockLines, [recipe.crack, recipe.lipWidth, recipe.grooveOpacity, 0]);
    put(S.rockDust, [recipe.dust.from, recipe.dust.to, recipe.dust.streaked, recipe.dust.mottle]);
    tones(S.rockDustTones, recipe.dust.tones);
  } else if (recipe.kind === "hazard") {
    put(S.header, [RECIPE_KINDS.indexOf(recipe.kind), 0, 1, 0]);
    put(S.lean, [1, 0, 0, 0]);
    put(S.hazard, [recipe.period, 0, 0, 0]);
    put(S.hazardLight, [...rampColor(...recipe.light), 0]);
    put(S.hazardDark, [...rampColor(...recipe.dark), 0]);
  } else if (recipe.kind === "lens") {
    put(S.header, [RECIPE_KINDS.indexOf(recipe.kind), 0, owned ? 1 : 0, 0]);
    put(S.lean, [1, 0, 0, 0]);
    put(S.lensShape, [recipe.bezel, recipe.round, recipe.bezelRise, recipe.lensRise]);
    put(S.lensBands, [recipe.seatRise, recipe.crestFrom, recipe.crestWidth, recipe.seatWidth]);
    put(S.lensGround, [...rampColor(...recipe.groundTone), recipe.finish.rough]);
    put(S.lensBezel, [...rampColor(...recipe.metalTone), recipe.bezelFinish.rough]);
    put(S.lensCrest, [...srgb(recipe.crest), recipe.crestOpacity]);
    put(S.lensSeat, [...srgb(recipe.seat), recipe.bezelFinish.metal]);
    put(S.lensGlass, [recipe.iris.at, recipe.iris.width, recipe.iris.depth, recipe.glass.rough]);
    put(S.lensGlow, [recipe.glow.levels, recipe.glow.edge, recipe.lip.from, recipe.lip.width]);
  } else {
    const own = recipe.tones;
    put(S.header, [RECIPE_KINDS.indexOf(recipe.kind), own?.tones.length ?? 0, owned ? 1 : 0, 0]);
    put(S.steps, [recipe.steps.levels, recipe.steps.edge, 0, 0]);
    if (own) {
      put(S.runHint, [...(own.hint ? linearColor(own.hint) : [0, 0, 0]), own.hint ? own.hintMix ?? 1 : 1]);
      own.tones.forEach((hex, k) => put(S.runTones + k, [...srgb(hex), own.positions[k]!]));
    }
    if (recipe.plates) {
      const p = recipe.plates, radius = p.rivet / 2;
      const countU = Math.max(1, Math.round((p.plate[0] - 2 * p.inset) / p.pitch)), countV = Math.max(1, Math.round((p.plate[1] - 2 * p.inset) / p.pitch));
      const area = p.plate[0] * p.plate[1];
      put(S.plateGrid, [p.plate[0], p.plate[1], p.bond, p.tile]);
      put(S.plateOrigin, [p.origin[0], p.origin[1], p.seam / 2, p.wall]);
      put(S.plateRivets, [p.inset, radius, countU, countV]);
      put(S.plateShade, [p.shift, p.lean, p.groove, 0]);
      put(S.plateLight, [p.lip, p.lipWidth, p.head, p.crest]);
      put(S.plateForm, [p.depth, p.rise, p.bevel, p.dome]);
      put(S.plateMeans, [p.seam / p.plate[0] + p.seam / p.plate[1], (2 * p.lipWidth) / p.plate[0] + (2 * p.lipWidth) / p.plate[1],
        ((countU + 1 + countV) * Math.PI * radius * radius) / area, 1]);
    }
    if ("stops" in recipe.gain) {
      const stops = recipe.gain.stops;
      put(S.gain, [0, 0, stops.length, 0]);
      for (let k = 0; k < stops.length; k += 2) put(S.gainStops + k / 2, [...stops[k]!, ...(stops[k + 1] ?? [1, stops[k]![1]])]);
    } else put(S.gain, [recipe.gain[0], recipe.gain[1], 0, 0]);
    put(S.runEdge, [recipe.edge.lift, recipe.edge.rough, 0, 0]);
    put(S.runWear, [recipe.wear?.chips ?? 0, recipe.wear?.grime ?? 0, recipe.wear?.dust ?? 0, 0]);
  }
  const tile = tiles ? tileLayout().tiles[id] : undefined, size = PAINT_TILE.size;
  put(S.tile, tile ? [tile.layer, tile.top / size, tile.rows / size, tile.period[0]] : [-1, 0, 0, 0]);
  put(S.tileMore, [tile?.period[1] ?? 0, 0, 0, 0]);
  return row;
}
