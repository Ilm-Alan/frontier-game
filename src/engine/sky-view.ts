// The whole sky for a view direction from the eye (`sky view`: space (the measured backdrop, sky-backdrop.ts), the sun,
// and the bodies, Earth, Luna, Mars, Venus and Ceres, as lit spheres under their air), the background pass that draws it at the
// internal resolution (`sky pass`), and the depth the bodies stand at (`sky depth`), drawn first into the camera's
// visibility pass so what stands behind a body is hidden.
import { wgsl } from "./shader";
import { BODY_PIXEL, colorModule, lightModule, noiseModule, viewModule } from "./wgsl";
import { AIRS, DEG, atmosphereModule, f, sphereModule } from "./sky-atmosphere";
import { backdropModule, rgb, skyDetailModule, skyFieldModule, skyNoiseModule } from "./sky-backdrop";
import { BODY_RELIEF, CERES_PAINT, EARTH_PAINT, linearColor, LUNA_PAINT, LUNA_SEA_TONES, LUNA_TONE_CUTS, MARS_PAINT, SKY, SPACE_LOOK, TERMINATOR_DEGREES, VENUS_PAINT } from "../shared/look";
import { earthshineColor } from "../shared/space-sky";
import { ECLIPTIC_POLE } from "../shared/sol-frame";
import { earthEdge, earthSampler, type EarthTexture, EARTH_LEVELS, EARTH_LIGHT, EARTH_TEXTURES } from "../shared/earth-light";
import { LATTICE_SIZE, LATTICES, latticeAt } from "./sky-lattice";

/** A colour graded from `from` toward `to` by EARTH_LIGHT.grade, linear, as WGSL. */
const graded = (from: string, to: string) =>
  `vec3f(${linearColor(from).map((c, k) => f(c + (linearColor(to)[k]! - c) * EARTH_LIGHT.grade)).join(", ")})`;

/** A level's texel in radians of arc, blended across the levels' edges as earthTexel picks them: `rows` is the grid's height. */
const arcChain = (rows: (level: (typeof EARTH_LEVELS)[number]) => number) => EARTH_LEVELS.slice(1).reduce(
  (arc, level, k) => `mix(${arc}, ${f(((level.north - level.south) / rows(level)) * DEG)}, earthWeight${k + 1}(uv))`,
  f(((EARTH_LEVELS[0].north - EARTH_LEVELS[0].south) / rows(EARTH_LEVELS[0])) * DEG));

/** The finest geographic level: its texel is the least the relief's slopes are read across. */
const NEAREST = EARTH_LEVELS[EARTH_LEVELS.length - 1]!;

/** The bodies the sky draws at once; space.ts `skyFrom` keeps the nearest. */
export const MAX_SKY_BODIES = 4;
/** The body kinds as the shader numbers them (space.ts `BodyKind`). */
export const BODY_CODE = { EARTH: 0, LUNA: 1, MARS: 2, VENUS: 3, CERES: 4 } as const;
/** The baked sky cube and its sampler in the sky group (sky.ts), and the star catalogue's stars and cells' offsets after Earth's maps. */
export const BAKED_BINDING = 11;
export const STARS_BINDING = 13 + EARTH_TEXTURES.length;
export const CELLS_BINDING = STARS_BINDING + 1;
/** The faint catalogue's stars (two u32 each) and its cells' first stars (sky-data.ts FAINT_STARS). */
export const FAINT_BINDING = CELLS_BINDING + 1;
export const FAINT_CELLS_BINDING = CELLS_BINDING + 2;
/**
 * The sun as the renderer draws it (`sunSeen`), in the bodies' sun (`bodySun`). From a world it is a small hot disc at
 * `disc` times that light in a tight warm halo, the `corona`'s lobes, each the reach in disc radii over which it falls
 * to 1/e and its light at the disc: the whole of it grows and shrinks with the disc. As the disc grows from `near[0]`
 * to `near[1]` (its angular radius, radians) the eye adapts to it: the glare goes and its face shows, churned light
 * with no drawn line in it. `tones` are its paint by heat, coolest first, each a colour (sRGB) and its light against
 * the bodies' sun: the deep orange it sinks to, its orange body, the amber and yellow of what rises, and white-hot.
 * `heat` is where on them it rests, what its blotches and its net of strands add, and what its restless regions add
 * again. `grain` is how many of its broadest blotches cross a radius, `swirl` how far (in them) the slow drift that
 * carries them bends them, and `roll` how often (to a second) that drift turns over; a finer one within it, four
 * times as quick, boils the grain where it stands. Off its limb stand a ragged `fringe` of flame in `flame`'s colour
 * and a `glow` and far `reach` in `ember`'s, each a reach in radii and its light at the limb.
 */
export const SUN_LOOK = {
  disc: 80, corona: [[1.126, 0.6], [5.25, 0.06]],
  near: [1 * DEG, 10 * DEG],
  tones: [["#B03C00", 0.6], ["#F07400", 0.57], ["#FFA20A", 0.68], ["#FFD21E", 1], ["#FFF4B4", 1.85]],
  heat: [0.27, 1.1, 0.62, 2.2], grain: 6, swirl: 1.1, roll: 0.03,
  flame: "#FF6A10", ember: "#E23A00", fringe: [0.05, 0.55], glow: [0.1, 0.3], reach: [0.6, 0.04],
} as const;
/**
 * The bodies' sun as the helm shows it (its key times its exposure): what an eye adapted to the sun's face sees it
 * against at any exposure, as the backdrop keeps its display value, so the face is the same through a cabin's windows,
 * which show the worlds quieter.
 */
export const SUN_ADAPTED = SPACE_LOOK.bodyKey! * SPACE_LOOK.exposure!;

/** The sky's uniform and its bodies, shared by the sky's passes and the depth pass. */
const skyBodiesModule = wgsl("sky bodies", /* wgsl */ `
const MAX_SKY_BODIES = ${MAX_SKY_BODIES}u;
struct SkyBody {
  center: vec4f,   // play-space depth from the eye; w: apparent radius (the astronomical radius/distance ratio)
  north: vec4f,    // the north pole; w: BODY_CODE kind
  prime: vec4f,    // the equator at longitude 0; w: the clouds' drift east (radians)
  toSun: vec4f,    // from the body's centre toward its sun; w: its air's table layer, or -1
}
struct Sky {
  sun: vec4f,      // toward the sun from the eye; w: its angular radius (radians)
  counts: vec4f,   // x: bodies, farthest first; y: the stars' light; z: how many of the bodies stand beyond the sun; w: the drawn backdrop's gain (sky-exposure.ts)
  axisX: vec4f,    // the system's x axis in the view's axes (the stars hold still in the system)
  axisY: vec4f,    // the system's y axis
  bodies: array<SkyBody, MAX_SKY_BODIES>,
}

/** First hit of the apparent sphere in play metres; never the orbital collision shell. */
fn bodyHit(i: u32, d: vec3f) -> f32 {
  let b = sky.bodies[i];
  let hit = raySphere(-b.center.xyz / b.center.w, d, 1.0).x;
  return select(-1.0, hit * b.center.w, hit > 0.0);
}
`, [sphereModule]);

/**
 * Earth at a ray's hit (`earthGround`): its maps, paint, relief, clouds and night lights, and the bodies' map helpers.
 * Plain maths and texture reads but for two things the renderer supplies: `bodySun`, the sun's light on the bodies,
 * and `earthAirSun(layer, r, mu)`, the sunlight through Earth's air (table `layer`) r radii out toward zenith cosine mu.
 */
