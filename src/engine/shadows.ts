// The sun's shadow maps: the static casters' over the whole station (4096²) and the moving casters' about the focus,
// sized by shadow detail and reaching SUN_COVERAGE (fixed, never a player setting). The static map holds what never moves, drawn whole when the
// static world changes or the sun turns; what moves is the moving map's. The figures' shadows are their own tiles'
// (figure-shadows.ts), which the moving map leaves out. The station's static surfaces take the sun from the bake
// (baked.ts); the static map serves what moves, glass, particles and the cabin. In open space
// it covers the moving receiver neighborhood, extended sunward to every relevant standing caster. Standing
// surfaces take their own resident bake, never either live map. What moves (props and doors in a room; the ship,
// traffic and the fields' tumbling rocks in open space) shadows itself and everything else through cascades about
// the focus: the moving map nearest, then two wider layers, the last fading out at the coverage's edge.
import type { StandingShadow } from "./lighting";
import { mat4, type Mat4, type Vec3, vec3 } from "./math";
import { View } from "./view";
import type { GpuWorld } from "./world";

const STATIC_SIZE = 4096;
/** The cosine of the sun's turn (a quarter degree) past which a sun map that stands is drawn again. */
export const STATIC_SUN_TURN = Math.cos((0.25 * Math.PI) / 180);

/**
 * The cascades past the moving map: how many wider layers, and the share of each map's half width, at its edge,
 * over which a receiver blends into the next (the last into the unshadowed).
 */
export const SUN_CASCADES = { layers: 2, band: 0.1 } as const;

/**
 * Half widths (m) of the moving casters' maps, the moving map then each wider layer; every layer reaches the last
 * along the sun. Ground (rooms and links): a mover is seen at most a room across (the zones' largest, the Garden
 * Terrace, is 32 × 24 m, 40 m corner to corner) from a focus the follow boom (CAMERA.maxBoom, 10 m) stands back from,
 * about 50 m, or through a door into the next room; the layers hold shadows to the last 112 m half width (fully
 * to about 100 m), past any such sight, so none fades in view. The near map's 20 m half keeps a 2 cm texel at high
 * detail (the old 20 m setting's cube cost 2–3.4 cm). Space: shares of the focus ship's bounding radius (its measured
 * hull about its origin, shared/traffic.ts `hullRadius`, 13–21 m): the near map holds the whole hull, so it always
 * shadows itself, and the wider layers reach nearby traffic and rocks.
 */
export const SUN_COVERAGE = { ground: [20, 48, 112], space: [1.25, 4, 12] } as const;

/** The half widths (m) of the moving map and each wider layer about a focus; `focusRadius` in open space, else absent. */
export function sunCoverage(focusRadius: number | undefined, out: number[] = [0, 0, 0]): number[] {
  const shares = focusRadius === undefined ? SUN_COVERAGE.ground : SUN_COVERAGE.space, scale = focusRadius ?? 1;
  for (let i = 0; i < shares.length; i++) out[i] = shares[i]! * scale;
  return out;
}

/** A sun map's fit: its matrix, its texel and depth range. */
export interface Fit { matrix: Mat4; texel: number; depthRange: number }

/**
 * A square sun view `half` metres across about `center` and `reach` metres along the sun either way, its centre
 * snapped to whole texels (depth too), so a cascade that follows the focus keeps its edges and depths still.
 */
export function sunCascade(toSun: Vec3, center: Vec3, half: number, size: number, reach: number, out: Fit = { matrix: mat4.create(), texel: 1, depthRange: 1 }): Fit {
  const look = sunLook(toSun, LOOK), texel = (2 * half) / size, p = POINT;
  transformInto(look, center[0], center[1], center[2], p);
  const cx = Math.round(p[0]! / texel) * texel, cy = Math.round(p[1]! / texel) * texel, cz = Math.round(p[2]! / texel) * texel;
  sunProjection(look, cx, cy, half, -cz - reach, -cz + reach, out.matrix, PROJECTION);
  out.texel = texel;
  out.depthRange = 2 * reach;
  return out;
}

