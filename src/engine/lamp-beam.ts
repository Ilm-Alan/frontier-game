// A beamed lamp's light across its cone, as every shader and builder that shades with the lamps takes it: the engine's
// lights (light-local.ts), the compatibility renderer's (engine-gl/lamps.ts), the bake's (build/bake/kernels.ts) and the
// fitting of a lamp's power to its beam (build/core/lights.ts). It imports nothing, so each reads the one shape.

/**
 * A beam by its kind's focus (src/shared/fixtures.ts): `fall` e-folds from its axis to its rim at a focus of 1, a
 * reflector's hot centre (none at 0: an even disc), cut to nothing over the last `edge` of the cone's solid angle.
 */
export const BEAM = { fall: 3, edge: 0.35 } as const;

/** The light of a beam of `focus` leaving at cosine `c` to its axis, inside a cone of outer cosine `cone`: 1 along the axis. */
export function beamPattern(c: number, cone: number, focus: number): number {
  const u = Math.max(0, Math.min(1, (1 - c) / Math.max(1 - cone, 1e-6)));
  const q = Math.min(1, (1 - u) / BEAM.edge);
  return Math.exp(-BEAM.fall * focus * u) * q * q * (3 - 2 * q);
}

/** `beamPattern` in WGSL. */
export const BEAM_WGSL = /* wgsl */ `
fn beamPattern(c: f32, cone: f32, focus: f32) -> f32 {
  let u = clamp((1.0 - c) / max(1.0 - cone, 1e-6), 0.0, 1.0);
  return exp(-${BEAM.fall}.0 * focus * u) * smoothstep(0.0, ${BEAM.edge}, 1.0 - u);
}
`;
