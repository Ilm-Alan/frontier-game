// The compatibility renderer's particles: the same looks and bursts as the GPU particles (engine particles.ts),
// stepped on the CPU (drag, gravity, colour and size over life; no turbulence, no bouncing off the scene) and drawn as
// sprites with the frame's others, in the same shapes, turning and fading out near the eye and into the surface behind
// them (their look's `soft`, without standing nearer the eye: renderer.ts writeSprites) as the GPU particles do. A
// few thousand at most: past that a burst's extra particles are dropped. They live in
// preallocated arrays, oldest first, and are drawn through sprites kept from frame to frame: a frame allocates nothing.
import type { Sprite } from "../engine/forward";
import type { Vec3 } from "../engine/math";
import type { ParticleBurst, ParticleLook } from "../engine/particles";
import { random, type Random } from "../shared/random";
import { EffectLayers } from "./textures";

const CAPACITY = 3000;
const MAX_STEP = 1 / 20;
/** A flipbook's frames where its look names none, and a look without one. */
const SHEET_FRAMES = [0, 16] as const;
const NO_FRAMES = [0, 1] as const;
/** A flipbook cell's window a texel in from its sides, as effects.ts cellUv: the neighbouring frames never bleed in. */
const INSET = 1 / EffectLayers.SIZE;
/**
 * The eye's fade, as particle-draw.ts: none within this many metres in front of the near plane, full past `reach` more,
 * so a particle thrown at the camera never fills the screen.
 */
const EYE_FADE = { clear: 0.15, reach: 0.6 } as const;

/** A sprite the particles draw through: its fields are rewritten each frame (the frame's sprite list takes it as it is). */
interface Quad {
  center: Vec3;
  right: Vec3;
  up: Vec3;
  color: [number, number, number, number];
  blend: Sprite["blend"];
  lit: boolean;
  shape: Sprite["shape"];
  texture: string | undefined;
  uv: [number, number, number, number] | undefined;
  softness: number | undefined;
  depthFade: number;
}

const rangeDraw = (next: Random, range: readonly [number, number]) => range[0] + next() * (range[1] - range[0]);

/**
 * A random unit vector within `cone` radians of `axis` (none: any way), into `out`. It draws the same values in the
 * same order whatever the axis, so a burst's seed always gives the same particles.
 */
function direction(next: Random, axis: Readonly<Vec3> | undefined, cone: number, out: Float64Array): void {
  const z = axis ? 1 - next() * (1 - Math.cos(cone)) : next() * 2 - 1;
  const phi = next() * Math.PI * 2, r = Math.sqrt(Math.max(0, 1 - z * z));
  const lx = r * Math.cos(phi), ly = r * Math.sin(phi);
  if (!axis) {
    out[0] = lx; out[1] = ly; out[2] = z;
    return;
  }
  const a = Math.hypot(axis[0], axis[1], axis[2]) || 1, nx = axis[0] / a, ny = axis[1] / a, nz = axis[2] / a;
  const hx = Math.abs(ny) < 0.9 ? 0 : 1, hy = Math.abs(ny) < 0.9 ? 1 : 0;
  const tx = hy * nz, ty = -hx * nz, tz = hx * ny - hy * nx;
  const tl = Math.hypot(tx, ty, tz);
  const ux = tx / tl, uy = ty / tl, uz = tz / tl;
  const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
  out[0] = ux * lx + vx * ly + nx * z;
  out[1] = uy * lx + vy * ly + ny * z;
  out[2] = uz * lx + vz * ly + nz * z;
}