/** Scratch for the fits below, which run each frame: nothing here is kept past the call that fills it. */
const LOOK = mat4.create(), PROJECTION = mat4.create(), POINT: Vec3 = [0, 0, 0];
const RECEIVER = { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 }, CASTER = { min: [0, 0, 0] as Vec3, max: [0, 0, 0] as Vec3 };

/** `mat4.transformPoint(m, [x, y, z])` into `out`, without the point or the result allocated. */
function transformInto(m: Readonly<Mat4>, x: number, y: number, z: number, out: Vec3): void {
  const px = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  const py = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  const pz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  if (w !== 1 && w !== 0) { out[0] = px / w; out[1] = py / w; out[2] = pz / w; } else { out[0] = px; out[1] = py; out[2] = pz; }
}

const SUN_ORIGIN: Vec3 = [0, 0, 0], SUN_UP: Vec3 = [0, 1, 0], SUN_POLE_UP: Vec3 = [0, 0, 1];

/** The sun's view: from the world's origin, so whole-texel steps of a map that follows the focus stay whole-texel in the world. */
export function sunLook(toSun: Vec3, out: Mat4 = mat4.create()): Mat4 {
  return mat4.lookAt(out, toSun, SUN_ORIGIN, Math.abs(toSun[1]) > 0.99 ? SUN_POLE_UP : SUN_UP);
}

/** An orthographic projection of the sun's view over [cx ± half] × [cy ± half] and view depths −`front` to −`back`, as ordinary depth. */
export function sunProjection(look: Mat4, cx: number, cy: number, half: number, front: number, back: number, out: Mat4 = mat4.create(), projection: Mat4 = mat4.create()): Mat4 {
  mat4.orthographic(projection, cx - half, cx + half, cy - half, cy + half, front, back);
  mat4.multiply(out, projection, look);
  // orthographic is reversed-Z; the shadow maps keep ordinary depth.
  for (let column = 0; column < 4; column++) out[column * 4 + 2] = out[column * 4 + 3]! - out[column * 4 + 2]!;
  return out;
}

/** Conservative light-view AABB of a world AABB. */
export function sunBounds(look: Mat4, min: Vec3, max: Vec3, out: { min: Vec3; max: Vec3 } = { min: [0, 0, 0], max: [0, 0, 0] }): { min: Vec3; max: Vec3 } {
  const lo = out.min, hi = out.max, p = POINT;
  lo[0] = Infinity; lo[1] = Infinity; lo[2] = Infinity; hi[0] = -Infinity; hi[1] = -Infinity; hi[2] = -Infinity;
  for (let corner = 0; corner < 8; corner++) {
    transformInto(look, corner & 1 ? max[0] : min[0], corner & 2 ? max[1] : min[1], corner & 4 ? max[2] : min[2], p);
    for (let axis = 0; axis < 3; axis++) {
      lo[axis] = Math.min(lo[axis]!, p[axis]!);
      hi[axis] = Math.max(hi[axis]!, p[axis]!);
    }
  }
  return out;
}

/** Receiver-limited XY, with only depth extended to the standing caster union. Distant/large hardware cannot
 * dilute ship resolution. Whole-texel snapping keeps the footprint stable as the focus moves. */
export function standingFit(toSun: Vec3, standing: StandingShadow, size: number, out: Fit = { matrix: mat4.create(), texel: 1, depthRange: 1 }): Fit {
  const look = sunLook(toSun, LOOK), receiver = sunBounds(look, standing.receiverMin, standing.receiverMax, RECEIVER);
  const caster = sunBounds(look, standing.min, standing.max, CASTER);
  const half = Math.max(receiver.max[0] - receiver.min[0], receiver.max[1] - receiver.min[1]) / 2 + 1;
  const texel = 2 * half / size;
  const cx = Math.round((receiver.min[0] + receiver.max[0]) / 2 / texel) * texel;
  const cy = Math.round((receiver.min[1] + receiver.max[1]) / 2 / texel) * texel;
  const near = -Math.max(receiver.max[2], caster.max[2]) - 50, far = -receiver.min[2] + 1;
  sunProjection(look, cx, cy, half, near, far, out.matrix, PROJECTION);
  out.texel = texel;
  out.depthRange = far - near;
  return out;
}