export const skyEarthModule = wgsl("sky earth", /* wgsl */ `
@group(1) @binding(3) var earthNight: texture_2d<f32>;
@group(1) @binding(4) var skyLattice: texture_3d<f32>;
@group(1) @binding(7) var bodySampler: sampler;
@group(1) @binding(10) var lutSampler: sampler;
${EARTH_TEXTURES.map(({ asset, layers }, i) => `@group(1) @binding(${13 + i}) var ${earthSampler(asset)}: texture_2d${layers > 1 ? "_array" : ""}<f32>;`).join("\n")}

// The sun's paint (look.ts SKY), linear: the sky draws its disc and halo, Earth's sea its glint.
const SUN_CORE = ${rgb(SKY.sunCore)};
const SUN_HALO = ${rgb(SKY.sunHalo)};
/** Earth's clouds, graded from neutral white toward the game's cream crowns and cool shade (EARTH_LIGHT.grade). */
const CLOUD_CROWN = ${graded(EARTH_PAINT.cloud, EARTH_PAINT.cloudCrown)};
const CLOUD_SHADOW = ${graded(EARTH_PAINT.cloudShade, EARTH_PAINT.cloudShadow)};
/** The drawn Earth's palette (look.ts EARTH_PAINT): the sea's depths and surf, the land's belts, the dry lands, ice. */
const DEEP_OCEAN = ${rgb(EARTH_PAINT.deepOcean)};
const SHALLOW_OCEAN = ${rgb(EARTH_PAINT.shallowOcean)};
const COAST = ${rgb(EARTH_PAINT.coast)};
const GREEN = ${rgb(EARTH_PAINT.green)};
const TROPIC = ${rgb(EARTH_PAINT.tropic)};
const BOREAL = ${rgb(EARTH_PAINT.boreal)};
const TUNDRA = ${rgb(EARTH_PAINT.tundra)};
const SAVANNA = ${rgb(EARTH_PAINT.savanna)};
const STEPPE = ${rgb(EARTH_PAINT.steppe)};
const OCHRE = ${rgb(EARTH_PAINT.ochre)};
const SAND = ${rgb(EARTH_PAINT.sand)};
const ICE = ${rgb(EARTH_PAINT.ice)};
const NIGHT = ${rgb(EARTH_PAINT.night)};
/** The night side's faint cool light (EARTH_LIGHT.moonGround, moonCloud): moonlight's blue cast on the paint. */
const MOONLIGHT = vec3f(0.55, 0.7, 1.0);
/**
 * The share of that moonlight a point at sun cosine \`lambert\` keeps: all of it until the sun stands a little over the
 * horizon, fading out only as the low sun outgrows it, so the terminator never falls darker than the night past it.
 */
fn earthMoonlit(lambert: f32) -> f32 { return 1.0 - smoothstep(0.02, 0.2, lambert); }
const DUSK = ${rgb(EARTH_PAINT.terminator)};
const CITY_GLOW = ${rgb(EARTH_PAINT.cityGlow)};
const CITY = ${rgb(EARTH_PAINT.city)};
const CITY_CORE = ${rgb(EARTH_PAINT.cityCore)};
const CITY_LEVEL = ${f(EARTH_LIGHT.cityLevel)};
const GLINT_LEVEL = ${f(EARTH_LIGHT.glintLevel)};
/** Half the painted dusk band, as the sine of the sun's elevation (look.ts TERMINATOR_DEGREES). */
const DUSK_HALF = ${f(Math.sin((TERMINATOR_DEGREES / 2) * DEG))};
/** Earth's cloud bases and tallest tops, in radii above the ground, and the shell the painted layer is drawn on. */
const CLOUD_BASE = ${f(EARTH_LIGHT.cloudBase)};
const CLOUD_TOP = ${f(EARTH_LIGHT.cloudHeight)};
const CLOUD_SHELL = ${f(EARTH_LIGHT.cloudBase + 0.3 * (EARTH_LIGHT.cloudHeight - EARTH_LIGHT.cloudBase))};
const TAU = 6.2831853;

/**
 * The maps' coordinate of the unit vector n from a body's centre, on its axes; \`drift\` turns the map east (radians,
 * the coordinate wrapped back into [0, 1) so the finer levels still find their own).
 */
fn bodyUv(b: SkyBody, n: vec3f, drift: f32) -> vec2f {
  let east = cross(b.north.xyz, b.prime.xyz);
  let g = vec3f(dot(east, n), dot(b.north.xyz, n), dot(b.prime.xyz, n));
  return vec2f(fract((atan2(g.x, g.z) - drift) / TAU + 0.5), 0.5 - asin(clamp(g.y, -1.0, 1.0)) / PI);
}

/** A map-coordinate difference across the date line's wrap. */
fn wrapDelta(delta: vec2f) -> vec2f { return vec2f(delta.x - round(delta.x), delta.y); }

/** Where the ray from \`o\` (body radii, about its centre) along d meets the sphere of \`radius\`, or passes closest. */
fn spherePoint(o: vec3f, d: vec3f, radius: f32) -> vec3f {
  let hit = raySphere(o, d, radius);
  let t = select(-dot(o, d), hit.x, hit.x > 0.0);
  return normalize(o + d * t);
}

/** One of Earth's geographic texels: the land's fields (dryness, forest, ice, water) and the terrain (height, cloud density, flow). */
struct EarthTexel { fields: vec4f, terrain: vec4f }

fn earthMix(a: EarthTexel, b: EarthTexel, t: f32) -> EarthTexel {
  return EarthTexel(mix(a.fields, b.fields, t), mix(a.terrain, b.terrain, t));
}
${EARTH_LEVELS.map((level, i) => {
  const origin = `vec2f(${f((level.west + 180) / 360)}, ${f((90 - level.north) / 180)})`;
  const extent = `vec2f(${f((level.east - level.west) / 360)}, ${f((level.north - level.south) / 180)})`;
  const texture = EARTH_TEXTURES.findIndex(({ level: name }) => name === level.name);
  const fields = EARTH_TEXTURES[texture]!, terrain = EARTH_TEXTURES[texture + (fields.layers > 1 ? 0 : 1)]!;
  const read = (map: EarthTexture, layer: number) =>
    `textureSampleGrad(${earthSampler(map.asset)}, bodySampler, local, ${map.layers > 1 ? `${layer}, ` : ""}sx, sy)`;
  return `
/** Level ${i} (${level.name}): its own coordinates, and how much it holds the point (fading over its edge). */
fn earthLocal${i}(uv: vec2f) -> vec2f { return (uv - ${origin}) / ${extent}; }
fn earthWeight${i}(uv: vec2f) -> f32 {
  ${i === 0 ? "return 1.0;" : `let local = earthLocal${i}(uv);
  return smoothstep(0.0, ${f(level.fade)}, ${earthEdge(level)});`}
}
fn earthLevel${i}(uv: vec2f, gx: vec2f, gy: vec2f) -> EarthTexel {
  let local = earthLocal${i}(uv);
  let sx = gx / ${extent};
  let sy = gy / ${extent};
  return EarthTexel(${read(fields, 0)}, ${read(terrain, 1)});
}
fn earthTerrainLevel${i}(uv: vec2f, gx: vec2f, gy: vec2f) -> vec4f {
  let local = earthLocal${i}(uv);
  let sx = gx / ${extent};
  let sy = gy / ${extent};
  return ${read(terrain, 1)};
}
fn earthWaterLevel${i}(uv: vec2f, gx: vec2f, gy: vec2f) -> f32 {
  let local = earthLocal${i}(uv);
  let sx = gx / ${extent};
  let sy = gy / ${extent};
  return ${read(fields, 0)}.a;
}`;
}).join("\n")}

/** The finest geographic level holding uv, blended across each finer level's edge (earthWeight): fields and terrain, the terrain alone, the water alone. */
${["earthTexel: EarthTexel: earthLevel: earthMix", "earthTerrain: vec4f: earthTerrainLevel: mix", "earthWater: f32: earthWaterLevel: mix"].map(line => {
  const [name, type, level, blend] = line.split(": ") as [string, string, string, string];
  const weights = EARTH_LEVELS.slice(1).map((_, k) => `  let w${k + 1} = earthWeight${k + 1}(uv);`).join("\n");
  const pick = (k: number, indent: string): string => k === 0 ? `${indent}t = ${level}0(uv, gx, gy);\n`
    : `${indent}if (w${k} >= 1.0) { t = ${level}${k}(uv, gx, gy); } else {\n${pick(k - 1, indent + "  ")}${indent}  if (w${k} > 0.0) { t = ${blend}(t, ${level}${k}(uv, gx, gy), w${k}); }\n${indent}}\n`;
  return `fn ${name}(uv: vec2f, gx: vec2f, gy: vec2f) -> ${type} {\n${weights}\n  var t: ${type};\n${pick(EARTH_LEVELS.length - 1, "  ")}  return t;\n}`;
}).join("\n\n")}

/** The finest level's fields texel at uv, in radians of arc: where the maps' own detail ends and the fractal's begins. */
fn earthTexelArc(uv: vec2f) -> f32 {
  return ${arcChain(level => level.height)};
}

/** The same for the terrain, whose texels (the globe's) can be finer than the fields': the clouds' own detail ends here. */
fn earthTerrainArc(uv: vec2f) -> f32 {
  return ${arcChain(level => level.height * level.terrainScale)};
}

/** Metres above sea level from the terrain's height channel (a signed square root about 0.5). */
fn earthHeight(encoded: f32) -> f32 {
  let e = encoded * 2.0 - 1.0;
  return sign(e) * e * e * ${f(EARTH_LIGHT.heightRange)};
}

/**
 * The point n moved by fractal detail: octaves of value noise from \`base\` (radians of arc, about the finest map's
 * texel) down to the pixel's \`footprint\`, each half the size and displacing by a share of its own wavelength. Every
 * field sampled at the moved point keeps its broad shape, but each crisp cut through it gains self-similar edges at
 * every zoom: coasts, palette steps and cloud margins grow finer as the eye comes closer, and flat paint stays flat.
 * \`along\` and \`stretch\` draw the octaves out along a direction (the clouds' flow) into streaks.
 */
fn earthFractal(n: vec3f, base: f32, footprint: f32, along: vec3f, stretch: f32, seed: u32) -> vec3f {
  let across = cross(n, along);
  var shift = vec3f(0.0);
  var wavelength = base;
  for (var octave = 0u; octave < 9u; octave++) {
    let resolved = smoothstep(1.0, 2.5, wavelength / max(footprint, 1e-9));
    if (resolved <= 0.0) { break; }
    // The octave's lattice, squeezed along the flow so its features are \`stretch\` times longer than wide.
    let q = (n - along * dot(n, along) * (1.0 - 1.0 / stretch)) / wavelength;
    let k = seed + octave * 101u;
    let push = vec2f(valueNoise(q, k), valueNoise(q + vec3f(17.3, 31.7, 7.1), k + 53u)) * 2.0 - 1.0;
    shift += (across * push.x + along * push.y * stretch * 0.5) * wavelength * 0.42 * resolved;
    wavelength *= 0.5;
  }
  return normalize(n + shift);
}

/** A crisp painted cut of a smooth field at \`at\`. */
fn earthCut(v: f32, at: f32) -> f32 { return smoothstep(at - 0.02, at + 0.02, v); }

/**
 * earthCut no crisper than the pixel resolves: \`spread\` is how much v changes across the pixel. The cut never stairs,
 * and a band of v narrower than a pixel (the surf) fades to its share of the pixel rather than breaking into dots.
 */
fn earthEdge(v: f32, at: f32, spread: f32) -> f32 {
  let h = max(0.02, spread);
  return smoothstep(at - h, at + h, v);
}

${LATTICES.map(l => `const LATTICE_${l.name} = vec3f(${latticeAt(l).map(f).join(", ")});`).join("\n")}
const LATTICE_SIZE = vec3f(${LATTICE_SIZE.map(f).join(", ")});

/**
 * valueNoise(q, seed) for a baked lattice (sky-lattice.ts) at \`at\` (its LATTICE_ constant): the corners interpolated
 * by the noise's own smoothstep weights in one filtered sample. A lattice stored with y and z exchanged takes q.xzy.
 */
fn latticeNoise(q: vec3f, at: vec3f) -> f32 {
  let i = floor(q);
  let t = fract(q);
  let u = t * t * (3.0 - 2.0 * t);
  return textureSampleLevel(skyLattice, lutSampler, (i + u + at) / LATTICE_SIZE, 0.0).r;
}

/** fractalNoise(p · base, octaves, …) for 2 or 3 octaves over the baked lattices \`a\`, \`b\`, \`c\` (\`c\` unread for 2). */
fn latticeFractal(p: vec3f, base: f32, octaves: u32, a: vec3f, b: vec3f, c: vec3f) -> f32 {
  let q0 = p * base;
  let q1 = q0 * 2.03;
  let two = latticeNoise(q0, a) * 0.5 + latticeNoise(q1, b) * 0.25;
  if (octaves == 2u) { return two / 0.75; }
  return (two + latticeNoise(q1 * 2.03, c) * 0.125) / 0.875;
}

/**
 * Light and shade patches at every scale the eye resolves: flat posterised steps of value noise, each layer about five
 * times finer and fainter than the last, fading in as the pixel's \`footprint\` makes it out. Seen whole, the globe's
 * fields break into continent-sized shapes; close in, the same paint breaks into fields and hills, never into grain.
 * The broadest layer reads its baked lattice.
 */
fn earthPatches(p: vec3f, footprint: f32) -> f32 {
  var shade = 0.0;
  var scale = 11.0;
  var amplitude = 0.2;
  for (var layer = 0u; layer < 4u; layer++) {
    let seen = smoothstep(2.0, 6.0, 1.0 / max(scale * footprint, 1e-9));
    if (seen <= 0.0) { break; }
    var value: f32;
    if (layer == 0u) { value = latticeNoise(p * scale, LATTICE_BLOTCH0); } else { value = valueNoise(p * scale, 409u + layer * 31u); }
    shade += (skyPosterise(value, 4.0, 0.08) - 0.5) * amplitude * seen;
    scale *= 5.3;
    amplitude *= 0.65;
  }
  return shade;
}

/**
 * The drawn Earth's paint (look.ts EARTH_PAINT) from the real land's fields: the sea in five flat depths over the real
 * sea floor, a surf line and pack ice; on land the belts by latitude (rainforest, temperate green, boreal forest,
 * tundra) where the fields say forest or open ground, the dry lands in flat steps (savanna or steppe, then ochre desert
 * with rose-sand patches), and ice. Slow noise breaks every belt and step into painted shapes, as the original did, and
 * patches of light and shade break the paint at every zoom. \`p\` is the point the fractal moved; \`waterSpread\` is how
 * much the water field changes across the pixel, which its coast and surf are cut to (earthEdge). Only the coast's
 * pixels paint both the sea and the land; the desert's noise runs only where the desert shows. Its slow noise reads the
 * baked lattices.
 */
fn earthPaint(fields: vec4f, waterSpread: f32, depth: f32, p: vec3f, latitude: f32, footprint: f32) -> vec3f {
  let lat = abs(latitude);
  let region = latticeFractal(p, 3.0, 3u, LATTICE_REGION0, LATTICE_REGION1, LATTICE_REGION2) * 2.0 - 1.0;
  let water = earthEdge(fields.a, 0.5, waterSpread);
  var ground = vec3f(0.0);
  if (water < 1.0) {
    // The land: belts by latitude, forest where the fields say so.
    let forest = earthCut(fields.g + 0.06 * region, 0.42);
    ground = mix(GREEN, mix(TROPIC, BOREAL, earthCut(lat + 4.0 * region, 38.0)), forest * 0.9);
    ground = mix(ground, TUNDRA, earthCut(lat + 3.0 * region, 62.0) * (1.0 - forest) * 0.9);
    // The dry lands in two flat steps toward savanna (tropics) or steppe (mid-latitudes), then the desert proper. Where
    // the real ground sits near a step (summer farmland), the patches break it into a mosaic of green and tan fields.
    let dry = fields.r + 0.08 * region + 0.25 * earthPatches(p + vec3f(1.7, 0.0, 0.0), footprint);
    let arid = mix(SAVANNA, STEPPE, earthCut(lat, 28.0));
    ground = mix(ground, arid, (earthCut(dry, 0.22) + earthCut(dry, 0.4)) * 0.5);
    let desert = (earthCut(dry, 0.6) + earthCut(dry, 0.76)) * 0.5;
    if (desert > 0.0) {
      let blotch = latticeFractal(p, 11.0, 3u, LATTICE_BLOTCH0, LATTICE_BLOTCH1, LATTICE_BLOTCH2);
      let dunes = latticeNoise((p * vec3f(40.0, 90.0, 40.0)).xzy, LATTICE_DUNES);
      ground = mix(ground, mix(OCHRE, SAND, earthCut(blotch * 0.8 + 0.5 * dunes, 0.62) * 0.5), desert);
    }
    let ice = earthCut(fields.b, 0.5);
    ground = mix(ground, ICE, ice);
    ground *= 1.0 + earthPatches(p, footprint) * (1.0 - ice * 0.7);
  }
  var ocean = vec3f(0.0);
  if (water > 0.0) {
    // The sea: deep basins to the shallow shelves, in flat depths; the surf along every coast; pack ice to the poles.
    let swell = latticeFractal(p, 7.0, 2u, LATTICE_SWELL0, LATTICE_SWELL1, LATTICE_SWELL1) - 0.5;
    let shallow = clamp(exp(-depth / 150.0) * 0.55 + exp(-depth / 1800.0) * 0.45 + 0.12 * swell, 0.0, 1.0);
    ocean = mix(DEEP_OCEAN, SHALLOW_OCEAN, skyPosterise(shallow, 5.0, 0.08));
    ocean = mix(ocean, ICE, earthCut(lat + 2.0 * region, 80.0) * 0.85);
    let surf = water - earthEdge(fields.a, 0.64, waterSpread);
    ocean = mix(ocean, COAST, surf * 0.8);
    ocean *= 1.0 + earthPatches(p + vec3f(0.31), footprint) * 0.35;
  }
  return mix(ground, ocean, water);
}

/** East on the sphere at n. */
fn earthEast(b: SkyBody, n: vec3f) -> vec3f { return normalize(cross(b.north.xyz, n) + vec3f(1e-6, 0.0, 0.0)); }

/**
 * The relief's slope at n (radii per radius, along east and north): the measured heights' gradient over the pixel's
 * footprint, steepened, plus ridged procedural octaves where the ground is rugged, each fading in once it resolves.
 */
fn earthSlope(b: SkyBody, n: vec3f, uv: vec2f, gx: vec2f, gy: vec2f, footprint: f32, height: f32) -> vec2f {
  let cosLat = max(length(cross(b.north.xyz, n)), 0.05);
  // At least the near level's terrain texel, so a magnified heightfield never steps.
  let delta = max(max(abs(gx), abs(gy)), vec2f(${f((NEAREST.east - NEAREST.west) / 360 / (NEAREST.width * NEAREST.terrainScale))}, ${f((NEAREST.north - NEAREST.south) / 180 / (NEAREST.height * NEAREST.terrainScale))}));
  let hx = earthHeight(earthTerrain(uv + vec2f(delta.x, 0.0), gx, gy).r) - earthHeight(earthTerrain(uv - vec2f(delta.x, 0.0), gx, gy).r);
  let hy = earthHeight(earthTerrain(uv - vec2f(0.0, delta.y), gx, gy).r) - earthHeight(earthTerrain(uv + vec2f(0.0, delta.y), gx, gy).r);
  let measured = vec2f(hx / (2.0 * delta.x * TAU * cosLat), hy / (2.0 * delta.y * PI)) / ${f(6_371_000)} * ${f(EARTH_LIGHT.reliefGain)};
  // Ridged octaves (Luna's crater octaves' fade), strong in mountains and on steep measured ground, gone on the plains.
  let rugged = clamp(length(measured) * 4.0 + smoothstep(300.0, 2000.0, height), 0.0, 1.0);
  if (rugged <= 0.0) { return measured; }
  let east = earthEast(b, n);
  let north = cross(n, east);
  var detail = vec2f(0.0);
  var scale = 900.0;
  var amplitude = ${f(EARTH_LIGHT.reliefDetail)};
  for (var octave = 0u; octave < 3u; octave++) {
    let resolved = smoothstep(2.0, 6.0, 1.0 / max(scale * footprint, 1e-7));
    if (resolved <= 0.0) { break; }
    let q = n * scale;
    let seed = 211u + octave * 97u;
    let rx = abs(valueNoise(q + east * 0.3, seed) * 2.0 - 1.0) - abs(valueNoise(q - east * 0.3, seed) * 2.0 - 1.0);
    let ry = abs(valueNoise(q + north * 0.3, seed) * 2.0 - 1.0) - abs(valueNoise(q - north * 0.3, seed) * 2.0 - 1.0);
    detail -= vec2f(rx, ry) / 0.6 * amplitude * resolved;
    scale *= 3.0;
    amplitude *= 0.5;
  }
  return measured + detail * rugged;
}

/**
 * The day's cloud density at n, as the maps hold it (no fractal detail): broad light and shadow read this. The field
 * drifts east about the axis by the body's \`prime.w\` (earth-light.ts cloudDrift); the ground stays.
 */
fn earthCloudAt(b: SkyBody, n: vec3f, gx: vec2f, gy: vec2f) -> f32 {
  return earthTerrain(bodyUv(b, n, b.prime.w), gx, gy).g;
}

/**
 * The point of the undrifted field over v: v turned west about the axis by the drift, whose cosine and sine are
 * \`turn\`. The fractal margins are cut in this frame, so they travel with their clouds rather than boil in place.
 */
fn cloudUndrift(b: SkyBody, v: vec3f, turn: vec2f) -> vec3f {
  let k = b.north.xyz;
  return v * turn.x - cross(k, v) * turn.y + k * (dot(k, v) * (1.0 - turn.x));
}

/** The density's three painted cuts (cloudAlpha): veil, deck, tops. */
const CLOUD_CUTS = vec3f(0.4, 0.62, 0.84);

/**
 * The cover finer than the maps hold, added to the map's density \`map\` at n: octaves of value noise from \`base\`
 * down, drawn out along the flow like the margins (earthFractal), each half the size and \`EARTH_LIGHT.cloudDetailFall\`
 * as strong. Cut by the painted levels, they break a mass's margin into flecks and holes and its deck and tops into
 * shapes, where the map alone would leave a bilinear blob. An octave shows only once it spans several pixels, so it
 * paints flat shapes rather than grain or shimmer and the globe, whose pixels are near the map's texel, keeps the map's
 * clouds; clear sky stays clear.
 */
fn cloudDetail(n: vec3f, map: f32, base: f32, footprint: f32, along: vec3f, stretch: f32) -> f32 {
  let weight = smoothstep(0.12, 0.36, map);
  if (weight <= 0.0) { return 0.0; }
  var detail = 0.0;
  var wavelength = base;
  var amplitude = ${f(EARTH_LIGHT.cloudDetail)};
  for (var octave = 0u; octave < 5u; octave++) {
    let seen = smoothstep(${f(EARTH_LIGHT.cloudDetailPixels[0])}, ${f(EARTH_LIGHT.cloudDetailPixels[1])}, wavelength / max(footprint, 1e-9));
    if (seen <= 0.0) { break; }
    let q = (n - along * dot(n, along) * (1.0 - 1.0 / stretch)) / wavelength;
    detail += (valueNoise(q, 701u + octave * 97u) - 0.5) * amplitude * seen;
    wavelength *= 0.5;
    amplitude *= ${f(EARTH_LIGHT.cloudDetailFall)};
  }
  return detail * weight;
}

/**
 * The day's cloud density over \`over\` with fractal margins drawn out along the clouds' own flow (the terrain's
 * doubled angle): banded weather frays into long streaks and feathers, scattered cloud into rounder breaks; finer than
 * the maps, cloudDetail's cover. With it (y) how much it changes across the pixel, toward its neighbours (\`overX\`,
 * \`overY\` on the shell) as the fractal moves them, where that can soften a cut: elsewhere 0. All of it is read in the
 * drifting field's frame (cloudUndrift).
 */
fn earthCloudDensity(b: SkyBody, over: vec3f, overX: vec3f, overY: vec3f, gx: vec2f, gy: vec2f, footprint: f32) -> vec2f {
  let turn = vec2f(cos(b.prime.w), sin(b.prime.w));
  let n = cloudUndrift(b, over, turn);
  let nx = cloudUndrift(b, overX, turn);
  let ny = cloudUndrift(b, overY, turn);
  let uv = bodyUv(b, n, 0.0);
  let t = earthTerrain(uv, gx, gy);
  let flow = t.ba * 2.0 - 1.0;
  let angle = 0.5 * atan2(flow.y, flow.x);
  let east = earthEast(b, n);
  let north = cross(n, east);
  // The doubled angle is in the map's frame (x east, y south).
  let along = east * cos(angle) - north * sin(angle);
  let base = max(2.0 * earthTerrainArc(uv), ${f(EARTH_LIGHT.cloudFeature / 6_371_000)});
  let stretch = mix(1.5, 4.0, clamp(length(flow), 0.0, 1.0));
  let moved = earthFractal(n, base, footprint, along, stretch, 503u);
  let map = earthTerrain(bodyUv(b, moved, 0.0), gx, gy).g;
  let density = map + cloudDetail(n, map, base, footprint, along, stretch);
  if (density <= 0.2 || density >= 0.97) { return vec2f(density, 0.0); }
  // The cover's own change across the pixel about the moved point; the fractal squeezes it at most about threefold,
  // so a density farther than that from every cut has none to soften and skips the neighbours' fractals.
  let mapX = earthTerrain(bodyUv(b, normalize(moved + nx - n), 0.0), gx, gy).g;
  let mapY = earthTerrain(bodyUv(b, normalize(moved + ny - n), 0.0), gx, gy).g;
  let detailX = cloudDetail(nx, mapX, base, footprint, along, stretch);
  let detailY = cloudDetail(ny, mapY, base, footprint, along, stretch);
  let cuts = abs(CLOUD_CUTS - density);
  if (min(cuts.x, min(cuts.y, cuts.z)) >= 3.0 * length(vec2f(mapX + detailX, mapY + detailY) - density) + 0.02) { return vec2f(density, 0.0); }
  // The neighbours under this pixel's flow, which barely turns across it.
  let x = earthTerrain(bodyUv(b, earthFractal(nx, base, footprint, along, stretch, 503u), 0.0), gx, gy).g + detailX;
  let y = earthTerrain(bodyUv(b, earthFractal(ny, base, footprint, along, stretch, 503u), 0.0), gx, gy).g + detailY;
  return vec2f(density, length(vec2f(x, y) - density));
}

/**
 * The density cut crisply into three painted levels (veil, deck, tops): flat shapes with clean edges, each cut no
 * crisper than the pixel resolves (earthEdge: \`spread\` is the density's change across it). The veil starts well
 * above thin weather, so scattered fair-weather cloud falls clear and the fronts and storms carry the picture.
 */
fn cloudAlpha(cover: f32, spread: f32) -> f32 {
  return earthEdge(cover, CLOUD_CUTS.x, spread) * 0.5 + earthEdge(cover, CLOUD_CUTS.y, spread) * 0.3 + earthEdge(cover, CLOUD_CUTS.z, spread) * 0.18;
}

/** The clouds' shadow on the ground at n: the cover where the sun's way up meets the cloud shell. */
fn earthCloudShadow(b: SkyBody, n: vec3f, gx: vec2f, gy: vec2f) -> f32 {
  let l = b.toSun.xyz;
  let rise = max(dot(n, l), 0.08);
  let p = normalize(n + (l - n * rise) * (CLOUD_SHELL / rise));
  return 1.0 - ${f(EARTH_LIGHT.cloudShadow)} * cloudAlpha(earthCloudAt(b, p, gx * 3.0, gy * 3.0), 0.0);
}

/** How far along d from o the cloud shell is met: the near side, or the far one from inside; ≤ 0 for neither. */
fn cloudShellAlong(o: vec3f, d: vec3f) -> f32 {
  let hit = raySphere(o, d, 1.0 + CLOUD_SHELL);
  return select(hit.x, hit.y, hit.x <= 0.0);
}

struct EarthCloud { color: vec3f, transmittance: f32 }
/**
 * The clouds where d meets the cloud shell, painted as the original drawn Earth's were: the real day's density cut
 * into three flat levels with fractal, flow-drawn margins; each mass lit on its sunward edge and shaded on the far
 * one, its tone stepped into a few flat values between the crown and the cool shade. \`dx\`, \`dy\`: the neighbouring
 * pixels' directions, whose points on the shell (or as far along, off it) the margins are cut to.
 */
fn earthCloudLayer(b: SkyBody, o: vec3f, d: vec3f, dx: vec3f, dy: vec3f, gx: vec2f, gy: vec2f, footprint: f32, sun: vec3f) -> EarthCloud {
  var cloud = EarthCloud(vec3f(0.0), 1.0);
  let along = cloudShellAlong(o, d);
  if (along <= 0.0) { return cloud; }
  let p = o + d * along;
  let radius = length(p);
  let n = p / radius;
  let alongX = cloudShellAlong(o, dx);
  let alongY = cloudShellAlong(o, dy);
  let nx = normalize(o + dx * select(along, alongX, alongX > 0.0));
  let ny = normalize(o + dy * select(along, alongY, alongY > 0.0));
  let cover = earthCloudDensity(b, n, nx, ny, gx, gy, footprint);
  let density = cover.x;
  let alpha = cloudAlpha(density, cover.y);
  if (alpha <= 0.002) { return cloud; }
  let l = b.toSun.xyz;
  let lambert = dot(n, l);
  // The light's way across the globe: a mass's sunward edge is lit, its far edge shaded.
  let sunward = normalize(l - n * lambert + n * 1e-5);
  let relief = clamp(footprint * 6.0, ${f(4000 / 6_371_000)}, ${f((0.35 * Math.PI) / 180)});
  let coverSun = earthCloudAt(b, normalize(n + sunward * relief), gx, gy);
  let coverAway = earthCloudAt(b, normalize(n - sunward * relief), gx, gy);
  let form = clamp((coverAway - coverSun) * 1.3 + 0.6 + density * 0.25, 0.0, 1.0);
  let tone = skyPosterise(form, 4.0, 0.08);
  let through = earthAirSun(max(i32(b.toSun.w), 0), radius, lambert);
  // The sun keeps its strength but little of its reddening: the warmth belongs to the dusk band, not the whole deck.
  let incident = sun * mix(vec3f(luminance(through)), through, 0.12);
  let shade = pow(clamp((lambert + 0.02) / 1.02, 0.0, 1.0), 0.7);
  // Past the terminator the masses keep a faint cool moonlit tone.
  let moonlit = mix(CLOUD_SHADOW, CLOUD_CROWN, tone) * MOONLIGHT * ${f(EARTH_LIGHT.moonCloud)} * earthMoonlit(lambert);
  cloud.color = (mix(CLOUD_SHADOW, CLOUD_CROWN, tone) * incident * shade * ${f(EARTH_LIGHT.cloudKey)} + moonlit) * alpha;
  cloud.transmittance = 1.0 - alpha;
  return cloud;
}

/**
 * The night's towns at a pixel whose mean side is \`fine\` (on the unit sphere), at the fractal-moved point \`p\`: Black
 * Marble's light \`city\` cut into three flat tiers, 0 unlit to 3 (the suburbs' dim amber, the towns' sodium, the cities'
 * white cores), crisp shapes from the whole globe. Close up (low orbit) those cuts would lie as flat smears, so lattice
 * cells light as single dots instead, more of them where the city is brighter, the brighter ones towns and cores: cells
 * of 21 km, then 4 km, each faded in once it spans a few pixels. The mean side, not the long one, so a town
 * foreshortened toward the horizon still breaks up.
 */
fn earthTownTier(city: f32, p: vec3f, fine: f32) -> f32 {
  var tier = earthCut(city, 0.06) + earthCut(city, 0.2) + earthCut(city, 0.5);
  for (var layer = 0u; layer < 2u; layer++) {
    let scale = select(1500.0, 300.0, layer == 0u);
    let seen = smoothstep(2.0, 6.0, 1.0 / max(scale * fine, 1e-9));
    if (seen <= 0.0) { break; }
    let q = p * scale;
    let c = bitcast<vec3u>(vec3i(floor(q)));
    let h = ((c.x * 73856093u) ^ (c.y * 19349663u) ^ (c.z * 83492791u) ^ (733u + layer)) * 2654435761u;
    let r = f32(h >> 8u) / 16777216.0;
    let lit = step(length(fract(q) - 0.5), 0.3) * step(r, smoothstep(0.02, 0.5, city));
    let lattice = 1.0 + step(0.15, city) + step(0.45, city) * step(r, 0.35);
    tier = mix(tier, lit * lattice, seen);
  }
  return tier;
}

/** A town tier's light (earthTownTier): none, the suburbs' amber, the towns' sodium, the cores' white, blended between. */
fn earthTownLight(tier: f32) -> vec3f {
  var light = CITY_GLOW * ${f(EARTH_LIGHT.citySuburb)} * clamp(tier, 0.0, 1.0);
  light = mix(light, CITY, clamp(tier - 1.0, 0.0, 1.0));
  light = mix(light, CITY_CORE * ${f(EARTH_LIGHT.cityCore)}, clamp(tier - 2.0, 0.0, 1.0));
  return light * CITY_LEVEL;
}

/**
 * Earth's ground at the ray's hit: the finest geographic level's fields, read at the point moved by fractal detail
 * and painted in the drawn Earth's palette; the measured relief and its procedural ridges turned toward the real sun,
 * the day's clouds standing over it and their shadows on it, sun glint on open water, the dusk band and the night
 * side's cities. Under the deck's full tops (cloudAlpha's 0.98) the ground would add 2 % of its light to the cloud's
 * own: there it is not painted.
 */
fn earthGroundPaint(b: SkyBody, o: vec3f, d: vec3f, dx: vec3f, dy: vec3f, sunlight: vec3f) -> vec3f {
  let l = b.toSun.xyz;
  let n = spherePoint(o, d, 1.0);
  let uv = bodyUv(b, n, 0.0);
  let ndx = spherePoint(o, dx, 1.0);
  let ndy = spherePoint(o, dy, 1.0);
  let gx = wrapDelta(bodyUv(b, ndx, 0.0) - uv);
  let gy = wrapDelta(bodyUv(b, ndy, 0.0) - uv);
  let footprint = max(length(ndx - n), length(ndy - n));
  let clouds = earthCloudLayer(b, o, d, dx, dy, gx, gy, footprint, bodySun());
  if (clouds.transmittance < 0.021) { return clouds.color; }
  let east = earthEast(b, n);
  let north = cross(n, east);
  let base = 2.0 * earthTexelArc(uv);
  let moved = earthFractal(n, base, footprint, east, 1.0, 307u);
  let at = bodyUv(b, moved, 0.0);
  let t = earthTexel(at, gx, gy);
  let height = earthHeight(t.terrain.r);
  // How much the water field changes across the pixel, at the neighbours' own moved points: a coast cut harder than
  // that stairs, and a surf line thinner than a pixel breaks into dots. Open sea and inland have no cut to soften.
  var waterSpread = 0.0;
  if (t.fields.a > 0.02 && t.fields.a < 0.98) {
    let x = earthWater(bodyUv(b, earthFractal(ndx, base, footprint, east, 1.0, 307u), 0.0), gx, gy);
    let y = earthWater(bodyUv(b, earthFractal(ndy, base, footprint, east, 1.0, 307u), 0.0), gx, gy);
    waterSpread = length(vec2f(x, y) - t.fields.a);
  }
  let water = earthEdge(t.fields.a, 0.5, waterSpread);
  let paint = earthPaint(t.fields, waterSpread, max(-height, 0.0), moved, asin(clamp(dot(n, b.north.xyz), -1.0, 1.0)) * ${f(1 / DEG)}, footprint);
  let lambert = dot(n, l);
  // The relief turns only the lit land: open sea and the night side keep the sphere's own normal.
  var normal = n;
  if (water < 1.0 && lambert > 0.0) {
    let slope = earthSlope(b, n, uv, gx, gy, footprint, height) * (1.0 - water);
    normal = normalize(n - east * slope.x - north * slope.y);
  }
  let sun = bodySun() * mix(vec3f(luminance(sunlight)), sunlight, 0.2);
  let day = pow(max(lambert, 0.0), ${f(EARTH_LIGHT.dayPower)});
  // The relief's light against the sphere's own, stepped into flat planes as a painter lays them (steps of 0.2 with
  // level ground on one): slopes facing the sun brighten, those turned away fall into shade.
  let relief = skyPosterise(clamp((max(dot(normal, l), 0.0) + 0.04) / (max(lambert, 0.0) + 0.04), 0.0, 2.2) / 2.2, 12.0, 0.12) * 2.2;
  let shadow = earthCloudShadow(b, n, gx, gy);
  var ground = paint * day * relief * shadow * ${f(EARTH_LIGHT.surfaceKey)} * sun;
  // The glint is the sun's own light off the sea: white at midday, warmed and dimmed by the air toward the terminator
  // (the sunlight over its overhead colour).
  let mirror = max(dot(n, normalize(l - d)), 0.0);
  let glint = (pow(mirror, 1200.0) * 0.35 + pow(mirror, 120.0) * 0.02) * water * shadow * GLINT_LEVEL;
  let overhead = earthAirSun(max(i32(b.toSun.w), 0), 1.0, 1.0);
  ground += SUN_CORE * sunlight / max(overhead, vec3f(1e-3)) * glint * day * luminance(bodySun());
  let dusk = smoothstep(-DUSK_HALF * 0.5, 0.0, lambert) * (1.0 - smoothstep(0.0, DUSK_HALF, lambert));
  ground = ground * mix(vec3f(1.0), DUSK, dusk * 0.25) + DUSK * dusk * luminance(sun) * 0.008;
  let dark = 1.0 - smoothstep(-0.08, 0.0, lambert);
  // The night's towns as painted lights (earthTownTier): Black Marble's city light read at the fractal-moved point,
  // broken by the same zoom-faded patches. Only the night's land reads them; the light dome over them, the same map
  // read a few mips coarser, spills over the coast too.
  var towns = vec3f(0.0);
  if (dark > 0.0) {
    let texels = max(length(gx * vec2f(textureDimensions(earthNight))), length(gy * vec2f(textureDimensions(earthNight))));
    let dome = textureSampleLevel(earthNight, bodySampler, at, max(log2(max(texels, 1e-6)), 0.0) + ${f(EARTH_LIGHT.cityHaloMips)}).r;
    towns = CITY * CITY_LEVEL * ${f(EARTH_LIGHT.cityHalo)} * smoothstep(0.04, 0.5, dome);
    if (water < 1.0) {
      let city = textureSampleGrad(earthNight, bodySampler, at, gx, gy).r + 0.4 * earthPatches(moved + vec3f(2.3, 0.0, 0.0), footprint);
      towns += earthTownLight(earthTownTier(city, moved, sqrt(length(ndx - n) * length(ndy - n)))) * (1.0 - water);
    }
  }
  ground += (paint * MOONLIGHT * ${f(EARTH_LIGHT.moonGround)} + NIGHT * 0.12) * earthMoonlit(lambert) + towns * dark;
  return ground * clouds.transmittance + clouds.color;
}

/** All geographic and procedural detail lives in the turning map frame, never in the camera's axes. */
fn earthFrame(b: SkyBody, v: vec3f) -> vec3f {
  return vec3f(dot(cross(b.north.xyz, b.prime.xyz), v), dot(b.north.xyz, v), dot(b.prime.xyz, v));
}

fn earthGround(b: SkyBody, o: vec3f, d: vec3f, dx: vec3f, dy: vec3f, sunlight: vec3f) -> vec3f {
  var local = b;
  local.north = vec4f(0.0, 1.0, 0.0, b.north.w);
  local.prime = vec4f(0.0, 0.0, 1.0, b.prime.w);
  local.toSun = vec4f(earthFrame(b, b.toSun.xyz), b.toSun.w);
  return earthGroundPaint(local, earthFrame(b, o), earthFrame(b, d), earthFrame(b, dx), earthFrame(b, dy), sunlight);
}
`, [lightModule, colorModule, sphereModule, skyBodiesModule, skyNoiseModule]);