export class CpuParticles {
  private readonly looks: ParticleLook[] = [];
  private readonly names = new Map<string, number>();
  /** The live particles, `count` of them, oldest first (the order they draw in): each one's fields at its index. */
  private count = 0;
  private readonly kind = new Int32Array(CAPACITY);
  private readonly position = new Float64Array(CAPACITY * 3);
  private readonly velocity = new Float64Array(CAPACITY * 3);
  private readonly age = new Float64Array(CAPACITY);
  private readonly life = new Float64Array(CAPACITY);
  private readonly size = new Float64Array(CAPACITY);
  private readonly tint = new Float64Array(CAPACITY * 3);
  private readonly opacity = new Float64Array(CAPACITY);
  private readonly frame = new Float64Array(CAPACITY);
  /** Its turn (radians) at birth and its spin (radians a second): a billboard's roll, as the GPU particles'. */
  private readonly rotation = new Float64Array(CAPACITY);
  private readonly spin = new Float64Array(CAPACITY);
  private readonly forward = new Float64Array(3);
  private readonly quads: Quad[] = [];
  private readonly heading = new Float64Array(3);
  private waiting: { burst: ParticleBurst; delay: number }[] = [];
  private pending = 0;

  constructor(private readonly fxLayer: (name: string) => void) {}

  define(name: string, look: ParticleLook): number {
    const known = this.names.get(name);
    const kind = known ?? this.looks.length;
    this.looks[kind] = look;
    this.names.set(name, kind);
    if (typeof look.shape === "object") this.fxLayer(look.shape.sheet);
    return kind;
  }

  emit(burst: ParticleBurst): void {
    if (burst.delay && burst.delay > 0) this.waiting.push({ burst, delay: burst.delay });
    else this.spawn(burst, burst.delay ? -burst.delay : 0);
  }

  advance(dt: number): void { this.pending += dt; }

  clear(): void {
    this.count = 0;
    this.waiting.length = 0;
  }

  /** The floating origin moved by `delta`. */
  shift(delta: Readonly<Vec3>): void {
    for (let i = 0; i < this.count; i++) for (let k = 0; k < 3; k++) this.position[i * 3 + k] = this.position[i * 3 + k]! - delta[k]!;
  }

  private spawn(burst: ParticleBurst, age: number): void {
    const look = this.looks[burst.kind];
    if (!look) return;
    const count = Math.min(Math.round(burst.count), CAPACITY - this.count);
    const next = random(burst.seed);
    const frames = typeof look.shape === "object" ? look.shape.frames ?? SHEET_FRAMES : NO_FRAMES;
    const heading = this.heading, at = burst.at, tint = burst.tint, kick = burst.velocity;
    for (let i = 0; i < count; i++) {
      const n = this.count++, n3 = n * 3;
      let ox = 0, oy = 0, oz = 0;
      if (burst.radius) {
        direction(next, undefined, 0, heading);
        ox = heading[0]! * burst.radius * Math.cbrt(next());
        oy = heading[1]! * burst.radius * Math.cbrt(next());
        oz = heading[2]! * burst.radius * Math.cbrt(next());
      }
      if (burst.line) { const s = next(); ox = burst.line[0] * s; oy = burst.line[1] * s; oz = burst.line[2] * s; }
      if (burst.box) {
        ox = (next() * 2 - 1) * burst.box[0];
        oy = (next() * 2 - 1) * burst.box[1];
        oz = (next() * 2 - 1) * burst.box[2];
      }
      this.position[n3] = at[0] + ox; this.position[n3 + 1] = at[1] + oy; this.position[n3 + 2] = at[2] + oz;
      const length = Math.hypot(ox, oy, oz);
      if (burst.radial && length > 0) { heading[0] = ox / length; heading[1] = oy / length; heading[2] = oz / length; }
      else direction(next, burst.direction, burst.cone ?? 0, heading);
      const speed = rangeDraw(next, burst.speed);
      for (let k = 0; k < 3; k++) this.velocity[n3 + k] = heading[k]! * speed + (kick?.[k] ?? 0);
      this.kind[n] = burst.kind;
      this.age[n] = age;
      this.life[n] = rangeDraw(next, burst.life);
      this.size[n] = burst.size ? rangeDraw(next, burst.size) : 1;
      if (tint) { this.tint[n3] = tint[0]; this.tint[n3 + 1] = tint[1]; this.tint[n3 + 2] = tint[2]; }
      else { this.tint[n3] = 1; this.tint[n3 + 1] = 1; this.tint[n3 + 2] = 1; }
      this.opacity[n] = burst.opacity ?? 1;
      this.frame[n] = frames[0] + Math.floor(next() * frames[1]);
      this.rotation[n] = next() * Math.PI * 2;
      this.spin[n] = (next() * 2 - 1) * (look.spin ?? 0);
    }
  }

