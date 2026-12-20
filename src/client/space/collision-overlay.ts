// Developer-only X-ray wire view of the same narrow-phase world used by the pilot.
// Camera-relative doubles avoid astronomical float32/floating-origin drift; no GPU residents or render loop of its own.
import { rotate, type Collider, type FlightWorld, type Quat, type Vec3 } from "../../shared/flight";
import type { StarSystem } from "../../shared/space";
import { currentDisplay } from "../input/display";

export interface CollisionOverlayOptions { enabled?: boolean; bounds?: boolean; reach?: number }
export interface CollisionOverlayState {
  enabled: boolean; bounds: boolean; reach: number; drawn: number; spheres: number; boxes: number; ellipsoids: number;
  broad: number; segments: number; capped: boolean; at: number;
}
const LIMIT = 256, STEPS = 48;
const COLORS = { SPHERE: "#79ff97", BOX: "#53e2ff", ELLIPSOID: "#f6a0ff", SLIDE: "#aeb8c5", BOUND: "#ffc65c" };
const DASH = [6, 5] as const, SOLID: number[] = [];

export class CollisionOverlay {
  readonly state: CollisionOverlayState = {
    enabled: true, bounds: false, reach: 1200, drawn: 0, spheres: 0, boxes: 0, ellipsoids: 0,
    broad: 0, segments: 0, capped: false, at: 0,
  };
  private readonly canvas = document.createElement("canvas");
  private readonly brush: CanvasRenderingContext2D;
  private readonly circle = new Float64Array((STEPS + 1) * 2);
  private readonly vertices = new Float64Array(24 * 3);
  /** DASH in this frame's CSS px. */
  private readonly dash: number[] = [...DASH];
  private readonly point: Vec3 = [0, 0, 0];
  private readonly center: Vec3 = [0, 0, 0];
  private readonly eye: Vec3 = [0, 0, 0];
  private readonly inverse: Quat = [0, 0, 0, 1];
  private width = 0;
  private height = 0;
  private focal = 1;
  private near = 0.3;
  private tanX = 1;
  private tanY = 1;
  private readonly visit = (solid: Collider) => {
    const radius = solid.kind === "SPHERE" ? solid.radius : Math.hypot(...solid.half);
    if (!this.visible(solid.center, radius)) return;
    if (this.state.drawn >= LIMIT) { this.state.capped = true; return; }
    this.brush.strokeStyle = solid.response === "SLIDE" ? COLORS.SLIDE : COLORS[solid.kind];
    this.brush.beginPath();
    const before = this.state.segments;
    if (solid.kind === "BOX") this.box(solid);
    else this.round(solid.center, solid.kind === "SPHERE" ? solid.radius : solid.half, solid.kind === "ELLIPSOID" ? solid.orientation : undefined);
    this.brush.stroke();
    if (this.state.segments === before) return;
    this.state.drawn++;
    if (solid.kind === "BOX") this.state.boxes++;
    else if (solid.kind === "ELLIPSOID") this.state.ellipsoids++;
    else this.state.spheres++;
  };

  constructor(private readonly surface: HTMLCanvasElement, private readonly world: FlightWorld, private readonly system: StarSystem) {
    this.canvas.dataset.collisionOverlay = "";
    this.canvas.style.cssText = "position:fixed;pointer-events:none;z-index:20;";
    this.brush = this.canvas.getContext("2d")!;
    for (let i = 0; i <= STEPS; i++) {
      this.circle[i * 2] = Math.cos(i * Math.PI * 2 / STEPS);
      this.circle[i * 2 + 1] = Math.sin(i * Math.PI * 2 / STEPS);
    }
    document.body.append(this.canvas);
  }

  configure(options: CollisionOverlayOptions): void {
    if (options.bounds !== undefined) this.state.bounds = options.bounds;
    if (options.reach !== undefined && Number.isFinite(options.reach)) this.state.reach = Math.max(100, Math.min(3000, options.reach));
  }

  hide(): void { this.canvas.hidden = true; }
  dispose(): void { this.canvas.remove(); }

  draw(eye: Vec3, rotation: Quat, fovY: number, near: number, at: number): void {
    const rect = this.surface.getBoundingClientRect();
    this.width = rect.width; this.height = rect.height;
    if (!this.width || !this.height) { this.hide(); return; }
    this.canvas.hidden = false;
    this.canvas.style.left = `${rect.left}px`; this.canvas.style.top = `${rect.top}px`;
    this.canvas.style.width = `${rect.width}px`; this.canvas.style.height = `${rect.height}px`;
    // Device resolution, at most two device px per CSS px at 100% zoom, and strokes as wide at any browser zoom: drawn
    // in CSS px, `point` of which make a CSS px at 100%.
    const { density } = currentDisplay(), point = density / devicePixelRatio, ratio = Math.min(2, density) / point;
    const width = Math.round(rect.width * ratio), height = Math.round(rect.height * ratio);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    this.brush.setTransform(width / rect.width, 0, 0, height / rect.height, 0, 0);
    this.brush.clearRect(0, 0, rect.width, rect.height);
    this.brush.lineWidth = 1.25 * point;
    this.dash[0] = DASH[0] * point; this.dash[1] = DASH[1] * point;
    this.brush.setLineDash(SOLID);
    this.near = near; this.tanY = Math.tan(fovY / 2); this.tanX = this.tanY * rect.width / rect.height;
    this.focal = rect.height / (2 * this.tanY);
    this.inverse[0] = -rotation[0]; this.inverse[1] = -rotation[1]; this.inverse[2] = -rotation[2]; this.inverse[3] = rotation[3];
    for (let k = 0; k < 3; k++) this.eye[k] = eye[k]!;
    this.state.drawn = this.state.spheres = this.state.boxes = this.state.ellipsoids = this.state.broad = this.state.segments = 0;
    this.state.capped = false; this.state.at = at;
    this.world.colliders(this.eye, this.state.reach, this.visit);
    if (this.state.bounds) {
      this.brush.strokeStyle = COLORS.BOUND;
      this.brush.setLineDash(this.dash);
      this.brush.beginPath();
      for (const structure of this.system.structures) this.bound(structure.position, structure.radius);
      for (const site of this.system.sites) this.bound(site.position, site.fieldRadius);
      this.brush.stroke();
    }
  }

