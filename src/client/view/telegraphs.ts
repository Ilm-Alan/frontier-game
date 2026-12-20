// Painted ground under a machine's windup on the engine: the shape it will hit, filled faintly
// from the first frame and filling from the machine out to the edge as the windup runs, with a bright leading edge that
// reaches the outline the moment the hit lands. Painted in the machine's stance toward you, as its nameplate is (the
// HUD's meaning colours: terracotta hostile, lemon neutral), a flat fill whose edge brightens softly inward and
// feathers out, never a hard line or a hatch. It is painted the same whether or not the attack can be interrupted: the
// cast bar's colour says that. Metres throughout.
//
// Each live tell paints its shape into its own canvas every frame (in the shape's frame, metres, so every band keeps
// its width), uploads it as an fx layer and lays it on the floor as one blended sprite, depth-tested so walls and
// actors still hide it. On open ground it is laid over the ground's own triangles (drape.ts): a flat quad there cut
// into the high side of a slope and floated off its low side.
import type { Vec3 } from "../../engine/math";
import { linearColor } from "../../shared/look";
import type { GroundWorld } from "../../shared/ground";
import type { ActionId, Cast, Entity, Telegraph } from "../../shared/protocol";
import type { ActorAnchors, ViewContext } from "./context";
import { layOnGround } from "./drape";

const TELL = {
  /** The HUD's meaning colours: hostile, neutral and the cyan of the captain's own ground. */
  hostile: "#D65A46", neutral: "#C8E64A", chalk: "#F0E6D2", own: "#6FD6DC",
  /** The paint's opacity: the whole shape, the part filled so far, and the leading edge. */
  underlay: 0.22, fill: 0.5, front: 0.9,
  /**
 * The soft edge: `rim` metres deep inside the outline, brightening in `steps` bands to `edge` more opacity at the
 * outline; `feather` metres of it fading out past it.
 */
  rim: 0.5, steps: 6, edge: 0.55, feather: 0.12,
  /** The leading edge's half-width. */
  frontWidth: 0.07,
  /** A captain's instant ability shows its ground this long (ms), the leading edge racing out and the paint fading in the last part. */
  flashMs: 380,
  /** The placement reticle breathes between these fills, this many times a second. */
  reticleFill: [0.55, 0.9], reticleHertz: 1.2,
  /** Lifts the ground above the floor's own decals. */
  lift: 0.03,
} as const;
/** How far past the shape's edge the quad reaches: its feather and a little air. */
const MARGIN = TELL.feather + 0.05;
/** Canvases (fx layers) for tells at once: more machines than this winding up together is past any fight's size. */
const LAYERS = 8;
const SIZE = 512;

/** A linear colour, × `k`, as a CSS colour (canvases are sRGB). */
function css(linear: readonly [number, number, number], alpha: number, k = 1): string {
  const encode = (c: number) => {
    const v = Math.min(1, Math.max(0, c * k));
    return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  };
  return `rgba(${encode(linear[0])}, ${encode(linear[1])}, ${encode(linear[2])}, ${alpha})`;
}
type Rgb = readonly [number, number, number];
const CHALK = linearColor(TELL.chalk);
/** Each stance's paint, and its leading edge: the paint lightened toward chalk. */
const PAINTS = Object.fromEntries((["hostile", "neutral", "own"] as const).map(key => {
  const paint = linearColor(TELL[key]);
  return [key, { paint, front: paint.map((c, i) => c + (CHALK[i]! - c) * 0.45) as unknown as Rgb }];
})) as unknown as Readonly<Record<"hostile" | "neutral" | "own", { paint: Rgb; front: Rgb }>>;

interface Layer {
  name: string;
  canvas: HTMLCanvasElement;
  paint: CanvasRenderingContext2D;
  sprite: {
    center: Vec3; right: Vec3; up: Vec3; color: [number, number, number, number];
    shape: "texture" | "drape"; blend: "alpha"; texture: string; uv: [number, number, number, number];
    drape: { positions: Float32Array; vertices: number };
  };
}

