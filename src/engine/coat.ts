// The enamel's clear coat: a second, glossy GGX lobe over lacquered
// paint, so a hull's livery, a robot's shell or a helmet catches a crisp glint on its curves (the pulp cover's gloss)
// while a flat face stays calm. The paint keeps its own lobe under it, dimmed by the light the coat reflects. A recipe
// paints the coat per pixel (src/shared/recipes.ts `Finish.coat`, src/engine/paint.ts `PaintOut.coat`), and the
// material pass hands it to the lighting pass in the material target's R with the metalness (`finishWord`): no
// surface is both lacquered and bare metal.
import { wgsl } from "./shader";

/**
 * The coat's roughness (perceptual: GGX α = roughness²) and its reflectance at normal incidence (a clear lacquer's
 * 4%). `edge`: the coat fades out as the surface turns edge-on to the eye (its weight × smoothstep(0, edge, N·V)), its
 * glint, its reflection and its dimming of the paint alike, where a real lacquer turns into a mirror: the livery reads
 * by its value at the chase camera, so a hull's flanks keep their paint rather than mirror black
 * space, and a thin rounded edge seen edge-on keeps a calm line rather than a string of sparks. `sky`: the coat
 * reflects the sky no sharper than this roughness, so Earth and the Milky Way read in a hull's lacquer as a soft gloss,
 * not a sharp mirror image across the livery (the reflected sky map holds no stars; this floor softens Earth and the
 * backdrop's broad shapes).
 * `aa`: the most geometric specular antialiasing adds to the coat's α² where the normal turns across a pixel
 * (Tokuyoshi and Kaplanyan's κ), so a glint on a tight curve covers its pixel rather than sparkling. `skySun`: the sky
 * map's sun (its disc and halo, as the reflection's lobe spreads them) is left out of the coat's reflection of the sky
 * within these degrees of it (none inside the first, all past the second): the coat's glint is the sun's own lobe,
 * shadowed where the sky is not.
 */
export const COAT = { roughness: 0.08, f0: 0.04, edge: 0.3, sky: 0.2, aa: 0.18, skySun: [3, 10] } as const;

export const coatModule = wgsl("coat", /* wgsl */ `
const COAT_ROUGHNESS = ${COAT.roughness};
const COAT_F0 = ${COAT.f0};
const COAT_EDGE = ${COAT.edge};
const COAT_SKY = ${COAT.sky};
const COAT_AA = ${COAT.aa};
const COAT_SKY_SUN = vec2f(${Math.cos((COAT.skySun[1] * Math.PI) / 180)}, ${Math.cos((COAT.skySun[0] * Math.PI) / 180)});

/**
 * A pixel's coat: its weight (0 none … 1), its roughness there, and \`under\`, the share of the light that passes it to
 * the paint beneath (1 − weight × its Fresnel toward the eye).
 */
struct Coat { weight: f32, roughness: f32, under: f32 }

/**
 * The material target's R (rgba8unorm): metalness above its middle code (127) and the coat below it, each in 127
 * steps; where both are painted (a filtered texel between chrome and enamel) they meet at none.
 */
fn finishWord(metalness: f32, coat: f32) -> f32 { return (127.0 + 127.0 * clamp(metalness - coat, -1.0, 1.0)) / 255.0; }
struct Finish { metalness: f32, coat: f32 }
fn finishOf(word: f32) -> Finish {
  let f = (round(word * 255.0) - 127.0) / 127.0;
  return Finish(clamp(f, 0.0, 1.0), clamp(-f, 0.0, 1.0));
}
`);
