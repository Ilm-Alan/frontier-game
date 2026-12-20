// The look every surface and light reads: one Earth, the palette ramps the code-drawn textures paint with, each room's
// accent (authored with its zone, content/zones/*), the light rule's targets; open space's and the ship cabin's looks.
// Where the sun stands is its station's (station-sun.ts). Loads zone content, never the world.
import type { RoomId } from "./world";
import { CONTENT, type Grade, type RoomAir } from "./content";
import { GLOW_COLORS, GLOW_LEVELS, LIGHT_BAND_NAMES, type FixtureKind, type LightBand } from "./fixtures";

/**
 * The warm key (P2), at STATION_SUN_KEY in every station room. Nearly white: the chalk and deck albedo carry their own cream
 * (PALETTE), and the warmth of the light comes from the painted terminator (engine/lighting.ts TERMINATOR) and the
 * bounce, so a warmer key (#FFEDD6, #FFE2B0) compounded with them into peach and ochre-brown walls.
 */
export const SUN_COLOR = "#FFF3E6";
/**
 * tan of the sun's angular radius as its shadows are drawn and baked: the penumbra per metre between an occluder and
 * its receiver. An art choice, tighter than the real sun's 0.27°: a window's bars and a figure's shadow stay crisp
 * shapes across a hall (an arch head 17 m up its ray still lands as an edge, not a half-metre blur), while a
 * shadow thrown from far still softens as it falls away from its caster.
 */
export const SUN_TAN = Math.tan((0.15 * Math.PI) / 180);