/**
 * Luna's, Mars's, Venus's and Ceres's ground at a ray's hit (`lunaGround`, `marsGround`, `venusGround`, `ceresGround`):
 * their maps, paint, relief and craters under the sun, `bodySun` the renderer's as for Earth. And the sun itself along
 * a ray (`sunSeen`), which lights itself.
 */
export const skyGroundModule = wgsl("sky ground", /* wgsl */ `
// Independent mip chains and longitude wraps: Mars in layer 0, Venus in layer 1, Ceres in layer 2, Luna in layer 3.
@group(1) @binding(6) var rockSurfaces: texture_2d_array<f32>;

// The paint (look.ts MARS_PAINT), linear.
const MARS_DUSK = ${rgb(MARS_PAINT.terminator)};
const MARS_NIGHT = ${rgb(MARS_PAINT.night)};
const MARS_TONES = array<vec3f, 6>(${rgb(MARS_PAINT.dark)}, ${rgb(MARS_PAINT.canyon)}, ${rgb(MARS_PAINT.rust)}, ${rgb(MARS_PAINT.dust)}, ${rgb(MARS_PAINT.ochre)}, ${rgb(MARS_PAINT.sand)});
const MARS_ICE = ${rgb(MARS_PAINT.ice)};
const VENUS_TONES = array<vec3f, 3>(${rgb(VENUS_PAINT.trough)}, ${rgb(VENUS_PAINT.gold)}, ${rgb(VENUS_PAINT.crown)});
const VENUS_GLOW = vec3f(${linearColor(VENUS_PAINT.glow).map(c => f(c * VENUS_PAINT.glowLevel)).join(", ")});
/** The clouds scatter the surface's glow over about 100 km: its map is never read sharper than this (uv). */
const VENUS_GLOW_SPREAD = 0.003;
/** How far toward the sun the map's shadow march looks (radii). */
const MAP_SHADOW_REACH = 0.08;
/**
 * The light a shadow on Luna's ground keeps: a share of the open ground's around it (the bounce off the sunlit crater
 * walls and Earth's light), so a crater by the terminator reads as a crisp dark shadow with its floor still in it,
 * never black ink. Its hue is half cooled to Earthshine's (space-sky.ts EARTHSHINE) as a grey ground would show it:
 * the highlands' warmth is taken out of the tint, so the shade reads cool against the warm sunlit ground, never olive.
 */
const LUNA_SHADOW_FILL = 0.15;
const LUNA_SHADOW_TINT = vec3f(${(([r, g, b]) => earthshineColor([1, 1, 1]).map((c, k) => f((1 + c) / 2 * (0.2126 * r + 0.7152 * g + 0.0722 * b) / [r, g, b][k]!)).join(", "))(linearColor(LUNA_PAINT.highland))});
/** Luna's flat tones (look.ts LUNA_PAINT), linear, darkest to palest: the map's tone runs from the first to the last. */
const LUNA_TONES = array<vec3f, ${Object.keys(LUNA_PAINT).length}>(${Object.values(LUNA_PAINT).map(rgb).join(", ")});
const LUNA_STEPS = ${f(Object.keys(LUNA_PAINT).length - 1)};
/** The map's tone at the shore, where the seas' tones give way to the highlands', and where the rays' tone begins. */
const LUNA_SHORE = ${f((LUNA_SEA_TONES - 0.5) / LUNA_TONE_CUTS.length)};
const LUNA_RAY = ${f((LUNA_TONE_CUTS.length - 1.5) / LUNA_TONE_CUTS.length)};
/** The young maria keep this share of the highlands' crater relief: a little smoother, still crisp. */
const LUNA_MARE_CRATERS = 0.75;
/**
 * Young ejecta and rays (Tycho's across the south) are fresher still: they keep this share, so up close a ray lies as a
 * clean pale streak over the cratered ground instead of drowning in bowls and their shadows.
 */
const LUNA_RAY_CRATERS = 0.3;
/** Luna's share of the sun's hue, against the other bodies' EARTH_LIGHT.sunChroma: the highlands keep their warm grey. */
const LUNA_SUN_HUE = ${f(0.5 / EARTH_LIGHT.sunChroma)};
// Ceres's greys (look.ts CERES_PAINT), linear: the rock's tone from darkest to palest, and its salt.
const CERES_TONES = array<vec3f, 3>(${rgb(CERES_PAINT.dark)}, ${rgb(CERES_PAINT.ground)}, ${rgb(CERES_PAINT.pale)});
const CERES_SALT = ${rgb(CERES_PAINT.salt)};
// The sun (SUN_LOOK), linear: its face's tones by heat, each at its light, and what stands off its limb.
const SUN_TONES = array<vec3f, ${SUN_LOOK.tones.length}>(${SUN_LOOK.tones.map(([hex, level]) => `vec3f(${linearColor(hex).map(c => f(c * level)).join(", ")})`).join(", ")});
const SUN_FLAME = ${rgb(SUN_LOOK.flame)};
const SUN_EMBER = ${rgb(SUN_LOOK.ember)};
const SUN_DISC = ${f(SUN_LOOK.disc)};
/** The disc's angular radius, as its logarithm, from where the eye begins to adapt to it to where it has. */
const SUN_NEAR = vec2f(${f(Math.log(SUN_LOOK.near[0]))}, ${f(Math.log(SUN_LOOK.near[1]))});
const SUN_GRAIN = ${f(SUN_LOOK.grain)};
const SUN_ROLL = ${f(SUN_LOOK.roll)};
const SUN_SWIRL = ${f(SUN_LOOK.swirl)};
/** The sun's poles in the system's axes: the planets' plane's. */
const SUN_POLE = vec3f(${ECLIPTIC_POLE.map(f).join(", ")});

/**
 * Venus's opaque cloud deck (build/textures/venus.ts): amber troughs, gold banks, cream crowns, a cloud top's soft falloff
 * (Minnaert, k below one: almost as bright toward the limb as at the centre) and light wrapping a little past the
 * terminator. On the night side the surface's thermal glow, spread by the clouds and dimmed where they thicken.
 */
fn venusGround(b: SkyBody, o: vec3f, d: vec3f, dx: vec3f, dy: vec3f, sunlight: vec3f) -> vec3f {
  let n = spherePoint(o, d, 1.0);
  let uv = bodyUv(b, n, 0.0);
  let gx = wrapDelta(bodyUv(b, spherePoint(o, dx, 1.0), 0.0) - uv);
  let gy = wrapDelta(bodyUv(b, spherePoint(o, dy, 1.0), 0.0) - uv);
  let deck = textureSampleGrad(rockSurfaces, bodySampler, uv, 1, gx, gy);
  let widen = max(1.0, VENUS_GLOW_SPREAD / max(max(length(gx), length(gy)), 1e-7));
  let glow = textureSampleGrad(rockSurfaces, bodySampler, uv, 1, gx * widen, gy * widen).b;
  let lambert = dot(n, b.toSun.xyz);
  let facing = max(dot(n, -d), 0.15);
  let lit = pow(max((lambert + 0.03) / 1.03, 0.0), 0.82) * pow(facing, -0.18);
  let sun = bodySun();
  let night = 1.0 - smoothstep(-0.1, 0.06, lambert);
  let ember = VENUS_GLOW * luminance(sun * VENUS_TONES[2]) * glow * mix(1.0, 0.3, deck.g) * sqrt(facing) * night;
  let tone = clamp(deck.r, 0.0, 1.0) * 2.0;
  let stop = u32(min(floor(tone), 1.0));
  let albedo = mix(VENUS_TONES[stop], VENUS_TONES[stop + 1u], tone - f32(stop));
  return sun * sunlight * albedo * lit + ember;
}

/** The shadow a crater's rim casts into its own bowl and its shading, summed over one octave about n. */
struct CraterSum { slope: vec3f, height: f32, lit: f32 }

/**
 * One octave of craters about the unit sphere's point n, \`scale\` cells per radius: each cell of the 2 × 2 × 2 about
 * the point may hold one, sized up to half a cell, and each has its own age. A few stand fresh, a deep bowl under a
 * sharp raised rim; most are worn down to a shallow dish, its floor filled level and its rim low and broad. The slope
 * of the summed height across the surface (radii per radius) and the height (cell units) for the albedo, both at
 * \`relief\`, and how much of the sun reaches the point past the rims: \`toward\` is the sun's way across the surface,
 * \`rise\` the tangent of its elevation, so a bowl lies in its rim's shadow as long as a painter would draw it near the
 * terminator.
 */
fn craters(n: vec3f, scale: f32, seed: u32, keep: f32, relief: f32, toward: vec3f, rise: f32) -> CraterSum {
  let q = n * scale;
  let base = vec3i(floor(q - 0.5));
  var sum = CraterSum(vec3f(0.0), 0.0, 1.0);
  for (var k = 0u; k < 8u; k++) {
    let cell = base + vec3i(i32(k & 1u), i32((k >> 1u) & 1u), i32((k >> 2u) & 1u));
    let h = cellHash(cell, seed);
    if (f32(h & 0xffffu) / 65535.0 > keep) { continue; }
    let jitter = vec3f(skyRandom(h + 1u), skyRandom(h + 2u), skyRandom(h + 3u));
    let radius = mix(0.16, 0.48, pow(skyRandom(h + 4u), 2.0));
    var v = q - (vec3f(cell) + jitter);
    v -= n * dot(v, n);
    let dist = length(v);
    let x = dist / radius;
    if (x > 2.2) { continue; }
    let fresh = pow(skyRandom(h + 5u), 3.0);
    let depth = mix(0.06, 0.3, fresh);
    let rimHeight = mix(0.012, 0.09, fresh);
    let w = mix(0.5, 0.26, fresh);
    // Height over the radius: a bowl inside (the worn one's floor flatter), a rim at the edge, ejecta falling off outside.
    let power = mix(4.0, 2.0, fresh);
    let curve = pow(x, power);
    let bowl = select(0.0, depth * (curve - 1.0), x < 1.0);
    let dBowl = select(0.0, depth * power * curve / max(x, 1e-4), x < 1.0);
    let rim = rimHeight * exp(-((x - 1.0) * (x - 1.0)) / (w * w));
    let dRim = rim * (-2.0 * (x - 1.0) / (w * w));
    sum.height += (bowl + rim) * radius * relief;
    sum.slope += (dBowl + dRim) * v / max(dist, 1e-5) * relief;
    if (x < 1.0) {
      // Toward the sun the bowl climbs to its rim \`exit\` away: the point is lit if the sun stands above that climb.
      let along = dot(v, toward);
      let exit = -along + sqrt(max(along * along - dist * dist + radius * radius, 0.0));
      // At the sunward rim the point stands as high as the rim: nothing left to climb.
      let here = bowl + rim;
      let need = max(rimHeight - here, 0.0) * radius * relief / max(exit, 0.02 * radius);
      sum.lit *= smoothstep(need * 0.85, need * 1.15 + 1e-6, rise);
    }
  }
  return sum;
}

/** Every crater octave the pixel's footprint (radii) resolves, from \`coarse\` cells per radius, each twice as fine. */
fn craterField(n: vec3f, footprint: f32, coarse: f32, octaves: u32, strength: f32, seed: u32, toward: vec3f, rise: f32) -> CraterSum {
  var sum = CraterSum(vec3f(0.0), 0.0, 1.0);
  var scale = coarse;
  for (var o = 0u; o < octaves; o++) {
    // A crater octave fades in once its cells span a few pixels, so it never aliases.
    let resolved = smoothstep(2.0, 6.0, 1.0 / (scale * max(footprint, 1e-7)));
    if (resolved <= 0.0) { break; }
    let octave = craters(n, scale, seed + o * 101u, 0.4, resolved * strength, toward, rise);
    sum.slope += octave.slope;
    sum.height += octave.height;
    sum.lit *= mix(1.0, octave.lit, resolved);
    scale *= 2.0;
  }
  return sum;
}

/** Height in radii from a layer's alpha: 0 is Mars, 2 Ceres and 3 Luna in the rock array. */
fn mapHeight(layer: i32, uv: vec2f, relief: f32) -> f32 {
  return (textureSampleLevel(rockSurfaces, bodySampler, uv, layer, 0.0).a - 0.5) * relief;
}

/**
 * How much of the sun reaches n past the map's own relief (its great craters and basins): a march toward the sun over
 * the height map, in steps doubling from a texel, against the sun's climb \`rise\` and the sphere's fall away.
 */
fn mapShadow(layer: i32, b: SkyBody, n: vec3f, uv: vec2f, toward: vec3f, rise: f32, relief: f32) -> f32 {
  let here = mapHeight(layer, uv, relief);
  var lit = 1.0;
  var stride = TAU / f32(textureDimensions(rockSurfaces).x);
  for (var k = 0u; k < 6u; k++) {
    if (stride > MAP_SHADOW_REACH) { break; }
    let p = normalize(n + toward * stride);
    let above = mapHeight(layer, bodyUv(b, p, 0.0), relief) - here - stride * stride * 0.5;
    lit = min(lit, smoothstep(-0.15, 0.15, (stride * rise - above) / max(stride * rise, 1e-6)));
    stride *= 2.0;
  }
  return lit;
}
/**
 * The map's shadow, whole while the sun stands low and fading out as it climbs to where the shadows shorten to nothing
 * (\`rise\` 0.5 to 0.7), so no line marks where the march stops.
 */
fn mapShadowFaded(layer: i32, b: SkyBody, n: vec3f, uv: vec2f, toward: vec3f, rise: f32, relief: f32) -> f32 {
  let reach = 1.0 - smoothstep(0.5, 0.7, rise);
  if (rise <= 0.0 || reach <= 0.0) { return 1.0; }
  return mix(1.0, mapShadow(layer, b, n, uv, toward, rise, relief), reach);
}
/**
 * Mars's measured geography: TES regions in the rust palette, MOLA normals and relief under the real sun.
 * Packed normals preserve small real landforms without deriving them from an 8-bit height or running crater noise.
 */
fn marsGround(b: SkyBody, o: vec3f, d: vec3f, dx: vec3f, dy: vec3f, sunlight: vec3f) -> vec3f {
  let l = b.toSun.xyz;
  let n = spherePoint(o, d, 1.0);
  let uv = bodyUv(b, n, 0.0);
  let gx = wrapDelta(bodyUv(b, spherePoint(o, dx, 1.0), 0.0) - uv);
  let gy = wrapDelta(bodyUv(b, spherePoint(o, dy, 1.0), 0.0) - uv);
  let surface = textureSampleGrad(rockSurfaces, bodySampler, uv, 0, gx, gy);
  let tone = clamp(surface.b / 0.8, 0.0, 1.0) * 5.0;
  let stop = u32(min(floor(tone), 4.0));
  let ice = smoothstep(0.8, 1.0, surface.b);
  // Frost follows the mapped cap; its broad dusty variations stay subordinate to the measured terrain.
  let frost = fractalNoise(n * 32.0, 3u, 71u);
  let capPaint = MARS_ICE * mix(0.76, 0.96, smoothstep(0.25, 0.75, frost));
  let paint = mix(mix(MARS_TONES[stop], MARS_TONES[stop + 1u], tone - f32(stop)), capPaint, ice);
  let tangent = surface.rg * 2.0 - 1.0;
  let normalUp = sqrt(max(1.0 - dot(tangent, tangent), 1e-4));
  let east = normalize(cross(b.north.xyz, n) + vec3f(1e-6, 0.0, 0.0));
  let north = cross(n, east);
  let slope = -(east * tangent.x + north * tangent.y) / normalUp;
  let lambert = dot(n, l);
  let normal = normalize(n - slope * mix(0.75, 1.1, 1.0 - smoothstep(0.04, 0.3, lambert)));
  let height = (surface.a - 0.5) * ${f(BODY_RELIEF.MARS)};
  var shadow = 1.0;
  if (lambert > 0.0 && (lambert < 0.16 || height < -0.00375 || height > 0.0035)) {
    let toward = normalize(l - n * lambert + n * 1e-5);
    let rise = lambert / max(sqrt(max(1.0 - lambert * lambert, 0.0)), 1e-3);
    shadow = mapShadow(0, b, n, uv, toward, rise, ${f(BODY_RELIEF.MARS)});
  }
  let facing = clamp(dot(n, -d), 0.0, 1.0);
  let incidence = max(dot(normal, l), 0.0);
  // Rough dust is less Lambertian than a polished sphere: keep the measured regions readable toward the limb.
  let diffuse = mix(incidence, incidence / max(incidence + facing, 0.08), 0.28);
  let day = diffuse * smoothstep(-0.012, 0.025, lambert);
  let sun = bodySun() * mix(sunlight, vec3f(luminance(sunlight)), ice * 0.85);
  let shade = mix(vec3f(0.12, 0.14, 0.16), vec3f(1.0), shadow);
  var color = paint * day * sun * shade * 0.58;
  // Dust softens grazing sunlight without painting an orange line across the geography.
  let dusk = exp(-pow((lambert - 0.035) / 0.065, 2.0)) * smoothstep(-0.02, 0.02, lambert);
  color += MARS_DUSK * sun * dusk * 0.012;
  let dark = 1.0 - smoothstep(-0.08, 0.04, lambert);
  return color + (paint * 0.006 + MARS_NIGHT * 0.09) * dark;
}

/**
 * An airless ground's light at n, seen along -v: mostly Lambert on the relief's normal \`shading\` with a share of
 * Lommel–Seeliger (a full disc's flat, limb-bright face); \`reached\` of the sun arrives past the relief's shadows.
 * Ground the sun misses, in a cast shadow or on a slope turned from it, keeps \`fill\` of the open ground's light
 * around it, so a steep wall's far side reads as shade with its ground still in it, never black.
 */
fn airlessLight(n: vec3f, shading: vec3f, l: vec3f, v: vec3f, reached: f32, fill: vec3f) -> vec3f {
  let sinSun = dot(n, l);
  let cosI = max(dot(shading, l), 0.0);
  let cosE = max(dot(shading, v), 0.0);
  let lommel = 2.0 * cosI / max(cosI + cosE, 1e-3);
  // The open ground's light, on the sphere's own normal: what a shadow's fill is a share of.
  let openI = max(sinSun, 0.0);
  let open = mix(openI, openI / max(openI + max(dot(n, v), 0.0), 1e-3), 0.35);
  let direct = mix(cosI, lommel * 0.5, 0.2) * reached;
  // The terminator's ground sits in its own shadow: the sphere's own lambert gates the relief's.
  return (direct + open * fill * (1.0 - clamp(direct / max(open, 1e-3), 0.0, 1.0))) * smoothstep(-0.02, 0.02, sinSun);
}

/**
 * The map's tone cut into LUNA_TONES' flat steps, as the drawn Earth's fields are: each cut no crisper than the pixel
 * resolves (\`spread\`: the tone's change across it), so from afar the steps melt into an even ramp and never stair.
 */
fn lunaPaint(tone: f32, spread: f32) -> vec3f {
  let scaled = clamp(tone, 0.0, 1.0) * LUNA_STEPS;
  let lower = min(floor(scaled), LUNA_STEPS - 1.0);
  let h = clamp(spread * LUNA_STEPS, 0.04, 0.5);
  let stop = u32(lower);
  return mix(LUNA_TONES[stop], LUNA_TONES[stop + 1u], smoothstep(0.5 - h, 0.5 + h, scaled - lower));
}

/**
 * Luna's measured ground (build/textures/luna.ts): the orbiter's reflectance painted in flat tones whose cuts gain
 * fractal edges as the eye nears (earthFractal), and its relief as packed normals casting the map's shadows toward
 * the terminator. Craters too small for the map resolve under it down to the pixel, every rim casting its own shadow,
 * each shadow keeping LUNA_SHADOW_FILL of the light around it.
 */
fn lunaGround(b: SkyBody, o: vec3f, d: vec3f, dx: vec3f, dy: vec3f, sunlight: vec3f) -> vec3f {
  let l = b.toSun.xyz;
  let n = spherePoint(o, d, 1.0);
  let uv = bodyUv(b, n, 0.0);
  let ndx = spherePoint(o, dx, 1.0);
  let ndy = spherePoint(o, dy, 1.0);
  let gx = wrapDelta(bodyUv(b, ndx, 0.0) - uv);
  let gy = wrapDelta(bodyUv(b, ndy, 0.0) - uv);
  let footprint = max(length(ndx - n), length(ndy - n));
  // The sun's way across the surface and the tangent of its elevation over the sphere's own ground.
  let sinSun = dot(n, l);
  let toward = normalize(l - n * sinSun + n * 1e-5);
  let rise = sinSun / max(sqrt(max(1.0 - sinSun * sinSun, 0.0)), 1e-3);
  let east = earthEast(b, n);
  let north = cross(n, east);
  // The tone is read at the point fractal detail moved, from two of the map's texels down to the pixel.
  let size = vec2f(textureDimensions(rockSurfaces));
  let base = 2.0 * PI / size.y;
  let moved = earthFractal(n, base, footprint, east, 1.0, 613u);
  let tone = textureSampleGrad(rockSurfaces, bodySampler, bodyUv(b, moved, 0.0), 3, gx, gy).b;
  // How much the tone changes across the pixel: its neighbours carried with the moved point, and beside a cut the
  // fractal sharpens, their own moved points.
  let carriedX = textureSampleGrad(rockSurfaces, bodySampler, bodyUv(b, normalize(moved + ndx - n), 0.0), 3, gx, gy).b;
  let carriedY = textureSampleGrad(rockSurfaces, bodySampler, bodyUv(b, normalize(moved + ndy - n), 0.0), 3, gx, gy).b;
  var spread = length(vec2f(carriedX, carriedY) - tone);
  if (footprint < base && abs(fract(tone * LUNA_STEPS) - 0.5) < (3.0 * spread + 0.004) * LUNA_STEPS) {
    let x = textureSampleGrad(rockSurfaces, bodySampler, bodyUv(b, earthFractal(ndx, base, footprint, east, 1.0, 613u), 0.0), 3, gx, gy).b;
    let y = textureSampleGrad(rockSurfaces, bodySampler, bodyUv(b, earthFractal(ndy, base, footprint, east, 1.0, 613u), 0.0), 3, gx, gy).b;
    spread = length(vec2f(x, y) - tone);
  }
  var albedo = lunaPaint(tone, spread);
  // Seas and fresh ground are read from the map about a third of a degree broad, so its rays and specks never switch
  // the craters' relief on and off texel by texel.
  let broad = textureSampleLevel(rockSurfaces, bodySampler, uv, 3, log2(size.x) - 8.5).b;
  let mare = 1.0 - smoothstep(LUNA_SHORE - 0.05, LUNA_SHORE + 0.05, broad);
  let fresh = smoothstep(LUNA_RAY - 0.08, LUNA_RAY + 0.08, broad);
  let surface = textureSampleGrad(rockSurfaces, bodySampler, uv, 3, gx, gy);
  let tangent = surface.rg * 2.0 - 1.0;
  let normalUp = sqrt(max(1.0 - dot(tangent, tangent), 1e-4));
  let slope = -(east * tangent.x + north * tangent.y) / normalUp;
  // The map holds craters down to a few of its texels across; these octaves start below that, as relief alone.
  let field = craterField(n, footprint, 243.0, 6u, 0.6 * mix(1.0, LUNA_MARE_CRATERS, mare) * mix(1.0, LUNA_RAY_CRATERS, fresh), 17u, toward, rise);
  let shade = mapShadowFaded(3, b, n, uv, toward, rise, ${f(BODY_RELIEF.LUNA)});
  // A crater shows by its shading and shadows, strong by the terminator and washed out under a high sun as the real
  // Moon's are; its bowl barely darkens the paint, and only its fresh rim brightens it, so the map's seas and rays lead.
  albedo *= 1.0 + clamp(field.height * 6.0, -0.06, 0.1);
  let lit = airlessLight(n, normalize(n - slope - field.slope), l, -d, field.lit * shade, LUNA_SHADOW_FILL * LUNA_SHADOW_TINT);
  let sun = bodySun();
  return albedo * lit * sunlight * mix(vec3f(luminance(sun)), sun, LUNA_SUN_HUE);
}

/**
 * Ceres's measured ground (build/textures/ceres.ts): Dawn's reflectance in the charcoal greys with its salt pale, and
 * its relief as packed normals casting the map's shadows; airless as Luna, under the plain sun, its shadows keeping the
 * crater walls' bounce without Earth's light. Craters too small for the map resolve under it down to the pixel.
 */
fn ceresGround(b: SkyBody, o: vec3f, d: vec3f, dx: vec3f, dy: vec3f, sunlight: vec3f) -> vec3f {
  let l = b.toSun.xyz;
  let n = spherePoint(o, d, 1.0);
  let uv = bodyUv(b, n, 0.0);
  let ndx = spherePoint(o, dx, 1.0);
  let ndy = spherePoint(o, dy, 1.0);
  let gx = wrapDelta(bodyUv(b, ndx, 0.0) - uv);
  let gy = wrapDelta(bodyUv(b, ndy, 0.0) - uv);
  let footprint = max(length(ndx - n), length(ndy - n));
  let sinSun = dot(n, l);
  let toward = normalize(l - n * sinSun + n * 1e-5);
  let rise = sinSun / max(sqrt(max(1.0 - sinSun * sinSun, 0.0)), 1e-3);
  let surface = textureSampleGrad(rockSurfaces, bodySampler, uv, 2, gx, gy);
  let tone = clamp(surface.b / 0.8, 0.0, 1.0) * 2.0;
  let stop = u32(min(floor(tone), 1.0));
  let albedo = mix(mix(CERES_TONES[stop], CERES_TONES[stop + 1u], tone - f32(stop)), CERES_SALT, smoothstep(0.8, 1.0, surface.b));
  let tangent = surface.rg * 2.0 - 1.0;
  let normalUp = sqrt(max(1.0 - dot(tangent, tangent), 1e-4));
  let east = normalize(cross(b.north.xyz, n) + vec3f(1e-6, 0.0, 0.0));
  let north = cross(n, east);
  let slope = -(east * tangent.x + north * tangent.y) / normalUp;
  // The map holds craters down to a few of its texels across; these octaves start below that, as relief alone.
  let field = craterField(n, footprint, 243.0, 4u, 0.6, 29u, toward, rise);
  let shade = mapShadowFaded(2, b, n, uv, toward, rise, ${f(BODY_RELIEF.CERES)});
  // The measured slopes read a little steeper than true, so the craters still show under a high sun.
  let lit = airlessLight(n, normalize(n - slope * 1.4 - field.slope), l, -d, field.lit * shade, vec3f(LUNA_SHADOW_FILL));
  return albedo * lit * sunlight * bodySun();
}

/** How far the eye has adapted to a sun of angular \`radius\` (radians): 0 from a world, 1 close to (SUN_LOOK.near). */
fn sunAdapted(radius: f32) -> f32 { return smoothstep(SUN_NEAR.x, SUN_NEAR.y, log(radius)); }

/** The face's tone at \`heat\`: 0 its coolest, 1 white-hot, brighter still past it. */
fn sunTone(heat: f32) -> vec3f {
  let at = clamp(heat, 0.0, 1.0) * ${f(SUN_LOOK.tones.length - 1)};
  let stop = u32(min(floor(at), ${f(SUN_LOOK.tones.length - 2)}));
  return mix(SUN_TONES[stop], SUN_TONES[stop + 1u], at - f32(stop)) * (1.0 + 2.0 * max(heat - 1.0, 0.0));
}

/**
 * Churn about \`q\`: octaves of noise, each twice as fine and a little weaker, each drawn only once it spans a few
 * pixels (\`span\`: a pixel's width in q), so the face gains detail as the eye nears and never crawls. Its blotches
 * (x) and the net of bright strands running between them (y), each about nought.
 */
fn sunChurn(q: vec3f, span: f32, seed: u32) -> vec2f {
  var sum = vec2f(0.0);
  var weight = 0.5;
  var scale = 1.0;
  var at = q;
  for (var o = 0u; o < 9u; o++) {
    let seen = smoothstep(1.5, 4.0, 1.0 / (scale * span)) * weight;
    if (seen <= 0.0) { break; }
    // A strand runs wherever an octave crosses its middle.
    let strand = 1.0 - abs(2.0 * valueNoise(at + vec3f(31.0, 7.0, 13.0), seed + o * 1013u) - 1.0);
    sum += vec2f(valueNoise(at, seed + 17u + o * 1013u) - 0.5, strand * strand - 0.333) * seen;
    weight *= 0.7;
    scale *= 2.03;
    // Each octave turned from the last, so the noise's lattice never lines up into streaks.
    at = vec3f(dot(at, vec3f(0.0, 0.8, 0.6)), dot(at, vec3f(-0.8, 0.36, -0.48)), dot(at, vec3f(-0.6, -0.48, 0.64))) * 2.03;
  }
  return sum;
}

/** A drift about \`at\` that turns over once to each unit of \`turn\`: each axis's own noise, sliding its own way. */
fn sunDrift(at: vec3f, turn: f32, seed: u32) -> vec3f {
  return vec3f(valueNoise(at + vec3f(0.0, turn, 0.0), seed), valueNoise(at + vec3f(17.3 - turn * 0.85, 31.7, 7.1), seed + 12u),
    valueNoise(at + vec3f(5.9, 2.3, 41.1 + turn * 0.9), seed + 16u)) - 0.5;
}

/**
 * The sun's face at \`p\` (unit, the system's axes, which are its own), seen at cosine \`mu\` from straight down into
 * it, a pixel spanning \`footprint\` radii of it, at \`time\` seconds: churned light, deep orange where it sinks and
 * yellow where it rises, netted with brighter strands, white-hot in the restless regions of a belt either side of
 * its equator, and bright along its limb. A slow roll carries the whole grain, so it boils without sliding anywhere.
 */
fn sunFace(p: vec3f, mu: f32, footprint: f32, time: f32) -> vec3f {
  // Toward the limb the face turns away and a pixel spans more of it.
  let span = footprint / max(mu, 0.2) * SUN_GRAIN;
  let turn = time * SUN_ROLL;
  let roll = sunDrift(p * 2.3, turn, 211u);
  // Within the roll a finer, quicker one: the grain boils where it stands as the whole drifts.
  let churn = sunChurn(p * SUN_GRAIN + roll * SUN_SWIRL + sunDrift(p * 7.1, turn * 4.0, 307u) * (0.3 * SUN_SWIRL), span, 911u);
  let belt = abs(dot(p, SUN_POLE));
  let restless = smoothstep(0.42, 0.7, valueNoise(p * 2.6 + roll * 0.8, 2749u)) * smoothstep(0.08, 0.2, belt) * (1.0 - smoothstep(0.38, 0.6, belt));
  let rim = 1.0 - mu;
  return sunTone(${f(SUN_LOOK.heat[0])} + churn.x * ${f(SUN_LOOK.heat[1])} + churn.y * ${f(SUN_LOOK.heat[2])}
    + restless * (0.1 + ${f(SUN_LOOK.heat[3])} * max(churn.y + churn.x + 0.12, 0.0)) + 0.45 * rim * rim * rim * rim * rim);
}

/**
 * The sun along unit \`d\`: \`toSun\` toward it, \`radius\` its angular radius (radians), \`pixel\` a pixel's angle,
 * \`X\` and \`Y\` the system's axes in the view's, \`time\` the frame's seconds. Its light per unit of the bodies' sun
 * (rgb) and how much it covers of what lies behind it (a). Far off (SUN_LOOK) a small hot disc, limb-darkened, in a
 * tight warm halo; as the disc grows the eye adapts, and it is its churning face with what stands off its limb: a
 * ragged, licking fringe of flame in an ember glow, by height in radii and by bearing round the disc in the system's
 * axes, so it holds still as a ship rolls.
 */
fn sunSeen(d: vec3f, toSun: vec3f, radius: f32, pixel: f32, X: vec3f, Y: vec3f, time: f32) -> vec4f {
  let along = clamp(dot(d, toSun), -1.0, 1.0);
  let angle = atan2(length(cross(d, toSun)), along);
  let off = angle / radius;
  let x = min(off, 1.0);
  let disc = 1.0 - smoothstep(radius - pixel, radius + pixel, angle);
  let near = sunAdapted(radius);
  var face = SUN_CORE * (1.0 - 0.6 * (1.0 - sqrt(1.0 - x * x)));
  var around = SUN_HALO * ((${SUN_LOOK.corona.map(([reach, light]) => `exp(-off / ${f(reach)}) * ${f(light)}`).join(" + ")}) * pow(SUN_DISC, -near));
  if (near > 0.0) {
    let Z = cross(X, Y);
    // Where d meets the sun, as a sphere a unit away: \`far\` along d, where a pixel spans that much of it.
    let size = sin(radius);
    if (disc > 0.0) {
      let far = along - sqrt(max(along * along - (1.0 - size * size), 0.0));
      let n = normalize(d * far - toSun);
      face = mix(face, sunFace(vec3f(dot(n, X), dot(n, Y), dot(n, Z)), max(dot(n, -d), 0.0), pixel * far / size, time), near);
    }
    if (disc < 1.0) {
      let side = normalize(d - toSun * along);
      let bearing = vec3f(dot(side, X), dot(side, Y), dot(side, Z));
      let height = max(off - 1.0, 0.0);
      // The noise slides along the line to the sun, across the ring the bearings lie in, so each tongue licks where it stands.
      let lick = fractalNoise(bearing * 14.0 + vec3f(dot(toSun, X), dot(toSun, Y), dot(toSun, Z)) * (time * 0.12), 4u, 7411u);
      // A tongue ends: it falls off as a bell, where the glow about it trails away.
      let tongue = height / (${f(SUN_LOOK.fringe[0])} * (0.5 + 2.5 * lick * lick));
      let fringe = exp(-tongue * tongue) * ${f(SUN_LOOK.fringe[1])};
      let glow = exp(-height / ${f(SUN_LOOK.glow[0])}) * ${f(SUN_LOOK.glow[1])} + exp(-height / ${f(SUN_LOOK.reach[0])}) * ${f(SUN_LOOK.reach[1])};
      around += (SUN_FLAME * fringe + SUN_EMBER * glow) * (near * (1.0 - disc));
    }
  }
  return vec4f(face * (disc * pow(SUN_DISC, 1.0 - near)) + around, disc);
}
`, [colorModule, skyBodiesModule, skyNoiseModule, skyEarthModule]);

