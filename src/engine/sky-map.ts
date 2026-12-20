// The prefiltered octahedral sky map: its mapping (`sky octahedral`), its lookup for every pass that looks out
// (`sky light`), its drawing (`sky map`), its mips (`sky mip`), and the map prefiltered for GGX that polished surfaces
// reflect (`sky prefilter`).
import { wgsl } from "./shader";
import { skyViewModule } from "./sky-view";

/** Octahedral mapping of the sky map. */
export const skyOctModule = wgsl("sky octahedral", /* wgsl */ `
fn skyOctEncode(n: vec3f) -> vec2f {
  var p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  if (n.z < 0.0) { p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)); }
  return p;
}

fn skyOctDecode(e: vec2f) -> vec3f {
  var n = vec3f(e, 1.0 - abs(e.x) - abs(e.y));
  let t = max(-n.z, 0.0);
  n.x += select(t, -t, n.x >= 0.0);
  n.y += select(t, -t, n.y >= 0.0);
  return normalize(n);
}
`);

/** The reflections' prefiltered levels (`sky prefilter`): level k holds roughness k / (levels − 1), from the map's size down. */
export const REFLECTION_LEVELS = 6;

/**
 * The sky as the other passes read it: the prefiltered map in the GI sample group (group 3, gi.ts). `lod` 0 is sharp
 * (glass); each level up halves the map, so a probe ray's cone of about 1/64 of the sphere reads level 3. And the sky
 * about a mirror direction for a surface of a roughness (`skyReflection`): the map prefiltered for GGX, read between
 * its levels.
 */
export const skyLightModule = wgsl("sky light", /* wgsl */ `
@group(3) @binding(5) var skyMap: texture_2d_array<f32>;
@group(3) @binding(6) var skySampler: sampler;

fn skyLight(d: vec3f, lod: f32) -> vec3f {
  return textureSampleLevel(skyMap, skySampler, skyOctEncode(normalize(d)) * 0.5 + 0.5, 0, lod).rgb;
}

fn skyReflection(d: vec3f, roughness: f32) -> vec3f {
  return textureSampleLevel(skyMap, skySampler, skyOctEncode(normalize(d)) * 0.5 + 0.5, 1, roughness * ${REFLECTION_LEVELS - 1}.0).rgb;
}
`, [skyOctModule]);

export const mapModule = wgsl("sky map", /* wgsl */ `
@group(0) @binding(0) var mapOut: texture_storage_2d<rgba16float, write>;

fn texelDirection(uv: vec2f) -> vec3f { return skyOctDecode(clamp(uv * 2.0 - 1.0, vec2f(-1.0), vec2f(1.0))); }

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(mapOut);
  if (any(id.xy >= size)) { return; }
  let texel = 1.0 / f32(size.x);
  let uv = (vec2f(id.xy) + 0.5) * texel;
  // No stars on the map, so no display pixel for them to hold their light against.
  let color = skyView(texelDirection(uv), texelDirection(uv + vec2f(texel, 0.0)), texelDirection(uv + vec2f(0.0, texel)), 0.0, false, 0.5);
  textureStore(mapOut, id.xy, vec4f(color, 1.0));
}
`, [skyOctModule, skyViewModule]);

/** Each map level the mean of the four texels above it. */
export const mipModule = wgsl("sky mip", /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var destination: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(destination))) { return; }
  let p = vec2i(id.xy) * 2;
  let sum = textureLoad(source, p, 0) + textureLoad(source, p + vec2i(1, 0), 0) + textureLoad(source, p + vec2i(0, 1), 0)
    + textureLoad(source, p + vec2i(1, 1), 0);
  textureStore(destination, id.xy, sum * 0.25);
}
`);

/**
 * The map prefiltered for GGX (split sum, Karis 2013), one level a dispatch: level 0 the map itself, level k each
 * texel's direction as N = V = R under roughness k / (levels − 1), `SAMPLES` importance-sampled half vectors weighed
 * by N·L, each read from the map's own mips at the level whose texel covers its sample's solid angle (filtered
 * importance sampling, Křivánek and Colbert 2008), so the sun's hot disc spreads into its lobe without speckle. The
 * same samples every redraw: the reflections change only as the sky does.
 */
export const prefilterModule = wgsl("sky prefilter", /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var sourceSampler: sampler;
@group(0) @binding(2) var destination: texture_storage_2d<rgba16float, write>;

const SAMPLES = 64u;
const PREFILTER_PI = 3.14159265;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(destination);
  if (any(id.xy >= size)) { return; }
  let full = textureDimensions(source).x;
  if (size.x == full) {
    textureStore(destination, id.xy, textureLoad(source, id.xy, 0));
    return;
  }
  let N = skyOctDecode(clamp((vec2f(id.xy) + 0.5) / f32(size.x) * 2.0 - 1.0, vec2f(-1.0), vec2f(1.0)));
  let roughness = log2(f32(full) / f32(size.x)) / ${REFLECTION_LEVELS - 1}.0;
  let a2 = roughness * roughness * roughness * roughness;
  // A level-0 texel's solid angle: the octahedron's texels are near equal.
  let texelAngle = 4.0 * PREFILTER_PI / f32(full * full);
  let up = select(vec3f(0.0, 0.0, 1.0), vec3f(1.0, 0.0, 0.0), abs(N.z) > 0.999);
  let T = normalize(cross(up, N));
  let B = cross(N, T);
  var sum = vec3f(0.0);
  var weight = 0.0;
  for (var i = 0u; i < SAMPLES; i++) {
    // Hammersley's point i: the GGX half vector about N.
    let xi = vec2f((f32(i) + 0.5) / f32(SAMPLES), f32(reverseBits(i)) * 2.3283064e-10);
    let phi = 2.0 * PREFILTER_PI * xi.x;
    let cosTheta = sqrt((1.0 - xi.y) / (1.0 + (a2 - 1.0) * xi.y));
    let sinTheta = sqrt(1.0 - cosTheta * cosTheta);
    let H = T * (sinTheta * cos(phi)) + B * (sinTheta * sin(phi)) + N * cosTheta;
    let L = 2.0 * cosTheta * H - N;
    let nl = dot(N, L);
    if (nl <= 0.0) { continue; }
    // The sample's pdf over L is D(h) / 4 (N = V); the map's level whose texel covers 1 / (SAMPLES × pdf), one finer.
    let d = cosTheta * cosTheta * (a2 - 1.0) + 1.0;
    let pdf = a2 / (PREFILTER_PI * d * d) * 0.25;
    let lod = max(0.5 * log2(1.0 / (f32(SAMPLES) * pdf * texelAngle)) + 1.0, 0.0);
    sum += textureSampleLevel(source, sourceSampler, skyOctEncode(L) * 0.5 + 0.5, lod).rgb * nl;
    weight += nl;
  }
  textureStore(destination, id.xy, vec4f(sum / max(weight, 1e-6), 1.0));
}
`, [skyOctModule]);