/** sRGB hex → linear RGB. */
export function linearColor(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [16, 8, 0].map(shift => {
    const c = ((value >> shift) & 0xff) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
}

/** A catalogue glow's light (src/shared/fixtures.ts): its hue, linear, at its display level, for what is drawn as a light point. */
export function glowLight(key: keyof typeof GLOW_COLORS): [number, number, number] {
  const [r, g, b] = linearColor(GLOW_COLORS[key]), level = GLOW_LEVELS[key];
  return [r * level, g * level, b * level];
}

// ---- paint (A.2, B.2) ------------------------------------------------------------------------------

/**
 * How a surface is painted and lit (B.2, B.3). The generator writes it into each pack material's paint. `sunlight`: a
 * painted glow of sun on a floor, light rather than surface; no builder lays one, the sun itself draws that light.
 * `water`: an open water surface, one flat quad per pool (src/engine/water.ts): `color` the bed's paint seen through
 * the water.
 */
export const PAINT_FAMILIES = ["field", "tile", "trim", "foliage", "glass", "emissive", "sunlight", "actor", "water"] as const;
export type PaintFamily = (typeof PAINT_FAMILIES)[number];
/** `Recipe` is a src/shared/recipes.ts id. */
export interface Paint<Recipe extends string = string> {
  family: PaintFamily;
  /**
 * The surface's procedural recipe (src/shared/recipes.ts), painted per pixel (src/engine/paint.ts). A finish recipe
 * (kind `run`) takes its colour from the paint: its `ramp`, or its `tint` (`colour`, `worn` or a scheme's colour).
 * Required on field, tile, trim and foliage, and on actor surfaces other than visor, wornVisor, eye and fur.
   */
  recipe?: Recipe;
  /** `accent`: a strip band tinted by its room's accent (strip-wall.accent).
 * `schemePrimary`, `schemeSecondary`, `schemeAccent`: a finish recipe in the ship scheme's colour.
 * `colour`: a finish recipe's gain in the paint's own `color`. `worn`: the same in the instance's first
 * tint, not the paint's (a person's suit or second tone, from their suit colours).
 * `visor`: the paint's `color` as glass, no recipe; `wornVisor` the same in the instance's first tint (a
 * person's glass). `eye`: a pet's eye, no recipe: `color` its iris round a black pupil, laid out by the
 * mesh's UVs (the eye's own disc, the iris's radius 1), with round catch-lights fixed to the view. `fur`: a pet's
 * coat, no recipe: `color` at the value its UVs' v gives (0 its dark foot … 1 its light top), lit as soft plush. */
  tint?: "accent" | "schemePrimary" | "schemeSecondary" | "schemeAccent" | "colour" | "worn" | "visor" | "wornVisor" | "eye" | "fur";
  color?: string;
  /** A finish recipe's colour from a PALETTE ramp (untinted). */
  ramp?: PaletteClass;
  /** The span of the colour source a finish recipe's shade runs over (0 dark … 1 light); default [0, 1]. */
  range?: readonly [number, number];
  /** Decals only: additive sunlight (B.4) instead of a painted marking. `glow` warms a sun patch on the floor; `shaft`
 * is the light in the air between a window and its patch. Their UV u runs 0 at the feathered edge to 1 inside. */
  light?: "glow" | "shaft";
  /**
   * An emissive paint's display level (src/shared/fixtures.ts, the emission model): the face shows its colour times this,
   * linear, as the eye sees it before the tone curve, at any exposure. Required on emissive paints, forbidden on others.
   */
  level?: number;
}

// ---- palette (C.2) ---------------------------------------------------------------------------------

/** sRGB stops a texture interpolates: t 0 → dark, 0.55 → mid, 1 → light (P8). Dark stops are cooler, light warmer. */
export type Ramp = readonly [dark: string, mid: string, light: string];
export type PaletteClass =
  | "chalk" | "armour" | "deck" | "graphite" | "ochre" | "terracotta" | "crimson" | "cyan" | "sage" | "olive" | "soil" | "wood" | "slate";

/**
 * One ramp per material class; texture sheets take every colour from here (C.2). Seeds (4D), tuned only in the
 * preview loop against the references:
 * - Measured (3C), with the P8 ramp's dark and light gains around the measured mid:
 * `chalk` = the wall value 0.84 × floor (147); `deck` = the hub floor value (177); `graphite` = the hub and
 * station structure swatches averaged (74). The measured wall and floor swatches are lit by the warm key, which
 * turns cream pink; as albedo under SUN_COLOR they render salmon, so chalk and deck keep the measured value at a
 * cream hue (≈ 36°, P4E). Under probe GI that cream compounds bounce on bounce (a floor's light reaching a wall
 * carries its albedo twice or three times), and under PBR Neutral, which keeps a painted albedo's chroma, a warm
 * key turned it peach: both keep the measured value at about 30 % of the measured chroma, so
 * colour lives on the accents.
 * - Fixed by the spec: `ochre`, `terracotta` and the `cyan` mid are the B.4 accents on the P8 ramps;
 * the `cyan` light stop is the character reference's measured technology cyan (214, ART inset core ≥ 202).
 * - `sage` mid is the B.4 garden accent, its light stop the warmer yellow-green of the references' lit leaf tops
 * (P4E); `olive` mid is the hub and station foliage swatches averaged.
 * - `armour` is the character reference's chalk plates as displayed (p5, p50, p95 of its warm light neutrals, 6A):
 * actor bodies. Actors take the B.3 ramp, not the baked room light, and at the walls' `chalk` a machine body
 * rendered a step darker and yellower than the plates (6A in-game, p97 luma 165 against the reference's 202).
 * - Not in any reference: `soil`, `wood` and `slate` start from ART's words (garden soil, warm wood, cool
 * blue-grey), with the same cool-dark / warm-light gains.
 * - `crimson` is the homes' racing red (the Voyager's seats and stripes in its proto2 paint-overs): a true red,
 * since terracotta under the homes' warm lamps reads orange beside the paint-overs' deep red.
 */
export const PALETTE: Readonly<Record<PaletteClass, Ramp>> = {
  chalk: ["#6C6862", "#9A958C", "#B0AAA0"],
  armour: ["#8C8179", "#C2B3A3", "#F6E6D5"],
  deck: ["#837D74", "#BAB1A5", "#D3CBC0"],
  graphite: ["#2A292A", "#4F4948", "#817876"],
  ochre: ["#A46F22", "#D9A441", "#F0C66A"],
  terracotta: ["#8A3F27", "#C0643F", "#DE875F"],
  crimson: ["#5A1814", "#9C2A22", "#C4443A"],
  cyan: ["#1E5B66", "#65C3D0", "#79EEF7"],
  sage: ["#5E715A", "#8FA67A", "#B2C470"],
  olive: ["#434329", "#666238", "#78723D"],
  soil: ["#47392F", "#6B5440", "#7E6146"],
  wood: ["#6A4C2F", "#A0703F", "#BD8245"],
  slate: ["#313A49", "#4A5563", "#57636D"],
};

// ---- light per room (B.4) --------------------------------------------------------------------------

/**
 * A look's light (B.1): a station room's is its accent alone, lit by the station's sun at STATION_EXPOSURE, its lamps
 * and their bounce, as a cabin's is at its own exposure; open space, not yet on that rule, names the rest.
 */
export interface RoomLook {
  /**
   * Sun intensity multiplier. A station room and a cabin take none: every room is lit by one sun (STATION_SUN_KEY),
   * at its own exposure; open space and the studio name their own.
   */
  key?: number;
  /**
 * The sun's intensity on the sky's bodies (Earth, Luna, Mars and their air). Where absent, the engine preserves
 * open space's authored body light at this look's exposure, independently of the room's surface key. An explicit
 * value is scene radiance at this look's exposure (the cabin deliberately frames a quieter Earth).
   */
  bodyKey?: number;
  /** The area's one accent colour; trim strips painted `tint: "accent"` take it. */
  accent: string;
  /**
 * How much of the sky's light fills the shade outside the station's probes (the hull, ships, the menu's figure);
 * default 1. Space is dark, so in orbit this is Earthshine: the share of Earth's light the shaded side takes.
   */
  skyFill?: number;
  /**
 * The frame's exposure, fixed (no metering), where the place is not the station: open space, a cabin, the studio.
 * Every room of the station shows at STATION_EXPOSURE, so a room seen through a door shows as it does inside.
   */
  exposure?: number;
  /**
 * The share of the bloom chain mixed over the exposed frame (engine/present.ts); BLOOM_SHARE where unset. The glow
 * comes from the frame's real high radiance (the sun, glints, lamp faces, engines).
   */
  bloom?: number;
  /** The frame's colour grade (a station room's: its zone's, content/zones/*: presentation.grade); none where absent. */
  grade?: Grade;
}

/** The bloom's share of the frame (RoomLook.bloom) where a look names none. */
export const BLOOM_SHARE = 0.02;

/**
 * The station's one exposure (no metering, none per room), as a game lights its interiors: every room's light is set
 * to read at it, so a room seen through a door shows as it does from inside and walking in shifts nothing.
 */
export const STATION_EXPOSURE = 7;
/** Each station room's look (content/zones/*: presentation.looks, presentation.grade): its accent and its zone's grade; its light is the rule's. */
export const ROOM_LOOKS: Readonly<Record<RoomId, RoomLook>> =
  Object.fromEntries(Object.values(CONTENT.zones).flatMap(zone => Object.entries(zone.presentation.looks)
    .map(([id, { accent }]) => [id, { accent, ...(zone.presentation.grade && { grade: zone.presentation.grade }) }])));
/**
 * Each station room's air (content/zones/*: presentation.light.air): its scattering albedo and
 * its density a metre. A room absent here has clear air. The renderers light it by the light present where it is
 * (client/view/light-field.ts, the shaders' `airBetween`).
 */
export const ROOM_AIR: Readonly<Partial<Record<RoomId, RoomAir>>> =
  Object.fromEntries(Object.values(CONTENT.zones).flatMap(zone => Object.entries(zone.presentation.light.air ?? {})));
/** The look of room `id`: every room has one (the content check holds each zone's looks to its rooms). */
export const lookOf = (id: RoomId): RoomLook => ROOM_LOOKS[id]!;

// ---- the light rule's targets. Every zone is held to the hard ones (`bun run check --light`): a character readable
// wherever a body can stand, and a sun that is placed and under the shoulder. How bright or even a room is belongs to
// frames from the gameplay camera; the bands only advise the shot review. ----

/**
 * Each band's floor light (a room's or link's lamps and bounce, no direct sun) as a white floor shows it at
 * STATION_EXPOSURE, before the tone curve. Advisory: a place whose floor median lies more than a stop from its
 * band's, or whose open floor's 5th percentile lies more than 2 stops under it, is worth a look.
 */
export const LIGHT_BANDS: Readonly<Record<LightBand, number>> = { NORMAL: 0.65, DIM: 0.32, DARK: 0.16 };
/** The most of a room's standing floor the sun may reach: placed as pools, never flooding. */
export const SUN_SHARE = 0.45;
/** The least light on a standing character anywhere: its mean round the horizontal, 5th percentile, in LIGHT_BANDS' terms. */
export const READABLE = 0.07;
/**
 * Advisory, for the shot review: the least on a character's darkest side that sees open room (5th percentile), a stop
 * under READABLE. A hard target only once approved shots set it.
 */
export const READABLE_SIDE = READABLE / 2;
/**
 * The brightest a sunlit floor may show before the highlight shoulder (engine/lighting.ts `shoulder`'s peak, its
 * brightest channel, so a saturated ochre marking counts its red): sunlight reads a stop or two over lamplight, a
 * doorway to daylight, and rolls into the shoulder with its hue and grain kept, never burned flat white (the old sun
 * peaked near 20).
 */
export const SUN_PEAK = 2;
/** The gate's standing points: every LIGHT_GRID metres over a floor, a character's light read LIGHT_HEIGHT above it. */
export const LIGHT_GRID = 1;
export const LIGHT_HEIGHT = 1.2;
/** Each zone's lamp palette (content/zones/*: presentation.light.palette). */
export const ZONE_PALETTES: Readonly<Record<string, readonly FixtureKind[]>> =
  Object.fromEntries(Object.values(CONTENT.zones).map(zone => [zone.id, zone.presentation.light.palette]));
/** The band room or link `id` of zone `zone` is held to: its own, else a link's darker end's, else its zone's. */
export function placeBand(zone: string, id: string): LightBand {
  const { layout, presentation: { light } } = CONTENT.zones[zone]!;
  const named = light.places?.[id];
  if (named) return named;
  const place = layout.find(candidate => candidate.id === id);
  if (place?.kind !== "link") return light.band;
  const ends = Object.values(place.walls).flatMap(wall => wall.openings.map(opening => opening.to)).filter(to => layout.some(other => other.id === to && other.kind === "room"));
  const bands = ends.map(end => light.places?.[end] ?? light.band);
  return bands.reduce((darkest, b) => (LIGHT_BAND_NAMES.indexOf(b) > LIGHT_BAND_NAMES.indexOf(darkest) ? b : darkest), light.band);
}

/**
 * The sun in every station room, one for every station: a room is brighter or darker only by how much of it its
 * glazing lets in. Set against the lamps' band: a sunlit cream deck reads a stop or two over a lamplit one (a doorway to
 * daylight) and peaks under SUN_PEAK, not burned flat white as 1.04 left every sunlit
 * floor (some twenty times past the shoulder). The cabin and open space take it too, each at its own exposure.
 */
export const STATION_SUN_KEY = 0.1;
/**
 * One orbital look at the helm and through room windows: the station's one sun (STATION_SUN_KEY) over Earthshine and the
 * sky's light, no constant fill. The exposure is what shows that sun as the helm always showed it, a display strength (key times
 * exposure) of `HELM_SUN` (a key of 0.55 at 0.85); the bodies' own sun is held at its display strength too (the
 * product of `bodyKey` and `exposure`, 1.6 at 0.85), so softening hardware never relights the sky or Earth.
 */
const HELM_SUN = 0.55 * 0.85;
const HELM_EXPOSURE = HELM_SUN / STATION_SUN_KEY;
export const SPACE_LOOK: RoomLook = {
  key: STATION_SUN_KEY, bodyKey: (1.6 * 0.85) / HELM_EXPOSURE, accent: "#65C3D0", skyFill: 0.15, exposure: HELM_EXPOSURE, bloom: 0.04,
};
/**
 * The ship's rooms only: warm downlights, cream walls and deep reds, under the station's one sun (STATION_SUN_KEY) at an
 * exposure that shows it as it was shown in the cabin: a key of 0.2125 at 3.3, a sun's display strength (key times
 * exposure) of `CABIN_SUN`. No constant fill: a cabin's shade is lit by its fittings and their bounce. Its quieter
 * environment reflections (the bodies' key a share of the helm's) balance the interior bake; the actual sky, bodies
 * and hardware beyond the panes come from the same exterior frame as the helm, not this look. Both viewpoints share
 * the frame finish's bloom.
 */
const CABIN_SUN = 0.2125 * 3.3;
const CABIN_EXPOSURE = CABIN_SUN / STATION_SUN_KEY;
export const CABIN_LOOK: RoomLook = {
  bodyKey: (0.45 * SPACE_LOOK.bodyKey! * SPACE_LOOK.exposure!) / CABIN_EXPOSURE, accent: "#C0643F", exposure: CABIN_EXPOSURE,
  bloom: SPACE_LOOK.bloom,
};

/** Each zone's room packs in the order they load and their light bakes together (content/zones/*: presentation.rooms). */
export const ZONE_ROOMS: Readonly<Record<string, readonly RoomId[]>> =
  Object.fromEntries(Object.values(CONTENT.zones).map(zone => [zone.id, zone.presentation.rooms]));
/** The sun's texel size where a zone's bake needs finer than the default: the Yard's close wall sun pools need 5 mm visibility texels, every other zone keeps its authored 2 cm tiles (content/zones/*: presentation.sunTexel). */
export const ZONE_SUN_TEXEL: Readonly<Record<string, number | undefined>> =
  Object.fromEntries(Object.values(CONTENT.zones).map(zone => [zone.id, zone.presentation.sunTexel]));
/** Logical asset ids, without the `.bake` extension, of the zones whose rooms bake their light (open ground has none). */
export const ZONE_BAKES: Readonly<Record<string, string>> =
  Object.fromEntries(Object.values(CONTENT.zones).flatMap(zone => zone.presentation.bake ? [[zone.id, zone.presentation.bake]] : []));

// ---- sky and Earth (B.6, C.4) ----------------------------------------------------------------------

/**
 * Space and the sun (the engine's sky, engine/sky-view.ts and sky-backdrop.ts), sRGB. The sky is painted from what was
 * measured of it (src/shared/sky-data.ts: Gaia's light of the Galaxy and its colour, the dust, ionised hydrogen, the
 * Hipparcos stars), the way Earth is painted from its own surveys: the real Milky Way, its star clouds, dark lanes,
 * glowing hydrogen and the Magellanic Clouds, graded as the finest long exposures grade them, over near-black space.
 * The sun is a small hot disc in a tight warm halo, within its dust glow. The backdrop holds its painted display value
 * at any exposure, so a station window shows the same space as the helm.
 */
export const SKY = {
  /** Space where nothing glows: a restrained cool floor, still above the display curve's black toe. */
  deep: "#111820",
  /**
   * The Galaxy's unresolved light (Gaia's, relative to its brightest): lifted over `floor` by an asinh stretch of
   * `stretch` to `level` at its brightest, in the tone its measured BP−RP sets (`tones`, at their BP−RP): the young
   * disc's blue-white, the cream of old stars, the bulge's gold, and where dust reddens and dims it, amber to umber.
   * The surveys stop near 0.1°: where the dust is thick (log10 E(B−V) from `from` to `to`, the lanes) its light is
   * broken by fractal grain `grain` cycles a radian, `texture` deep, filaments the way dust is; and where a view is
   * finer than the baked sky's texels the light the Galaxy gives above space is broken again, `fine` grain and depth.
   */
  galaxy: {
    level: 0.22, stretch: 9, floor: 0.006,
    tones: [[0.95, "#C9D6F2"], [1.35, "#E0E7F2"], [1.85, "#E8E8E6"], [2.35, "#CDC6BC"], [2.9, "#7A7068"]],
    lanes: { from: -1, to: 0.6, grain: 240, texture: 0.7, fine: { grain: 600, texture: 0.5 } },
  },

  hydrogen: { tone: "#C9677B", level: 0.13, from: 1.5, to: 3.0, grain: 160, texture: 0.8 },
  /** The dust's cirrus off the plane, faintly lit by the Galaxy: from `from` log10 E(B−V), over `reach` decades. */
  cirrus: { tone: "#9A8C7C", level: 0.017, from: -1.6, reach: 1.4 },
  /** Earth's air just outside its limb: a thin bright blue band (B.6). */
  rim: "#9FD4FF",
  /** Mars's thin dust veil: muted warm-grey scattering, not a pink outline. */
  marsRim: "#C9B8A3",
  /** Venus's sulphuric-acid upper haze over its cloud tops: a soft gold halo, brightest backlit at the crescent. */
  venusRim: "#D9B96E",
  sunCore: "#FFF6E0",
  sunHalo: "#FFD49C",
  /** The stars by their B−V, hot to cool: blue-white, white, yellow-white, gold, orange. */
  stars: [[-0.25, "#9FB6FF"], [0.4, "#CFDDFF"], [1.1, "#F4F5FF"], [1.7, "#FFE3BA"], [2.4, "#FFB783"]],
} as const;
/**
 * Space's environmental field (engine/sky-backdrop.ts skyFieldModule, space-sky.ts for the CPU's sky light): broad light
 * the backdrop sits in, so the sky is a lit place the hardware shares rather than pin stars on black. At display value
 * like the backdrop, linear; reaches in degrees.
 * `sun`: sunlight scattered by the dust about the sun, a warm glow about its disc (`inner`) and the zodiacal light's
 * lens along the ecliptic, widest near the sun (`band`: its level, its reach along the band, its half-width far out and
 * the flare it gains near the sun, over `flareReach`).
 * `air`: Earth's air past its limb, a luminous band just over the horizon (`near`) in a broad glow (`broad`), each
 * reaching that share of Earth's apparent radius past the limb (so it keeps its shape from low orbit to the Moon):
 * sky blue over the day side, rose at the terminator, a faint airglow green over the night side, brighter looking
 * across the limb toward the sun (`forward`, its power).
 */
export const SKY_FIELD = {
  sun: {
    color: "#FFE3C2", inner: { level: 0.1, reach: 14 },
    band: { level: 0.045, reach: 55, width: 7, flare: 10, flareReach: 30 },
  },
  air: {
    day: "#7DB8E6", dusk: "#E89C80", night: "#2F7A60", nightLevel: 0.12,
    near: { level: 0.32, reach: 0.05 }, broad: { level: 0.13, reach: 0.2 }, forward: [1.5, 6],
  },
  /**
   * The Milky Way's painted light as the CPU's sky light takes it (space-sky.ts; the GPU reads the painted sky itself):
   * a band `width` degrees in half-width of `tone` at `share` of the painted galaxy's level (SKY.galaxy.level, so a
   * regrade of the painted sky moves the lighting with it), `core` times as bright toward the Galaxy's centre. Fitted
   * to the painted fields' mean within 10° of the plane, toward the anticentre and toward the core.
   */
  galaxy: { tone: "#FFE4CF", share: 0.19, width: 15, core: 3.6 },
} as const;

/**
 * Earth's paint: C.4's ramps for the drawn surface, plus the shader's night side, dusk band, city lights and cloud
 * tones. Painted, not an atlas map: the land muted, the oceans a saturated painted blue.
 */
export const EARTH_PAINT = {
  deepOcean: "#17468A",
  shallowOcean: "#2774B0",
  /** The 2 px surf line along every coast. */
  coast: "#7CC4DA",
  green: "#6F8E5A",
  /** Wetter lowland green under the equatorial cloud belt. */
  tropic: "#52744A",
  /** Dark conifer olive of the boreal belt. */
  boreal: "#5E6F4E",
  /** Dry olive of the high latitudes, between the boreal belt and the ice. */
  tundra: "#8D9272",
  /** Tawny grass between the forests and the deserts. */
  savanna: "#A49A66",
  /** The dry mid-latitude interiors (the steppe, the Great Basin). */
  steppe: "#9A9870",
  ochre: "#C8A56E",
  /** Rose sand patches through the deserts. */
  sand: "#C29478",
  ice: "#E9EEF1",
  cloud: "#F4F6FA",
  cloudShade: "#9FAEC4",
  /** The graded cloud (EARTH_LIGHT.grade): pink-white crowns, the game's cool blue-grey in the shade. */
  cloudCrown: "#FFF0EC",
  cloudShadow: "#7E93A8",
  night: "#0A1430",
  /** The warm dusk band along the terminator. */
  terminator: "#F09A6A",
  /** The night's town lights, dim to bright: the suburbs' deep amber, the towns' and their light domes' sodium, the city cores' warm white. */
  cityGlow: "#E07A2E",
  city: "#FFC985",
  cityCore: "#FFF3E2",
} as const;
/** The painted terminator band (B.6). */
export const TERMINATOR_DEGREES = 6;

/**
 * Luna's paint (build/textures/luna.ts, sky-view.ts lunaGround): the measured brightness cut into flat tones, darkest
 * to palest. The seas are a cool dark grey in three depths; the highlands a touch warm, their paler uplands, then the
 * young craters' rays and their fresh ejecta. Value carries the Moon, not hue.
 */
export const LUNA_PAINT = {
  deep: "#2E3036",
  mare: "#3B3C41",
  shoal: "#4D4D4F",
  highland: "#7C7871",
  upland: "#948F87",
  ray: "#ADA9A0",
  ejecta: "#C6C2B9",
} as const;
/**
 * The reflectance (the Wide Angle Camera's normalized 643 nm) at which each of LUNA_PAINT's tones gives way to the
 * next paler one. The third cut is the shore: the LUNA_SEA_TONES below it are the seas.
 */
export const LUNA_TONE_CUTS = [0.054, 0.068, 0.086, 0.125, 0.155, 0.2] as const;
export const LUNA_SEA_TONES = 3;

/**
 * Mars's TES albedo tones: charcoal basalt, brick-red iron oxide, terracotta dust and neutral polar frost.
 * The measured MOLA relief supplies form; pale dust stays distinct without turning the whole day side sandy yellow.
 */
export const MARS_PAINT = {
  dust: "#B7624A",
  rust: "#984531",
  ochre: "#BC7656",
  sand: "#C58C6B",
  dark: "#393B38",
  canyon: "#67473E",
  ice: "#E8ECE9",
  terminator: "#AE624D",
  night: "#202329",
} as const;

/**
 * Venus as the eye sees it, its opaque sulphuric-acid cloud deck (build/textures/venus.ts), pushed to painted pulp:
 * deep amber `trough`s where the absorber gathers, `gold` banks, cream `crown`s. On the night side the surface's
 * thermal `glow` shows faintly through the clouds, at most `glowLevel` of the full-lit crowns' brightness.
 */
export const VENUS_PAINT = {
  trough: "#5C4019",
  gold: "#A68D4A",
  crown: "#D4C894",
  glow: "#C2471C",
  glowLevel: 0.01,
} as const;

/**
 * Ceres's greys (build/textures/ceres.ts): Dawn's measured reflectance from its `dark`est rock through the common
 * `ground` to its `pale`st, charcoal well under Luna's highlands, and the `salt` of Occator's bright spots.
 * Value carries it, as Luna.
 */
export const CERES_PAINT = {
  dark: "#333231",
  ground: "#53524F",
  pale: "#7B7974",
  salt: "#E4E6E1",
} as const;
/** The bodies' height maps (the maps' alpha, 0.5 the datum): radii of relief per unit of alpha. */
export const BODY_RELIEF = { LUNA: 0.04, MARS: 0.04, CERES: 0.045 } as const;