/** The whole sky for a view direction, at the footprint the neighbour directions \`dx\`, \`dy\` describe. */
export const skyViewModule = wgsl("sky view", /* wgsl */ `
@group(1) @binding(0) var<uniform> light: Light;
@group(1) @binding(1) var<uniform> sky: Sky;
@group(1) @binding(2) var<uniform> airs: Airs;
@group(1) @binding(8) var transmittanceLut: texture_2d_array<f32>;
@group(1) @binding(9) var multiscatterLut: texture_2d_array<f32>;
@group(1) @binding(${BAKED_BINDING}) var skyBaked: texture_cube<f32>;
@group(1) @binding(${BAKED_BINDING + 1}) var skyBakedSampler: sampler;
@group(1) @binding(${STARS_BINDING}) var<storage, read> skyStars: array<CatalogueStar>;
@group(1) @binding(${CELLS_BINDING}) var<storage, read> skyCells: array<u32>;
@group(1) @binding(${FAINT_BINDING}) var<storage, read> skyFaint: array<vec2u>;
@group(1) @binding(${FAINT_CELLS_BINDING}) var<storage, read> skyFaintCells: array<u32>;

/**
 * The painted sky along g, read from its bake (sky.ts: the measured fields graded once into a cube in galactic axes,
 * sky-backdrop.ts \`skyBakeModule\`): its light in rgb, the faint stars' density in a, filtered by the texture unit.
 */
fn paintedSky(g: vec3f, gx: vec3f, gy: vec3f) -> vec4f {
  return finer(textureSampleLevel(skyBaked, skyBakedSampler, g, 0.0), g, gx, gy, 2.0 / f32(textureDimensions(skyBaked).x));
}

const SUN_ADAPTED = ${f(SUN_ADAPTED)};
// Each atmosphere's painted rim and its lift against space (sky-atmosphere.ts AIRS, look.ts SKY), at the body's air layer.
const AIR_RIMS = array<vec3f, ${AIRS.length}>(${AIRS.map(air => rgb(air.rim)).join(", ")});
const AIR_LIMBS = array<f32, ${AIRS.length}>(${AIRS.map(air => f(air.limb)).join(", ")});

/**
 * The backdrop (space, the Milky Way, the stars) is painted at its display value: divided by the eye's exposure and
 * present.ts's tone gain, so it reads the same near-black space through a lit room's window as at the helm.
 */
const BACKDROP = ${f(1 / 1.4)};
/**
 * The air's light per unit of the sun's (the radiance convention of the lit frame, π over the physical): under the
 * march's own level over the disc, so the ground keeps its paint and contrast; against space each air's AIR_LIMBS.
 */
const AIR_DISC = ${f(EARTH_LIGHT.airDisc)};
const KIND_EARTH = ${BODY_CODE.EARTH}.0;
const KIND_LUNA = ${BODY_CODE.LUNA}.0;
const KIND_VENUS = ${BODY_CODE.VENUS}.0;
const KIND_CERES = ${BODY_CODE.CERES}.0;
/**
 * The air's march: steps across the drawn sky, and across the map the probes and glass read. Over a body's disc the
 * drawn sky's march takes its share of AIR_STEPS by the ray's path through the air against the longest a ray reaching
 * the ground runs (grazing it), at least AIR_STEPS_DISC: a steep path down through the air is short and smooth.
 */
const AIR_STEPS = 32u;
const AIR_STEPS_DISC = 8u;
const AIR_STEPS_MAP = 12u;

struct Seen { color: vec3f, transmittance: vec3f }

/**
 * The sun's light on the bodies and in their air: the key's intensity times the bodies' own share (look.ts bodyKey,
 * the light's w), mostly white (space has no warm key).
 */
fn bodySun() -> vec3f {
  let sun = light.sunColor.rgb * light.sunColor.w;
  return mix(vec3f(luminance(sun)), sun, ${f(EARTH_LIGHT.sunChroma)});
}
/** The sunlight through Earth's air (sky earth's earthAirSun): air \`layer\`'s transmittance table. */
fn earthAirSun(layer: i32, r: f32, mu: f32) -> vec3f { return sunThroughAir(airs.air[layer], layer, r, mu, sky.sun.w); }

/**
 * The air along d from the eye between \`start\` and \`end\` (body radii from o, about the body's centre): the light it
 * scatters toward the eye and how much of what lies behind it shows. Steps crowd toward the ray's closest approach to
 * the ground, where the air is densest. \`jitter\` offsets the steps (the temporal pass averages them).
 */
fn airAlong(b: SkyBody, o: vec3f, d: vec3f, start: f32, end: f32, steps: u32, jitter: f32) -> Seen {
  let layer = i32(b.toSun.w);
  let air = airs.air[layer];
  let l = b.toSun.xyz;
  let mu = dot(d, l);
  let phaseR = rayleighPhase(mu);
  let phaseM = miePhase(mu, air.mieAbsorb.w);
  let sunSize = sky.sun.w;
  let closest = clamp(-dot(o, d), start, end);
  let before = closest - start;
  let after = end - closest;
  let firstSteps = u32(round(f32(steps) * before / max(before + after, 1e-6)));
  var throughput = vec3f(1.0);
  var gathered = vec3f(0.0);
  for (var i = 0u; i < steps; i++) {
    // Quadratic spacing in each half, dense at the closest approach: t(u) and its derivative per step.
    var t: f32;
    var dt: f32;
    if (i < firstSteps) {
      let u = (f32(i) + jitter) / f32(firstSteps);
      t = closest - before * (1.0 - u) * (1.0 - u);
      dt = before * 2.0 * (1.0 - u) / f32(firstSteps);
    } else {
      let count = steps - firstSteps;
      let u = (f32(i - firstSteps) + jitter) / f32(count);
      t = closest + after * u * u;
      dt = after * 2.0 * u / f32(count);
    }
    let p = o + d * t;
    let r = length(p);
    let up = p / r;
    let k = airDensities(air, r - 1.0);
    let scatterR = air.rayleigh.rgb * k.x;
    let scatterM = air.mie.rgb * k.y;
    let extinction = max(airExtinction(air, k), vec3f(1e-7));
    let muSun = dot(up, l);
    // The higher orders fade out past the terminator: the night side's air is dark, not a navy glow.
    let s = (scatterR * phaseR + scatterM * phaseM) * sunThroughAir(air, layer, r, muSun, sunSize)
      + (scatterR + scatterM) * multiscatter(air, layer, r, muSun) * smoothstep(-0.15, 0.05, muSun);
    let through = exp(-extinction * dt);
    gathered += throughput * (s - s * through) / extinction;
    throughput *= through;
  }
  return Seen(gathered, throughput);
}

/**
 * What the eye sees along d. \`dx\` and \`dy\` are the neighbouring pixels' (or texels') directions: they size the maps'
 * filter, the craters' finest octave and the sun's and stars' edges; \`display\` is a display pixel's angle (radians),
 * which the stars hold their light against. \`full\`: the drawn sky (stars, the finer march); otherwise the map the
 * probes and glass read. \`jitter\` offsets the air's steps (0.5 for none).
 */
fn skyView(d: vec3f, dx: vec3f, dy: vec3f, display: f32, full: bool, jitter: f32) -> vec3f {
  let sun = bodySun();
  let pixel = max(length(dx - d), length(dy - d));
  // The backdrop in the system's axes, so it holds still as a ship or a room turns.
  let X = sky.axisX.xyz;
  let Y = sky.axisY.xyz;
  let Z = cross(X, Y);
  let s = vec3f(dot(d, X), dot(d, Y), dot(d, Z));
  let count = u32(sky.counts.x);
  // Behind a body's ground the backdrop never shows: skip its noise and stars.
  var covered = false;
  for (var i = 0u; i < count; i++) {
    let b = sky.bodies[i];
    covered = covered || raySphere(-b.center.xyz / b.center.w, d, 1.0).x > 0.0;
  }
  var c = vec3f(0.0);
  if (!covered) {
    let sx = dx - d;
    let sy = dy - d;
    let ax = vec3f(dot(sx, X), dot(sx, Y), dot(sx, Z));
    let ay = vec3f(dot(sy, X), dot(sy, Y), dot(sy, Z));
    // The environmental field the backdrop's masses sit in (look.ts SKY_FIELD): the sun's dust glow, which an eye
    // adapted to the sun's own face no longer sees, and Earth's air. The fixed ecliptic pole in the view's axes: the
    // zodiacal light lies along its plane.
    var field = sunField(d, sky.sun.xyz, X * ${f(ECLIPTIC_POLE[0])} + Y * ${f(ECLIPTIC_POLE[1])} + Z * ${f(ECLIPTIC_POLE[2])})
      * (1.0 - sunAdapted(max(sky.sun.w, 1e-5)));
    for (var i = 0u; i < count; i++) {
      let b = sky.bodies[i];
      if (b.north.w == KIND_EARTH) { field += airField(d, normalize(b.center.xyz), asin(min(b.center.w / length(b.center.xyz), 1.0)), b.toSun.xyz); }
    }
    c = (backdropAt(s, ax, ay, select(0.0, sky.counts.y, full), display) * select(1.0, sky.counts.w, full) + field) * BACKDROP / max(light.params.x, 1e-3);
  }
  let steps = select(AIR_STEPS_MAP, AIR_STEPS, full);
  let beyond = u32(sky.counts.z);
  // Farthest first: each body covers what lies behind it, and its air veils both. The sun stands in its place among
  // them: over the bodies beyond it, behind the nearer.
  for (var i = 0u; i <= count; i++) {
    if (i == beyond) {
      let radius = max(sky.sun.w, 1e-5);
      let seen = sunSeen(d, sky.sun.xyz, radius, pixel, X, Y, light.params.y);
      c = c * (1.0 - seen.a) + seen.rgb * mix(luminance(sun), SUN_ADAPTED / max(light.params.x, 1e-3), sunAdapted(radius));
    }
    if (i == count) { break; }
    let b = sky.bodies[i];
    let radius = b.center.w;
    let o = -b.center.xyz / radius;
    let layer = i32(b.toSun.w);
    let top = select(1.0, 1.0 + airs.air[max(layer, 0)].shape.x, layer >= 0);
    let shell = raySphere(o, d, top);
    if (shell.y <= 0.0) { continue; }
    let ground = raySphere(o, d, 1.0);
    let hits = ground.x > 0.0;
    var sunlight = vec3f(1.0);
    if (layer >= 0) {
      let n = spherePoint(o, d, 1.0);
      sunlight = sunThroughAir(airs.air[layer], layer, 1.0, dot(n, b.toSun.xyz), sky.sun.w);
    }
    if (hits) {
      if (b.north.w == KIND_EARTH) { c = earthGround(b, o, d, dx, dy, sunlight); }
      else if (b.north.w == KIND_LUNA) { c = lunaGround(b, o, d, dx, dy, sunlight); }
      else if (b.north.w == KIND_CERES) { c = ceresGround(b, o, d, dx, dy, sunlight); }
      else if (b.north.w == KIND_VENUS) { c = venusGround(b, o, d, dx, dy, sunlight); }
      else { c = marsGround(b, o, d, dx, dy, sunlight); }
    }
    if (layer >= 0) {
      let start = max(shell.x, 0.0);
      let end = select(shell.y, ground.x, hits);
      var marched = steps;
      if (full && hits) { marched = clamp(u32(ceil(f32(steps) * (end - start) / sqrt(top * top - 1.0))), AIR_STEPS_DISC, steps); }
      var air = airAlong(b, o, d, start, end, marched, jitter);
      if (hits && b.north.w == KIND_EARTH) {
        // Over the night side the thickened air's sunlit top would wash the disc navy: past the dusk it fades out.
        air.color *= mix(0.12, 1.0, smoothstep(-0.25, 0.05, dot(spherePoint(o, d, 1.0), b.toSun.xyz)));
        // Graded toward the game's palette: the haze over the disc keeps its value, loses some of its blue.
        air.color = mix(air.color, vec3f(luminance(air.color)), ${f(0.45 * EARTH_LIGHT.grade)});
      }
      if (hits && b.north.w != KIND_EARTH) {
        air.color *= mix(0.08, 1.0, smoothstep(-0.17, 0.05, dot(spherePoint(o, d, 1.0), b.toSun.xyz)));
      }
      // Over the disc the air is held under its own level, so the ground keeps its paint; against space it is lifted
      // and eased toward the painted rim (Earth's blue, Mars's muted dust, Venus's butter haze).
      let rim = AIR_RIMS[layer];
      let limb = mix(air.color, rim * luminance(air.color) / luminance(rim), select(select(0.6, 0.4, b.north.w == KIND_EARTH), 0.0, hits));
      let discLevel = select(0.14 * PI, AIR_DISC, b.north.w == KIND_EARTH);
      let limbLevel = AIR_LIMBS[layer];
      c = c * air.transmittance + limb * sun * select(limbLevel, discLevel, hits);
    }
  }
  return c;
}
`, [lightModule, colorModule, atmosphereModule, skyBodiesModule, skyNoiseModule, skyDetailModule, backdropModule, skyFieldModule, skyEarthModule, skyGroundModule]);