interface Tell {
  /** The cast it shows; null for the placement reticle. */
  actionId: ActionId | null;
  shape: Telegraph;
  /** performance.now ms. */
  start: number;
  end: number;
  layer: Layer;
  /** The quad in the shape's frame: x across, z forward from the origin (metres). */
  minX: number; maxX: number; minZ: number; maxZ: number;
  outline: Path2D;
  /** The stance's paint and leading edge. */
  paint: Rgb;
  front: Rgb;
  /** An instant's brief flash: its paint fades through the last of it. */
  flash: boolean;
}

export interface Telegraphs {
  /** A windup began (`cast`), or ended (null): an enemy's attack, or a captain's ability with an area (an instant's flashes at once). */
  telegraph(id: string, cast: Cast | null, serverNow: number): void;
  /** The ground a captain is placing an ability on (null: none), drawn as the shape will lie, breathing until it is cast. */
  reticle(shape: Telegraph | null): void;
  /** Paints and queues every live tell; `now` is performance.now, `visible` false hides them (at the helm). */
  update(now: number, visible: boolean): void;
  clear(): void;
  /** Dev only (`window.frontierFx.hold(true)`): every tell stands where it is, through its windup's end, for a still. */
  hold(on: boolean): void;
  /** Dev only: the furthest live tell's progress, 0–1 (0 with none). */
  progress(): number;
}

/** The shape's outline in its own frame (canvas user space is metres: x across, y forward). */
function outlineOf(shape: Telegraph): Path2D {
  const path = new Path2D();
  if (shape.kind === "LINE") {
    // A bar from the origin with a round tip.
    const r = shape.width / 2, tip = shape.length - r;
    path.moveTo(-r, 0);
    path.lineTo(r, 0);
    path.lineTo(r, tip);
    path.arc(0, tip, r, 0, Math.PI);
    path.closePath();
  } else if (shape.kind === "CONE") {
    // A circular sector about forward.
    const half = shape.arcDegrees * Math.PI / 360;
    if (half >= Math.PI) path.arc(0, 0, shape.radius, 0, Math.PI * 2);
    else {
      path.moveTo(0, 0);
      path.arc(0, 0, shape.radius, Math.PI / 2 - half, Math.PI / 2 + half);
      path.closePath();
    }
  } else path.arc(0, 0, shape.radius, 0, Math.PI * 2);
  return path;
}

