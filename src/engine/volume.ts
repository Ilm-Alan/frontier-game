// A warned volume (a sprite of shape "volume", forward.ts): a sphere, or the capsule round a segment, drawn exactly
// where it reaches, as a shell with a hard edge rather than a soft glow. The shell is found per pixel by the view ray,
// so its silhouette is a line of constant pixel width wherever the volume is, near or far, and its far side shows
// through its near one. A lattice of rings round its axis and lines along it gives it depth from outside and from
// within. Where it cuts into the scene (a rock, a station, a ship) a bright line follows the cut, and what stands
// inside it takes its paint, as the floor takes a ground telegraph's. A fill grows from its source (a sphere's centre
// outward, a corridor's first end along it) and reaches the edge as the volume discharges; the discharge fills
// exactly the volume. A door marks the nearest way out when the viewer's ship is inside.
import { wgsl } from "./shader";

/**
 * The volume's opacities and widths. Widths are pixels; each opacity is what that part lays over the frame. The paint
 * is the sprite's colour; lines are that paint lightened toward chalk, the door chalk itself.
 */
export const VOLUME = {
  /** Chalk, the colour lines lighten toward and the door wears (linear). */
  chalk: [0.871, 0.792, 0.651],
  /** How far lines lighten toward chalk, and how bright they are against the paint. */
  lineChalk: 0.45, lineGain: 1.35,
  /** The silhouette: a bright line inside the edge, a dark one outside it so it holds against a bright sky. */
  edge: { inner: 2.2, outer: 1.6, bright: 0.95, dark: 0.6 },
  /** The shell's paint face-on, and what it gains toward its silhouette; the far side through the near one. */
  shell: { face: 0.05, rim: 0.32, far: 0.55 },
  /** The lattice: rings every `ring` of a half-turn of the radius along the profile, and lines as far apart round the axis. */
  lattice: { ring: 1 / 6, alpha: 0.38, width: 0.75, fadePixels: [6, 16] },
  /** The fill: its depth through the filled part (a share of the radius for one e-fold), at most `alpha`. */
  fill: { alpha: 0.26, depth: 1 },
  /** The fill's leading surface: face and rim as the shell's, its silhouette a line of `width` pixels. */
  front: { face: 0.04, rim: 0.3, width: 1.6, line: 0.85 },
  /** Where the shell cuts the scene: a line `width` pixels wide; what it holds is painted, more where filled. */
  cut: { width: 1.2, alpha: 0.9, inside: 0.1, filled: 0.08 },
  /** The discharge: the whole volume, through its depth, and hotter toward chalk. */
  flash: { base: 0.25, fog: 0.6, depth: 0.5, chalk: 0.6, gain: 1.8 },
  /** The way out: a ring of the door's radius on the shell. */
  door: { ring: 0.95, width: 2.2 },
  /**
   * Seen from inside, the fill and the paint on what stands in it are this share as deep, so the world stays plain to
   * fly by; the lattice, the door and the fill's leading line say where you are and how long is left.
   */
  within: 0.3,
} as const;

const f = (n: number) => Number.isInteger(n) ? `${n}.0` : `${n}`;
const v3 = (c: readonly number[]) => `vec3f(${c.map(f).join(", ")})`;

/**
 * `volumeShade(o, d, scene, a, b, r, fill, flash, k, paint, exit, door)`: the volume's premultiplied colour and cover
 * on the ray from `o` along unit `d`, with the scene `scene` metres along it (1e30: the sky). The volume reaches `r`
 * metres round the segment `a`–`b` (a sphere when they meet); `fill` (0–1) of it is filled, `flash` (0–1) is its
 * discharge fading; `k` radians a pixel; `paint` its colour (display terms); a door of `door` metres (0: none) round
 * `exit` on its shell.
 */