/** Background and body pixels: the full sky at the internal resolution, into the G-buffer's colour. */
export const skyPassModule = wgsl("sky pass", /* wgsl */ `
@group(2) @binding(0) var depthTex: texture_depth_2d;
@group(2) @binding(1) var visTex: texture_2d<u32>;
@group(2) @binding(2) var gColor: texture_storage_2d_array<rgba32uint, write>;

fn pixelRay(pixel: vec2f) -> vec3f {
  if (view.eye.w == 0.0) { return view.forward.xyz; }
  let ndc = vec2f(pixel.x * view.size.z * 2.0 - 1.0, 1.0 - pixel.y * view.size.w * 2.0);
  let p = view.invViewProj * vec4f(ndc, 1.0, 1.0);
  return normalize(p.xyz / p.w - view.eye.xyz);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(view.size.xy))) { return; }
  if (!shadingVisible(id.xy)) { return; }
  let pixel = vec2i(id.xy);
  if (textureLoad(depthTex, pixel, 0) != 0.0 && textureLoad(visTex, pixel, 0).r != ${BODY_PIXEL}u) { return; }
  let center = vec2f(id.xy) + 0.5;
  let d = pixelRay(center);
  let jitter = noise(center, view.projection.w);
  let next = pixelRay(center + vec2f(1.0, 0.0));
  let below = pixelRay(center + vec2f(0.0, 1.0));
  // The internal pixel's angle scaled to a display pixel's (the temporal pass upscales between them).
  let display = max(length(next - d), length(below - d)) * view.size.x / view.jitter.z;
  let color = skyView(d, next, below, display, true, jitter);
  textureStore(gColor, pixel, 0, vec4u(pack2x16float(color.rg), pack2x16float(vec2f(color.b, 0.0)), 0u, pack2x16float(vec2f(0.0, 1.0))));
}
`, [viewModule, noiseModule, skyViewModule]);