/** Exact float32 fit equality: a snapped footprint need not redraw until it actually moves. */
export function sameSunFit(a: Fit, b: Fit): boolean {
  return a.matrix.every((value, i) => value === b.matrix[i]);
}

/** An orthographic sun view over `min`–`max` (world AABB): ordinary depth, near 0. */
export function sunFit(toSun: Vec3, min: Vec3, max: Vec3, size: number, snapTo?: Vec3, out: Fit = { matrix: mat4.create(), texel: 1, depthRange: 1 }): Fit {
  const look = sunLook(toSun, LOOK), bounds = sunBounds(look, min, max, RECEIVER), lo = bounds.min, hi = bounds.max;
  const half = Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2 + 1;
  const texel = (2 * half) / size;
  let cx = (lo[0] + hi[0]) / 2, cy = (lo[1] + hi[1]) / 2;
  if (snapTo) {
    // Whole-texel steps, so a map that follows the player keeps its edges still.
    cx = Math.round(cx / texel) * texel;
    cy = Math.round(cy / texel) * texel;
  }
  const near = -hi[2] - 50, far = -lo[2] + 1;
  sunProjection(look, cx, cy, half, near, far, out.matrix, PROJECTION);
  out.texel = texel;
  out.depthRange = far - near;
  return out;
}

export class SunShadows {
  readonly staticMap: GPUTexture;
  /** The moving casters' map: remade when shadow detail changes its size (`setSize`). */
  movingMap: GPUTexture;
  readonly staticView: View;
  readonly movingView: View;
  /** The wider cascades (SUN_CASCADES.layers), a layer each, drawn every frame the moving map is. */
  cascadeMap: GPUTexture;
  readonly cascadeViews: readonly View[];
  staticFit: Fit = { matrix: mat4.create(), texel: 1, depthRange: 1 };
  /** The static fit being made this frame: it becomes `staticFit` (the two swap) where it is drawn. */
  private nextFit: Fit = { matrix: mat4.create(), texel: 1, depthRange: 1 };
  movingFit: Fit = { matrix: mat4.create(), texel: 1, depthRange: 1 };
  cascadeFits: Fit[] = Array.from({ length: SUN_CASCADES.layers }, () => ({ matrix: mat4.create(), texel: 1, depthRange: 1 }));
  /** Binary live static-map availability; never a temporal fade. */
  strength = 1;
  private staticVersion = -1;
  /** The sun the static map was drawn for: a turn of more than STATIC_SUN_TURN draws it again (a ship's cabin turning). */
  private staticSun: Vec3 = [0, 0, 0];
  /** Whether this frame is open space's: the static map is the standing casters' fit, and the wider cascades leave standing hardware to it. */
  inSpace = false;
  private standingVersion = -1;
  /** Where this frame's moving shadows can be seen (the camera's planes, the way they fall, the lowest surface); none off the station. */
  seen: { planes: Float32Array; fall: Vec3; floor: number } | undefined;