export function createTelegraphs(ctx: ViewContext, actors: ActorAnchors & { entity(id: string): Entity | undefined }, ground: () => GroundWorld | null): Telegraphs {
  const tells = new Map<string, Tell>();
  const free: Layer[] = Array.from({ length: LAYERS }, (_, i) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const name = `telegraph:${i}`;
    return {
      name, canvas, paint: canvas.getContext("2d")!,
      sprite: {
        center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [1, 1, 1, 1], shape: "texture", blend: "alpha", texture: name, uv: [0, 0, 1, 1],
        drape: { positions: new Float32Array(0), vertices: 0 },
      },
    };
  });
  const feet: Vec3 = [0, 0, 0];
  let warned = false;
  /** The held clock (dev stills), or null. */
  let frozen: number | null = null;
  /** The placement reticle's tell, while a captain is placing an ability. */
  let reticle: Tell | null = null;

  function end(id: string) {
    const tell = tells.get(id);
    if (!tell) return;
    free.push(tell.layer);
    tells.delete(id);
  }

  /** A tell for `shape` on `layer`, painted as `stance`, over performance.now `start`–`end`. */
  function tellOf(actionId: ActionId | null, shape: Telegraph, layer: Layer, stance: keyof typeof PAINTS, start: number, end: number, flash = false): Tell {
    // A sector up to a half-turn lies ahead of its origin; the rest of a cone, and a circle, reach all round.
    const half = shape.kind === "CONE" ? shape.arcDegrees * Math.PI / 360 : Math.PI;
    const across = shape.kind === "LINE" ? shape.width / 2 : shape.radius * (half < Math.PI / 2 ? Math.sin(half) : 1);
    const [minZ, maxZ] = shape.kind === "LINE" ? [0, shape.length] : [half <= Math.PI / 2 ? 0 : -shape.radius, shape.radius];
    return {
      actionId, shape, layer, outline: outlineOf(shape), ...PAINTS[stance], flash,
      minX: -across - MARGIN, maxX: across + MARGIN, minZ: minZ - MARGIN, maxZ: maxZ + MARGIN,
      start, end,
    };
  }
  function layerFor(who: string): Layer | undefined {
    const layer = free.pop();
    if (!layer && !warned) console.warn(`telegraphs: more than ${LAYERS} windups at once; ${who}'s is not painted`);
    if (!layer) warned = true;
    return layer;
  }

  function start(id: string, cast: Cast | null, serverNow: number) {
    if (cast && tells.get(id)?.actionId === cast.actionId) return;
    if (frozen !== null) return;
    end(id);
    const entity = actors.entity(id);
    const shape = cast?.shape;
    if (!cast || !shape || !entity) return;
    // A captain's instant ability has no windup: its ground flashes as it lands.
    const flash = cast.endAt <= cast.startAt;
    if (!flash && cast.endAt <= serverNow) return;
    const layer = layerFor(id);
    if (!layer) return;
    const now = performance.now();
    tells.set(id, tellOf(cast.actionId, shape, layer, entity.kind === "PLAYER" ? "own" : entity.hostile ? "hostile" : "neutral",
      flash ? now : now + cast.startAt - serverNow, flash ? now + TELL.flashMs : now + cast.endAt - serverNow, flash));
  }
  function setReticle(shape: Telegraph | null) {
    if (!shape) {
      if (reticle) free.push(reticle.layer);
      reticle = null;
      return;
    }
    const layer = reticle?.layer ?? layerFor("the placement reticle");
    if (layer) reticle = tellOf(null, shape, layer, "own", 0, 0);
  }

  /** `path` stroked in `bands` widening bands up to `width` metres, building to `alpha` where they all overlap. */
  function soft(paint: CanvasRenderingContext2D, path: Path2D, width: number, bands: number, color: Rgb, alpha: number) {
    paint.strokeStyle = css(color, 1 - (1 - alpha) ** (1 / bands));
    for (let k = 0; k < bands; k++) {
      paint.lineWidth = width * (bands - k) / bands;
      paint.stroke(path);
    }
  }

  function paintTell(tell: Tell, progress: number) {
    const { paint, canvas } = tell.layer, { shape } = tell;
    const sx = SIZE / (tell.maxX - tell.minX), sz = SIZE / (tell.maxZ - tell.minZ);
    paint.setTransform(1, 0, 0, 1, 0, 0);
    paint.clearRect(0, 0, SIZE, SIZE);
    // User space in metres: x across to the right, forward up the canvas.
    paint.setTransform(sx, 0, 0, -sz, -tell.minX * sx, tell.maxZ * sz);
    const reach = shape.kind === "LINE" ? shape.length : shape.radius;
    const everything = new Path2D();
    everything.rect(tell.minX, tell.minZ, tell.maxX - tell.minX, tell.maxZ - tell.minZ);
    paint.save();
    paint.clip(tell.outline);
    paint.fillStyle = css(tell.paint, TELL.underlay);
    paint.fill(everything);
    if (progress > 0) {
      // The fill: the ground nearer the machine than `progress` of its reach, along a line or out from the origin,
      // laid over the underlay so the two show `fill` together.
      const filled = new Path2D();
      if (shape.kind === "LINE") filled.rect(tell.minX, tell.minZ, tell.maxX - tell.minX, progress * reach - tell.minZ);
      else filled.arc(0, 0, progress * reach, 0, Math.PI * 2);
      paint.fillStyle = css(tell.paint, (TELL.fill - TELL.underlay) / (1 - TELL.underlay));
      paint.fill(filled);
    }
    // The soft edge: the paint deepening toward the outline.
    soft(paint, tell.outline, TELL.rim * 2, TELL.steps, tell.paint, TELL.edge);
    if (progress > 0.001) {
      // The leading edge, racing to the outline as the hit lands: a bright line in a soft glow.
      const front = new Path2D();
      if (shape.kind === "LINE") {
        front.moveTo(tell.minX, progress * reach);
        front.lineTo(tell.maxX, progress * reach);
      } else front.arc(0, 0, progress * reach, 0, Math.PI * 2);
      soft(paint, front, TELL.frontWidth * 5, 3, tell.front, TELL.front * 0.5);
      paint.lineWidth = TELL.frontWidth * 2;
      paint.strokeStyle = css(tell.front, TELL.front);
      paint.stroke(front);
    }
    paint.restore();
    // Outside the edge: the paint feathering out.
    const outside = new Path2D(everything);
    outside.addPath(tell.outline);
    paint.save();
    paint.clip(outside, "evenodd");
    soft(paint, tell.outline, TELL.feather * 2, 3, tell.paint, TELL.edge * 0.6);
    paint.restore();
    ctx.renderer.fx.upload(tell.layer.name, canvas);
    // Uploads queue their mip passes on the array's pending list; drained each time, as nothing else awaits it.
    void ctx.renderer.fx.ready();
  }

  function place(tell: Tell) {
    const { sprite } = tell.layer, { origin, yaw } = tell.shape;
    // The shape's frame on the floor: +x across (cos yaw, 0, −sin yaw), +z forward (sin yaw, 0, cos yaw).
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const halfX = (tell.maxX - tell.minX) / 2, halfZ = (tell.maxZ - tell.minZ) / 2;
    const midX = (tell.maxX + tell.minX) / 2, midZ = (tell.maxZ + tell.minZ) / 2;
    sprite.center[0] = origin[0] + c * midX + s * midZ;
    sprite.center[1] = origin[1] + TELL.lift;
    sprite.center[2] = origin[2] - s * midX + c * midZ;
    sprite.right[0] = c * halfX; sprite.right[1] = 0; sprite.right[2] = -s * halfX;
    sprite.up[0] = s * halfZ; sprite.up[1] = 0; sprite.up[2] = c * halfZ;
    layOnGround(sprite, ground(), origin, TELL.lift);
  }

  return {
    telegraph: start,
    reticle: setReticle,
    update(wall, visible) {
      const now = frozen ?? wall;
      for (const [id, tell] of tells) {
        if (!actors.entity(id) || now >= tell.end) {
          end(id);
          continue;
        }
        if (!visible || !actors.anchor(id, "feet", feet)) continue;
        const progress = Math.max(0, Math.min(1, (now - tell.start) / Math.max(1, tell.end - tell.start)));
        paintTell(tell, progress);
        place(tell);
        // An instant's flash fades through its last part; a windup stays whole until it lands.
        tell.layer.sprite.color[3] = tell.flash ? Math.min(1, (1 - progress) / 0.45) : 1;
        ctx.renderer.forward.add(tell.layer.sprite);
      }
      if (reticle && visible) {
        const [low, high] = TELL.reticleFill, breath = 0.5 + 0.5 * Math.sin(wall / 1000 * TELL.reticleHertz * 2 * Math.PI);
        paintTell(reticle, low + (high - low) * breath);
        place(reticle);
        reticle.layer.sprite.color[3] = 1;
        ctx.renderer.forward.add(reticle.layer.sprite);
      }
    },
    clear() {
      for (const id of [...tells.keys()]) end(id);
      setReticle(null);
    },
    hold(on) {
      frozen = on ? performance.now() : null;
    },
    progress() {
      let furthest = 0;
      const now = frozen ?? performance.now();
      for (const tell of tells.values()) furthest = Math.max(furthest, (now - tell.start) / Math.max(1, tell.end - tell.start));
      return Math.min(1, furthest);
    },
  };
}