/** The bodies' depth and BODY_PIXEL into the camera's visibility pass, before its clusters: a full-screen triangle. */
export const skyDepthModule = wgsl("sky depth", /* wgsl */ `
@group(1) @binding(0) var<uniform> sky: Sky;

struct DepthOut { @builtin(position) position: vec4f }

@vertex
fn vs(@builtin(vertex_index) vertex: u32) -> DepthOut {
  let uv = vec2f(f32((vertex << 1u) & 2u), f32(vertex & 2u));
  return DepthOut(vec4f(uv * 2.0 - 1.0, 0.0, 1.0));
}

struct Written { @location(0) id: u32, @builtin(frag_depth) depth: f32 }

@fragment
fn fs(in: DepthOut) -> Written {
  let ndc = vec2f(in.position.x * view.size.z * 2.0 - 1.0, 1.0 - in.position.y * view.size.w * 2.0);
  let far = view.invViewProj * vec4f(ndc, 1.0, 1.0);
  let d = normalize(far.xyz / far.w - view.eye.xyz);
  var nearest = 3.0e38;
  let count = u32(sky.counts.x);
  for (var i = 0u; i < count; i++) {
    let t = bodyHit(i, d);
    if (t > 0.0) { nearest = min(nearest, t); }
  }
  if (nearest >= 3.0e38) { discard; }
  // Reversed infinite depth: the near plane over the distance along the view axis.
  let forward = -vec3f(view.view[0].z, view.view[1].z, view.view[2].z);
  return Written(${BODY_PIXEL}u, view.projection.z / max(nearest * dot(d, forward), view.projection.z));
}
`, [viewModule, skyBodiesModule]);