  /**
   * Steps every particle by the time advanced since the last frame and queues each live one as a sprite; `near` is the
   * camera's near plane (metres), from which the eye's fade is measured.
   */
  draw(add: (sprite: Sprite) => void, eye: Readonly<Vec3>, cameraRight: Readonly<Vec3>, cameraUp: Readonly<Vec3>, near: number): void {
    const dt = Math.min(this.pending, MAX_STEP);
    this.pending = 0;
    let kept = 0;
    for (let i = 0; i < this.waiting.length; i++) {
      const w = this.waiting[i]!;
      w.delay -= dt;
      if (w.delay > 0) this.waiting[kept++] = w;
      else this.spawn(w.burst, -w.delay);
    }
    this.waiting.length = kept;
    const { kind, position, velocity, age, life, size, tint, opacity, frame, rotation, spin, quads, forward } = this;
    // The view's forward: up × right.
    forward[0] = cameraUp[1] * cameraRight[2] - cameraUp[2] * cameraRight[1];
    forward[1] = cameraUp[2] * cameraRight[0] - cameraUp[0] * cameraRight[2];
    forward[2] = cameraUp[0] * cameraRight[1] - cameraUp[1] * cameraRight[0];
    // Each survivor is stepped and moved down over those that ended, so the order is kept.
    let live = 0;
    for (let i = 0; i < this.count; i++) {
      const aged = age[i]! + dt;
      if (aged >= life[i]!) continue;
      const look = this.looks[kind[i]!]!, drag = Math.exp(-(look.drag ?? 0) * dt), i3 = i * 3, j3 = live * 3;
      const vx = velocity[i3]! * drag;
      const vy = velocity[i3 + 1]! * drag - (look.gravity ?? 0) * dt;
      const vz = velocity[i3 + 2]! * drag;
      const px = position[i3]! + vx * dt, py = position[i3 + 1]! + vy * dt, pz = position[i3 + 2]! + vz * dt;
      if (live !== i) {
        kind[live] = kind[i]!; life[live] = life[i]!; size[live] = size[i]!; opacity[live] = opacity[i]!; frame[live] = frame[i]!;
        rotation[live] = rotation[i]!; spin[live] = spin[i]!;
        tint[j3] = tint[i3]!; tint[j3 + 1] = tint[i3 + 1]!; tint[j3 + 2] = tint[i3 + 2]!;
      }
      age[live] = aged;
      velocity[j3] = vx; velocity[j3 + 1] = vy; velocity[j3 + 2] = vz;
      position[j3] = px; position[j3 + 1] = py; position[j3 + 2] = pz;
      live++;
    }
    this.count = live;
    for (let i = 0; i < live; i++) {
      const look = this.looks[kind[i]!]!, i3 = i * 3, aged = age[i]!;
      const t = Math.max(0, aged) / life[i]!, mid = look.mid ?? 0.5;
      const early = t < mid, a = early ? look.color[0] : look.color[1], b = early ? look.color[1] : look.color[2];
      const s = early ? t / mid : (t - mid) / Math.max(1 - mid, 1e-4);
      const fadeIn = look.fade?.[0] ?? 0, fadeOut = look.fade?.[1] ?? 0;
      const fade = Math.min(fadeIn > 0 ? t / fadeIn : 1, fadeOut > 0 ? (1 - t) / fadeOut : 1, 1);
      const alpha = (a[3]! + (b[3]! - a[3]!) * s) * opacity[i]! * fade;
      if (aged < 0 || alpha <= 0) continue;
      const quad = quads[i] ?? (quads[i] = {
        center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 0], blend: "add", lit: false, shape: "disc",
        texture: undefined, uv: undefined, softness: undefined, depthFade: 0,
      });
      const color = quad.color;
      color[0] = (a[0]! + (b[0]! - a[0]!) * s) * tint[i3]!;
      color[1] = (a[1]! + (b[1]! - a[1]!) * s) * tint[i3 + 1]!;
      color[2] = (a[2]! + (b[2]! - a[2]!) * s) * tint[i3 + 2]!;
      const width = (look.size[0] + (look.size[1] - look.size[0]) * t ** (look.sizeEase ?? 1)) * size[i]!;
      const right = quad.right, up = quad.up, center = quad.center;
      // A billboard rolled by its turn and spin, as the GPU particles' are.
      const angle = rotation[i]! + spin[i]! * aged, c = Math.cos(angle), sn = Math.sin(angle);
      for (let k = 0; k < 3; k++) {
        right[k] = (cameraRight[k]! * c + cameraUp[k]! * sn) * width;
        up[k] = (cameraUp[k]! * c - cameraRight[k]! * sn) * width;
      }
      center[0] = position[i3]!; center[1] = position[i3 + 1]!; center[2] = position[i3 + 2]!;
      if (look.shape === "streak") {
        const vx = velocity[i3]!, vy = velocity[i3 + 1]!, vz = velocity[i3 + 2]!, speed = Math.hypot(vx, vy, vz);
        if (speed > 1e-3) {
          // Along its flight, as long as `stretch` seconds of it, as wide as its size across the view.
          const ax = vx / speed, ay = vy / speed, az = vz / speed;
          const ex = eye[0] - center[0], ey = eye[1] - center[1], ez = eye[2] - center[2];
          const cx = ay * ez - az * ey, cy = az * ex - ax * ez, cz = ax * ey - ay * ex;
          const al = Math.hypot(cx, cy, cz) || 1, half = width + (speed * (look.stretch ?? 0)) / 2;
          right[0] = (cx / al) * width; right[1] = (cy / al) * width; right[2] = (cz / al) * width;
          up[0] = ax * half; up[1] = ay * half; up[2] = az * half;
          // Its head at the particle, its tail behind.
          center[0] -= ax * (half - width); center[1] -= ay * (half - width); center[2] -= az * (half - width);
        }
      }
      const depth = (center[0] - eye[0]) * forward[0]! + (center[1] - eye[1]) * forward[1]! + (center[2] - eye[2]) * forward[2]!;
      const seen = Math.min(1, Math.max(0, (depth - near - EYE_FADE.clear) / EYE_FADE.reach));
      if (seen <= 0) continue;
      color[3] = alpha * seen;
      quad.blend = look.blend;
      quad.lit = look.lit !== undefined;
      quad.depthFade = look.soft ?? 0.3;
      const sheet = typeof look.shape === "object" ? look.shape : null;
      if (sheet) {
        const frames = sheet.frames, count = frames?.[1] ?? 16;
        const at = sheet.random ? frame[i]! : (frames?.[0] ?? 0) + Math.min(Math.floor(t * count), count - 1);
        const column = at % 4, row = Math.floor(at / 4), uv = quad.uv ?? (quad.uv = [0, 0, 0, 0]);
        uv[0] = column / 4 + INSET; uv[1] = row / 4 + INSET; uv[2] = (column + 1) / 4 - INSET; uv[3] = (row + 1) / 4 - INSET;
        quad.shape = "texture";
        quad.texture = sheet.sheet;
        quad.softness = undefined;
      } else {
        quad.shape = look.shape === "dot" ? "disc" : look.shape === "streak" ? "streak" : "chip";
        quad.texture = undefined;
        quad.uv = undefined;
        quad.softness = look.shape === "dot" ? 1 : undefined;
      }
      add(quad);
    }
  }
}