  constructor(private readonly device: GPUDevice) {
    this.staticMap = device.createTexture({ label: "sun static shadow", size: [STATIC_SIZE, STATIC_SIZE], format: "depth16unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.movingMap = device.createTexture({ label: "sun dynamic shadow", size: [1024, 1024], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.cascadeMap = device.createTexture({
      label: "sun cascades", size: [this.movingMap.width, this.movingMap.width, SUN_CASCADES.layers], format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    this.staticView = new View(device, "sun static");
    this.movingView = new View(device, "sun dynamic");
    this.cascadeViews = Array.from({ length: SUN_CASCADES.layers }, (_, layer) => new View(device, `sun cascade ${layer + 1}`));
  }

  /** Sizes every moving-caster map; true when remade (every bind group that reads them must be too). */
  setSize(size: number): boolean {
    if (this.movingMap.width === size) return false;
    this.movingMap.destroy();
    this.movingMap = this.device.createTexture({ label: "sun dynamic shadow", size: [size, size], format: "depth32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    this.cascadeMap.destroy();
    this.cascadeMap = this.device.createTexture({
      label: "sun cascades", size: [size, size, SUN_CASCADES.layers], format: "depth32float",
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    return true;
  }

  /**
 * Fits the maps for this frame and writes their views; returns whether the static map is drawn this frame: it
 * refits and is drawn whole only when the static world changed or the sun turned. In open space (`standing` not
 * undefined) it fits receiver XY and the complete standing caster sunward depth, redrawing when that snapped
 * fit or its casters change. No nearest selection, hold or strength transition.
 * `halves` (sunCoverage) are the moving map's and each wider layer's half widths, the last reaching along the sun
 * both ways too. Inside the station the moving casters are those whose shadow can land in the camera's view
 * (`receivers`), swept down to the lowest static surface (kept in `seen` for the figures' tiles). Standing hardware
 * remains in the geometric static fit.
 */
  fit(
    queue: GPUQueue, world: GpuWorld, toSun: Vec3, center: Vec3, halves: readonly number[],
    receivers: Float32Array, standing: StandingShadow | null | undefined,
  ): boolean {
    const forward = vec3.scale(toSun, -1);
    const refCount = world.refCount;
    const orthographic = (fit: Fit, size: number) => ({
      viewProj: fit.matrix, unjittered: fit.matrix, view: mat4.create(), eye: [0, 0, 0] as Vec3, perspective: false, forward,
      size: [size, size] as [number, number], jitter: [0, 0] as [number, number], output: [size, size] as [number, number],
      projection: [0, 0, 0, 0] as [number, number, number, number], refCount, refTriangles: world.refTriangles, cone: true,
    });
    const turned = vec3.dot(toSun, this.staticSun) < STATIC_SUN_TURN;
    let fit: Fit | null = null;
    if (standing === undefined) {
      this.strength = 1;
      if (world.staticMin[0] < Infinity && (this.inSpace || world.staticVersion !== this.staticVersion || turned)) {
        fit = sunFit(toSun, world.staticMin, world.staticMax, STATIC_SIZE, undefined, this.nextFit);
      }
    } else {
      const wasEnabled = this.strength > 0;
      this.strength = standing ? 1 : 0;
      if (standing) {
        const next = standingFit(toSun, standing, STATIC_SIZE, this.nextFit);
        if (!this.inSpace || !wasEnabled || standing.version !== this.standingVersion ||
            world.staticVersion !== this.staticVersion || !sameSunFit(next, this.staticFit)) fit = next;
        this.standingVersion = standing.version;
      }
    }
    this.inSpace = standing !== undefined;
    const staticDirty = fit !== null;
    if (fit) {
      this.nextFit = this.staticFit;
      this.staticFit = fit;
      this.staticVersion = world.staticVersion;
      this.staticSun[0] = toSun[0]; this.staticSun[1] = toSun[1]; this.staticSun[2] = toSun[2];
      // Both faces of every static caster: a cone test would drop a single skin's back-facing clusters (the cabin's
      // ceiling and canopy, seen from inside) and let the sun through them.
      this.staticView.write(queue, { ...orthographic(this.staticFit, STATIC_SIZE), subset: this.inSpace ? 5 : 1, cone: false });
    }
    const c = center, size = this.movingMap.width, reach = halves[halves.length - 1]!;
    sunCascade(toSun, c, halves[0]!, size, reach, this.movingFit);
    const { staticMin: low, staticMax: high } = world;
    const inside = c[0] >= low[0] && c[0] <= high[0] && c[2] >= low[2] && c[2] <= high[2] && c[1] >= low[1] && c[1] <= high[1];
    this.seen = inside ? { planes: receivers, fall: forward, floor: low[1] } : undefined;
    this.movingView.write(queue, { ...orthographic(this.movingFit, size), subset: 2, receivers: this.seen });
    const cascadeSize = this.cascadeMap.width;
    for (let layer = 0; layer < SUN_CASCADES.layers; layer++) {
      const fit = sunCascade(toSun, c, halves[layer + 1]!, cascadeSize, reach, this.cascadeFits[layer]);
      this.cascadeViews[layer]!.write(queue, { ...orthographic(fit, cascadeSize), subset: 6, receivers: this.seen });
    }
    return staticDirty;
  }
}
