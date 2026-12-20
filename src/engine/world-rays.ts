// The ray tracing scene's traversal: rays through the world's BVH, instance by instance.
import { wgsl } from "./shader";

/**
 * Rays through the ray tracing scene: the BVH of every pack added with `rays`, instance by instance. Reads the
 * consumer's `positions`, `bvhNodes`, `bvhTriangles` and `rayInstances`.
 */
export const rayModule = wgsl("rays", /* wgsl */ `
const RAY_NONE = 0xffffffffu;
const RAY_STACK = 48u;

fn rayVertex(v: u32) -> vec3f { return vec3f(positions[v * 3u], positions[v * 3u + 1u], positions[v * 3u + 2u]); }

/** Entry distance of the ray into the box, or 1e30 when it misses it or enters beyond tMax. */
fn raySlab(o: vec3f, inv: vec3f, lo: vec3f, hi: vec3f, tMax: f32) -> f32 {
  let t0 = (lo - o) * inv;
  let t1 = (hi - o) * inv;
  let near = max(max(min(t0.x, t1.x), min(t0.y, t1.y)), min(t0.z, t1.z));
  let far = min(min(max(t0.x, t1.x), max(t0.y, t1.y)), max(t0.z, t1.z));
  return select(1e30, max(near, 0.0), far >= max(near, 0.0) && near < tMax);
}

struct RayHit { t: f32, triangle: u32, u: f32, v: f32 }

/** The nearest hit of \`o + t d\` short of tMax across the first \`instances\` ray instances; \`triangle\` is RAY_NONE on a miss. */
fn traceRay(o: vec3f, d: vec3f, tMax: f32, instances: u32) -> RayHit {
  var hit = RayHit(tMax, RAY_NONE, 0.0, 0.0);
  let inv = 1.0 / d;
  var stack: array<u32, RAY_STACK>;
  for (var i = 0u; i < instances; i++) {
    let lo = rayInstances[i * 2u];
    let hi = rayInstances[i * 2u + 1u];
    if (raySlab(o, inv, lo.xyz, hi.xyz, hit.t) >= 1e30) { continue; }
    var sp = 1u;
    stack[0] = bitcast<u32>(lo.w);
    while (sp > 0u) {
      sp--;
      let index = stack[sp];
      let a = bvhNodes[index * 2u];
      let b = bvhNodes[index * 2u + 1u];
      let link = bitcast<u32>(a.w);
      let count = bitcast<u32>(b.w);
      if (count > 0u) {
        for (var k = 0u; k < count; k++) {
          let tri = bvhTriangles[link + k];
          let v0 = rayVertex(tri.x);
          let e1 = rayVertex(tri.y) - v0;
          let e2 = rayVertex(tri.z) - v0;
          let p = cross(d, e2);
          let det = dot(e1, p);
          if (abs(det) < 1e-10) { continue; }
          let invDet = 1.0 / det;
          let s = o - v0;
          let u = dot(s, p) * invDet;
          if (u < 0.0 || u > 1.0) { continue; }
          let q = cross(s, e1);
          let v = dot(d, q) * invDet;
          if (v < 0.0 || u + v > 1.0) { continue; }
          let t = dot(e2, q) * invDet;
          if (t > 1e-4 && t < hit.t) { hit = RayHit(t, link + k, u, v); }
        }
      } else if (sp + 2u <= RAY_STACK) {
        // Children are adjacent: the nearer is visited first.
        let tl = raySlab(o, inv, bvhNodes[link * 2u].xyz, bvhNodes[link * 2u + 1u].xyz, hit.t);
        let tr = raySlab(o, inv, bvhNodes[link * 2u + 2u].xyz, bvhNodes[link * 2u + 3u].xyz, hit.t);
        if (tl < 1e30 && tr < 1e30) {
          let leftFirst = tl <= tr;
          stack[sp] = select(link, link + 1u, leftFirst);
          stack[sp + 1u] = select(link + 1u, link, leftFirst);
          sp += 2u;
        } else if (tl < 1e30) { stack[sp] = link; sp++; }
        else if (tr < 1e30) { stack[sp] = link + 1u; sp++; }
      }
    }
  }
  return hit;
}
`);