export const volumeModule = wgsl("volume", /* wgsl */ `
const VOLUME_MISS = vec2f(1e30, -1e30);
const VOLUME_CHALK = ${v3(VOLUME.chalk)};
const VOLUME_PI = 3.14159265;

/** Where the ray is inside the sphere round \`c\`: (enter, leave), enter > leave when it misses. */
fn volumeSphereSpan(o: vec3f, d: vec3f, c: vec3f, r: f32) -> vec2f {
  let oc = o - c;
  let b = dot(oc, d);
  let h = b * b - dot(oc, oc) + r * r;
  if (h < 0.0) { return VOLUME_MISS; }
  let s = sqrt(h);
  return vec2f(-b - s, -b + s);
}
fn volumeUnion(p: vec2f, q: vec2f) -> vec2f {
  if (q.x > q.y) { return p; }
  return vec2f(min(p.x, q.x), max(p.y, q.y));
}
/** The ray's span inside the capsule round \`len\` metres from \`a\` along unit \`w\` (convex: its parts' spans join). */
fn volumeSpan(o: vec3f, d: vec3f, a: vec3f, w: vec3f, len: f32, r: f32) -> vec2f {
  var span = volumeUnion(volumeSphereSpan(o, d, a, r), volumeSphereSpan(o, d, a + w * len, r));
  if (len > 0.0) {
    let oc = o - a;
    let dw = dot(d, w);
    let ow = dot(oc, w);
    let dp = d - w * dw;
    let op = oc - w * ow;
    let qa = dot(dp, dp);
    let qb = dot(op, dp);
    let h = qb * qb - qa * (dot(op, op) - r * r);
    if (qa > 1e-8 && h > 0.0) {
      let s = sqrt(h);
      var tube = vec2f(-qb - s, -qb + s) / qa;
      if (abs(dw) > 1e-8) {
        let t0 = -ow / dw;
        let t1 = (len - ow) / dw;
        tube = vec2f(max(tube.x, min(t0, t1)), min(tube.y, max(t0, t1)));
      } else if (ow < 0.0 || ow > len) {
        tube = VOLUME_MISS;
      }
      span = volumeUnion(span, tube);
    }
  }
  return span;
}
/** Lays \`color\` at \`alpha\` over \`acc\` (premultiplied rgb; a: what still shows through). */
fn volumeLay(acc: ptr<function, vec4f>, color: vec3f, alpha: f32) {
  let a = clamp(alpha, 0.0, 1.0);
  (*acc) = vec4f((*acc).rgb + color * a * (*acc).a, (*acc).a * (1.0 - a));
}
/** A line of half-width \`half\` softened over \`soft\` at distance \`e\` from it. */
fn volumeLine(e: f32, half: f32, soft: f32) -> f32 {
  return 1.0 - smoothstep(half, half + soft, abs(e));
}

fn volumeShade(o: vec3f, d: vec3f, scene: f32, a: vec3f, b: vec3f, r: f32, fill: f32, flash: f32, k: f32,
    paint: vec3f, exit: vec3f, door: f32) -> vec4f {
  let ab = b - a;
  let len = length(ab);
  let tube = len > 1e-3;
  let w = select(vec3f(0.0, 1.0, 0.0), ab / max(len, 1e-3), tube);
  let L = select(0.0, len, tube);
  let line = mix(paint, VOLUME_CHALK, ${f(VOLUME.lineChalk)}) * ${f(VOLUME.lineGain)};
  let hot = mix(paint, VOLUME_CHALK, ${f(VOLUME.flash.chalk)}) * ${f(VOLUME.flash.gain)};
  let ref1 = normalize(cross(w, select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(w.y) > 0.9)));
  let ref2 = cross(w, ref1);
  let p = clamp(fill, 0.0, 1.0);
  // A corridor fills along its length from its first end; a sphere from its centre out.
  let reach = -r + p * (L + 2.0 * r);
  // Lines (ink) lie over the paint (wash), so the fill's depth never dims the edge, the lattice or a cut.
  var ink = vec4f(0.0, 0.0, 0.0, 1.0);
  var wash = vec4f(0.0, 0.0, 0.0, 1.0);
  let r0 = o - a;
  let bw = dot(d, w);
  let cw = dot(d, r0);
  let fw = dot(w, r0);

  // The silhouette: where the ray passes closest to the segment, that distance less the radius, in pixels.
  let denom = 1.0 - bw * bw;
  var tc = select(0.0, max((bw * fw - cw) / denom, 0.0), denom > 1e-6);
  var y = clamp(bw * tc + fw, 0.0, L);
  tc = max(y * bw - cw, 0.0);
  y = clamp(bw * tc + fw, 0.0, L);
  let edge = (length(r0 + d * tc - w * y) - r) / (k * max(tc, 1e-3));
  if (tc < scene) {
    volumeLay(&ink, line, clamp(edge + ${f(VOLUME.edge.inner)} + 0.5, 0.0, 1.0) * clamp(0.5 - edge, 0.0, 1.0) * ${f(VOLUME.edge.bright)} * (1.0 + flash));
    volumeLay(&ink, vec3f(0.0), clamp(edge + 0.5, 0.0, 1.0) * clamp(${f(VOLUME.edge.outer)} + 0.5 - edge, 0.0, 1.0) * ${f(VOLUME.edge.dark)});
  }

  let span = volumeSpan(o, d, a, w, L, r);
  let hit = span.x <= span.y;
  let inside = span.x < 0.0 && span.y > 0.0;
  // The fill, through its depth: a corridor's span short of the fill's reach, a sphere's inner sphere.
  var filled = VOLUME_MISS;
  if (tube) {
    if (abs(bw) > 1e-6) {
      let plane = (reach - fw) / bw;
      filled = select(vec2f(max(span.x, plane), span.y), vec2f(span.x, min(span.y, plane)), bw > 0.0);
    } else if (fw <= reach) {
      filled = span;
    }
  } else {
    filled = volumeSphereSpan(o, d, a, r * p);
  }
  if (hit && filled.x <= filled.y) {
    let depth = max(min(filled.y, scene) - max(filled.x, 0.0), 0.0);
    volumeLay(&wash, paint, select(1.0, ${f(VOLUME.within)}, inside) * ${f(VOLUME.fill.alpha)} * (1.0 - exp(-depth / (${f(VOLUME.fill.depth)} * r))));
  }
  if (flash > 0.0 && hit) {
    let depth = max(min(span.y, scene) - max(span.x, 0.0), 0.0);
    volumeLay(&wash, hot, flash * (${f(VOLUME.flash.base)} + ${f(VOLUME.flash.fog)} * (1.0 - exp(-depth / (${f(VOLUME.flash.depth)} * r)))));
  }

  // The fill's leading surface: a sphere's inner sphere (its silhouette lined), a corridor's disc across it.
  if (flash <= 0.0 && p > 0.0) {
    if (tube) {
      if (abs(bw) > 1e-6) {
        let t = (reach - fw) / bw;
        if (t > 0.0 && t < scene) {
          let across = length(r0 + d * t - w * reach);
          let over = reach - clamp(reach, 0.0, L);
          let disc = sqrt(max(r * r - over * over, 0.0));
          let px = k * t;
          volumeLay(&wash, paint, ${f(VOLUME.front.face)} * 3.0 * step(across, disc));
          volumeLay(&ink, line, volumeLine(across - disc + px, px * ${f(VOLUME.front.width)} * 0.5, px) * ${f(VOLUME.front.line)});
        }
      }
    } else {
      let ti = max(-cw, 0.0);
      if (ti < scene) {
        let inner = (length(r0 + d * ti) - r * p) / (k * max(ti, 1e-3));
        volumeLay(&ink, line, clamp(inner + ${f(VOLUME.front.width)} + 0.5, 0.0, 1.0) * clamp(0.5 - inner, 0.0, 1.0) * ${f(VOLUME.front.line)});
      }
      let front = volumeSphereSpan(o, d, a, r * p);
      for (var i = 0; i < 2; i++) {
        let t = select(front.y, front.x, i == 0);
        if (front.x <= front.y && t > 0.0 && t < scene) {
          let facing = abs(dot((r0 + d * t) / max(r * p, 1e-3), d));
          volumeLay(&wash, paint, ${f(VOLUME.front.face)} + ${f(VOLUME.front.rim)} * pow(1.0 - facing, 3.0));
        }
      }
    }
  }

  // The shell, near side and far: its paint brightening toward the silhouette, its lattice, and the door.
  if (hit) {
    for (var i = 0; i < 2; i++) {
      let t = select(span.y, span.x, i == 0);
      if (t <= 0.0 || t >= scene) { continue; }
      let at = r0 + d * t;
      let along = dot(at, w);
      let q = at - w * clamp(along, 0.0, L);
      let n = q / r;
      let facing = abs(dot(n, d));
      let far = select(1.0, ${f(VOLUME.shell.far)}, i == 1 && !inside);
      let px = k * t;
      let soft = px / max(facing, 0.2);
      let painted = select(0.0, ${f(VOLUME.cut.filled)}, tube && along <= reach);
      volumeLay(&wash, paint, select(1.0, ${f(VOLUME.within)}, inside) * (${f(VOLUME.shell.face)} + ${f(VOLUME.shell.rim)} * pow(1.0 - facing, 3.0) + painted) * far);
      let ring = r * VOLUME_PI * ${f(VOLUME.lattice.ring)};
      let s = r * (VOLUME_PI * 0.5 + asin(clamp(dot(n, w), -1.0, 1.0))) + clamp(along, 0.0, L);
      let rho = length(q - w * dot(q, w));
      let turn = VOLUME_PI * ${f(VOLUME.lattice.ring)};
      let phi = atan2(dot(q, ref2), dot(q, ref1));
      let rings = volumeLine((fract(s / ring + 0.5) - 0.5) * ring, px * ${f(VOLUME.lattice.width)}, soft);
      let lines = volumeLine((fract(phi / turn + 0.5) - 0.5) * turn * rho, px * ${f(VOLUME.lattice.width)}, soft) * smoothstep(0.2 * r, 0.45 * r, rho);
      let shown = smoothstep(${f(VOLUME.lattice.fadePixels[0])}, ${f(VOLUME.lattice.fadePixels[1])}, ring / px) * smoothstep(0.08, 0.3, facing);
      volumeLay(&ink, line, max(rings, lines) * shown * ${f(VOLUME.lattice.alpha)} * far * (1.0 + flash));
      if (door > 0.0) {
        volumeLay(&ink, VOLUME_CHALK, volumeLine(length(o + d * t - exit) - door, px * ${f(VOLUME.door.width)} * 0.5, px) * ${f(VOLUME.door.ring)});
      }
    }
  }

  // The scene where the shell cuts it, and what stands inside painted.
  if (scene < 1e29) {
    let at = r0 + d * scene;
    let along = dot(at, w);
    let cut = length(at - w * clamp(along, 0.0, L)) - r;
    let px = k * scene;
    volumeLay(&ink, line, volumeLine(cut, px * ${f(VOLUME.cut.width)} * 0.5, px) * ${f(VOLUME.cut.alpha)} * (1.0 + flash));
    if (cut < 0.0) {
      let within = select(length(at) <= r * p, along <= reach, tube);
      volumeLay(&wash, select(paint, hot, flash > 0.0), select(1.0, ${f(VOLUME.within)}, inside) * (${f(VOLUME.cut.inside)} + select(0.0, ${f(VOLUME.cut.filled)}, within)) + flash * 0.5);
    }
  }
  return vec4f(ink.rgb + ink.a * wash.rgb, 1.0 - ink.a * wash.a);
}
`);
