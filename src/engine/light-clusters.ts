// The camera's light clusters (lights.ts): their shape, cut along the camera's depth slices, and the lookup of a pixel's cluster.
import { wgsl } from "./shader";
import { lightClusterSliceModule } from "./wgsl";

/** Clusters across, down and deep: 32 × 18 tiles over the view, 32 depth slices. */
export const CLUSTERS = [32, 18, 32] as const;
/**
 * Words per cluster: count and up to 63 indices. An overflow marker selects the complete light table,
 * rather than changing illumination when a camera-dependent cluster fills. The final buffer word holds table count.
 */
export const CLUSTER_WORDS = 64;

/** The camera's clusters as the lighting pass reads them: which cluster a pixel is in. */
export const lightClusterModule = wgsl("light clusters", /* wgsl */ `
const LIGHT_CLUSTERS = vec3u(${CLUSTERS[0]}u, ${CLUSTERS[1]}u, ${CLUSTERS[2]}u);
const LIGHT_CLUSTER_WORDS = ${CLUSTER_WORDS}u;
const LIGHT_CLUSTER_TAIL = ${CLUSTERS[0] * CLUSTERS[1] * CLUSTERS[2] * CLUSTER_WORDS}u;
const LIGHT_CLUSTER_OVERFLOW = 0xffffffffu;

/** The cluster at screen uv (0–1) and a distance from the eye. */
fn lightCluster(uv: vec2f, distance: f32) -> u32 {
  let tile = min(vec2u(uv * vec2f(LIGHT_CLUSTERS.xy)), LIGHT_CLUSTERS.xy - 1u);
  let slice = min(u32(max(lightClusterSlice(distance), 0.0) * f32(LIGHT_CLUSTERS.z)), LIGHT_CLUSTERS.z - 1u);
  return tile.x + LIGHT_CLUSTERS.x * (tile.y + LIGHT_CLUSTERS.y * slice);
}
`, [lightClusterSliceModule]);
