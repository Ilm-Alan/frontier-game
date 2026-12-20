/** The tiers, weakest first; an outline word is group × 4 + tier. */
export const OUTLINE_TIERS = { movable: 1, pointed: 2, held: 3 } as const;
export type OutlineTier = (typeof OUTLINE_TIERS)[keyof typeof OUTLINE_TIERS];
/**
 * Each tier's rim, by tier (0: none): how far in from the outline it reaches (pixels of the frame drawn, fading out
 * over them) and its light at the outline (display linear RGB, a glow's terms).
 */
export const OUTLINE_LOOKS: readonly { reach: number; light: readonly [number, number, number] }[] = [
  { reach: 0, light: [0, 0, 0] },
  { reach: 1, light: [0.24, 0.225, 0.19] },
  { reach: 1, light: [0.55, 0.51, 0.42] },
  { reach: 2, light: [1.1, 1.0, 0.8] },
];
/** The groups an outline word may carry, 1 to this. */
export const OUTLINE_GROUPS = 63;
/** The outline word of a piece's meshes: its group (1–OUTLINE_GROUPS) and tier. */
export const outlineWord = (group: number, tier: OutlineTier): number => group * 4 + tier;

/** The eight ways out from a pixel the rim looks for its piece's outline. */
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const;
const f = (value: number) => (Number.isInteger(value) ? `${value}.0` : `${value}`);

/*
 * The rim's search, the same in both renderers' shaders: along each way out to the tier's reach, the first pixel of
 * another group whose next pixel out is another's too (a partial cover's screen door leaves single pixels of what lies
 * behind a piece, never two in a row) sets how strong the rim is here, strongest at the outline.
 */

/**
 * WGSL: `outlineRim(pixel, word)`, the rim's light (display terms) at a pixel of a piece whose outline word is `word`.
 * Its module declares `outlineGroup(q: vec2i) -> u32`, a pixel's group (0: none).
 */
export const OUTLINE_WGSL = /* wgsl */ `
const OUTLINE_STEPS = array<vec2i, 8>(${STEPS.map(([x, y]) => `vec2i(${x}, ${y})`).join(", ")});
const OUTLINE_REACH = array<i32, 4>(${OUTLINE_LOOKS.map(look => look.reach).join(", ")});
const OUTLINE_LIGHTS = array<vec3f, 4>(${OUTLINE_LOOKS.map(look => `vec3f(${look.light.map(f).join(", ")})`).join(", ")});
fn outlineRim(pixel: vec2i, word: u32) -> vec3f {
  let tier = i32(word & 3u);
  if (tier == 0) { return vec3f(0.0); }
  let group = word >> 2u;
  let reach = OUTLINE_REACH[tier];
  var share = 0.0;
  for (var k = 0; k < 8; k++) {
    let way = OUTLINE_STEPS[k];
    var other = outlineGroup(pixel + way) != group;
    for (var d = 1; d <= reach; d++) {
      let next = outlineGroup(pixel + way * (d + 1)) != group;
      if (other && next) { share = max(share, 1.0 - f32(d - 1) / f32(reach)); break; }
      other = next;
    }
    if (share >= 1.0) { break; }
  }
  return OUTLINE_LIGHTS[tier] * share;
}
`;

/**
 * GLSL (the compatibility renderer's present pass): `outlineRim(pixel, code)`, as OUTLINE_WGSL's, for a pixel whose
 * outline code (glCode) is `code`. Its shader declares `int outlineGroup(ivec2 q)`.
 */
export const OUTLINE_GLSL = /* glsl */ `
const ivec2 OUTLINE_STEPS[8] = ivec2[8](${STEPS.map(([x, y]) => `ivec2(${x}, ${y})`).join(", ")});
const int OUTLINE_REACH[4] = int[4](${OUTLINE_LOOKS.map(look => look.reach).join(", ")});
const vec3 OUTLINE_LIGHTS[4] = vec3[4](${OUTLINE_LOOKS.map(look => `vec3(${look.light.map(f).join(", ")})`).join(", ")});
vec3 outlineRim(ivec2 pixel, int code) {
  int tier = code >> 6;
  if (tier == 0) return vec3(0.0);
  int group = code & 63, reach = OUTLINE_REACH[tier];
  float share = 0.0;
  for (int k = 0; k < 8; k++) {
    ivec2 way = OUTLINE_STEPS[k];
    bool other = outlineGroup(pixel + way) != group;
    for (int d = 1; d <= reach; d++) {
      bool next = outlineGroup(pixel + way * (d + 1)) != group;
      if (other && next) { share = max(share, 1.0 - float(d - 1) / float(reach)); break; }
      other = next;
    }
    if (share >= 1.0) break;
  }
  return OUTLINE_LIGHTS[tier] * share;
}
`;

/**
 * The compatibility renderer's outline code, one byte (its surfaces write it to the limb target's alpha): the tier in
 * its top two bits (0: no rim of its own), the group in the six below (0 none).
 */
export const glOutlineCode = (word: number): number => (word & 3) * 64 + (word >> 2);