  private visible(center: Vec3, radius: number): boolean {
    for (let k = 0; k < 3; k++) this.center[k] = center[k]! - this.eye[k]!;
    if (Math.hypot(...this.center) - radius > this.state.reach) return false;
    rotate(this.inverse, this.center, this.center);
    const [x, y, depth] = this.center;
    return depth + radius >= this.near
      && Math.abs(x) <= depth * this.tanX + radius * Math.hypot(1, this.tanX)
      && Math.abs(y) <= depth * this.tanY + radius * Math.hypot(1, this.tanY);
  }

  private bound(center: Vec3, radius: number): void {
    if (radius <= 0 || !this.visible(center, radius)) return;
    this.state.broad++;
    this.round(center, radius);
  }

  /** Model-local vertex to view coordinates, subtracting the eye before any projection. */
  private vertex(index: number, x: number, y: number, z: number, center: Vec3, orientation?: Quat): void {
    this.point[0] = x; this.point[1] = y; this.point[2] = z;
    if (orientation) rotate(orientation, this.point, this.point);
    for (let k = 0; k < 3; k++) this.point[k] = this.point[k]! + (center[k]! - this.eye[k]!);
    rotate(this.inverse, this.point, this.point);
    this.vertices[index * 3] = this.point[0]; this.vertices[index * 3 + 1] = this.point[1]; this.vertices[index * 3 + 2] = this.point[2];
  }

  private edge(a: number, b: number): void {
    const v = this.vertices;
    let ax = v[a * 3]!, ay = v[a * 3 + 1]!, az = v[a * 3 + 2]!;
    let bx = v[b * 3]!, by = v[b * 3 + 1]!, bz = v[b * 3 + 2]!;
    if (az < this.near && bz < this.near) return;
    if (az < this.near) {
      const t = (this.near - az) / (bz - az);
      ax += (bx - ax) * t; ay += (by - ay) * t; az = this.near;
    } else if (bz < this.near) {
      const t = (this.near - bz) / (az - bz);
      bx += (ax - bx) * t; by += (ay - by) * t; bz = this.near;
    }
    // Flight cameras look along local +Z, with local +X pointing left on screen.
    ax = this.width / 2 - ax * this.focal / az; ay = this.height / 2 - ay * this.focal / az;
    bx = this.width / 2 - bx * this.focal / bz; by = this.height / 2 - by * this.focal / bz;
    if ((ax < 0 && bx < 0) || (ax > this.width && bx > this.width) || (ay < 0 && by < 0) || (ay > this.height && by > this.height)) return;
    this.brush.moveTo(ax, ay); this.brush.lineTo(bx, by); this.state.segments++;
  }

  private round(center: Vec3, half: number | Vec3, orientation?: Quat): void {
    const hx = typeof half === "number" ? half : half[0], hy = typeof half === "number" ? half : half[1], hz = typeof half === "number" ? half : half[2];
    // Three oriented great ellipses describe the narrow-phase surface, never its bounding box.
    for (let plane = 0; plane < 3; plane++) for (let i = 0; i <= STEPS; i++) {
      const a = this.circle[i * 2]!, b = this.circle[i * 2 + 1]!;
      this.vertex(i % 2, plane === 0 ? 0 : hx * a, plane === 1 ? 0 : hy * (plane === 0 ? a : b), plane === 2 ? 0 : hz * b, center, orientation);
      if (i) this.edge((i - 1) % 2, i % 2);
    }
  }

  private box(solid: Extract<Collider, { kind: "BOX" }>): void {
    const h = solid.half, bevel = Math.max(0, Math.min(solid.bevel ?? 0, ...h));
    if (!bevel) {
      for (let corner = 0; corner < 8; corner++) this.vertex(corner, (corner & 1 ? 1 : -1) * h[0], (corner & 2 ? 1 : -1) * h[1], (corner & 4 ? 1 : -1) * h[2], solid.center, solid.orientation);
      for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) if (!(corner & (1 << axis))) this.edge(corner, corner | (1 << axis));
      return;
    }
    // The flight solver's 24-vertex chamfer: face rectangles, bevel strips and corner triangles.
    for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) {
      this.vertex(corner * 3 + axis,
        (corner & 1 ? 1 : -1) * (h[0] - (axis === 0 ? 0 : bevel)),
        (corner & 2 ? 1 : -1) * (h[1] - (axis === 1 ? 0 : bevel)),
        (corner & 4 ? 1 : -1) * (h[2] - (axis === 2 ? 0 : bevel)), solid.center, solid.orientation);
    }
    for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) {
      this.edge(corner * 3 + axis, corner * 3 + (axis + 1) % 3);
      for (let along = 0; along < 3; along++) if (axis !== along && !(corner & (1 << along))) this.edge(corner * 3 + axis, (corner | (1 << along)) * 3 + axis);
    }
  }
}
