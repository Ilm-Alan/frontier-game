// A charged attack's warned volumes, painted so a pilot reads at a glance where the edge is, whether they are in it,
// which way is out and how long is left, as plainly as a ground telegraph. Each volume is a sphere or a corridor,
// judged against the ship's sphere (shared/space-attacks.ts): drawn grown by the own ship's radius, its edge is
// exactly the one the ship's centre must clear. The engine draws it (the "volume" sprite, engine/volume.ts): a
// hard-edged shell with a lattice, a line where it cuts the scene, a fill growing from its source to the edge as its
// discharge nears, then the discharge filling exactly it. Inside one, a door on its shell marks the nearest way out.
// The charge gathers on the caster as it flies. Volumes never move once cast.
import type { Sprite } from "../../engine/forward";
import { add, cross, dot, length, normalize, rightOf, scale, sub, upOf, type Vec3 } from "../../shared/flight";
import { linearColor } from "../../shared/look";
import type { SpaceAttack, SpaceVolume } from "../../shared/protocol/space";
import { spaceAttackContains } from "../../shared/space-attacks";
import type { SceneContext } from "../scenes/context";
import type { MiningView } from "./mining-fx";

type Color = [number, number, number, number];
/** The ground telegraphs' hostile paint (view/telegraphs.ts), in display terms. */
const PAINT = linearColor("#D65A46");
/** The door's radius in the own ship's radii: a ring the ship goes through. */
const DOOR_SHIPS = 2.5;

interface Painted { sprite: Sprite; color: Color; shape: Vec3; uv: [number, number, number, number]; beam: Sprite; beamColor: Color }
interface Warning {
  attack: SpaceAttack;
  /** Where the caster is this frame: its charge follows it. */
  caster: Vec3;
  /** The caster hull's bound: its charge's size. */
  radius: number;
  volumes: Painted[];
  charge: Sprite; halo: Sprite; sparks: Sprite[];
  chargeColor: Color; haloColor: Color;
  seen: number;
}

/** The ship's own sphere as the server judges it (shared/space-attacks.ts), or null when no ship is flown. */
export interface OwnShip { position: Vec3; radius: number }

/** Ways out tried besides each volume's own nearest: the axes and the diagonals, so a way out of overlapping volumes is found. */
const WAYS: readonly Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  ...[-1, 1].flatMap(x => [-1, 1].flatMap(y => [-1, 1].map(z => normalize([x, y, z]))))];
const near: Vec3 = [0, 0, 0], away: Vec3 = [0, 0, 0], at: Vec3 = [0, 0, 0], rel: Vec3 = [0, 0, 0], axis: Vec3 = [0, 0, 0];
const radial: Vec3 = [0, 0, 0];

/** The point of `volume`'s axis (a sphere's centre) nearest `point`, into `near`; the axis's unit and length into `axis` and the return. */
function nearest(volume: SpaceVolume, point: Vec3): number {
  if (volume.shape === "SPHERE") {
    near[0] = volume.center[0]; near[1] = volume.center[1]; near[2] = volume.center[2];
    axis[0] = 0; axis[1] = 1; axis[2] = 0;
    return 0;
  }
  const span = length(sub(volume.to, volume.from, axis));
  scale(axis, 1 / Math.max(span, 1e-6), axis);
  add(volume.from, scale(axis, Math.max(0, Math.min(span, dot(sub(point, volume.from, near), axis))), near), near);
  return span;
}
/** Metres along unit `way` from `point`, inside the sphere of `r` round `c`, to where it leaves it. */
function leaveSphere(c: readonly number[], r: number, point: Vec3, way: Vec3): number {
  sub(point, c, rel);
  const b = dot(rel, way), h = b * b - dot(rel, rel) + r * r;
  return h < 0 ? 0 : -b + Math.sqrt(h);
}
/** Metres along unit `way` from `point` (inside `volume` grown by `grow`) to where it leaves it (convex: its parts' farthest). */
function leave(volume: SpaceVolume, point: Vec3, way: Vec3, grow: number): number {
  const r = volume.radius + grow;
  if (volume.shape === "SPHERE") return leaveSphere(volume.center, r, point, way);
  let out = Math.max(leaveSphere(volume.from, r, point, way), leaveSphere(volume.to, r, point, way));
  const len = nearest(volume, point), dw = dot(way, axis), ow = dot(sub(point, volume.from, rel), axis);
  const dp = sub(way, scale(axis, dw, away), away), op = sub(rel, scale(axis, ow, near), near);
  const qa = dot(dp, dp), qb = dot(op, dp), h = qb * qb - qa * (dot(op, op) - r * r);
  if (qa > 1e-9 && h > 0) {
    let t = (-qb + Math.sqrt(h)) / qa;
    if (Math.abs(dw) > 1e-9) t = Math.min(t, Math.max(-ow / dw, (len - ow) / dw));
    out = Math.max(out, t);
  }
  return out;
}
/** Metres along unit `way` from `position` to the first point clear of all `count` of `volumes`. */
function clearAlong(volumes: readonly SpaceVolume[], count: number, position: Vec3, way: Vec3, grow: number): number {
  let t = 0;
  for (let pass = 0; pass < 16; pass++) {
    let moved = false;
    for (let i = 0; i < count; i++) {
      add(position, scale(way, t, at), at);
      if (!spaceAttackContains(volumes[i]!, at, grow)) continue;
      t += leave(volumes[i]!, at, way, grow) + 1e-3;
      moved = true;
    }
    if (!moved) break;
  }
  return t;
}
/**
 * The nearest way out of the `count` first `volumes` a ship of `shipRadius` at `position` is inside, never into
 * another of them: metres to go (0 when clear of all), with `out` set to where its centre is clear. Tried along each
 * volume's own nearest way out (straight off its axis) and along the axes and diagonals.
 */
export function volumesExit(volumes: readonly SpaceVolume[], count: number, position: Vec3, shipRadius: number, out: Vec3): number {
  let best = Infinity;
  for (let i = -count; i < WAYS.length; i++) {
    let way: Vec3;
    if (i < 0) {
      const volume = volumes[i + count]!;
      if (!spaceAttackContains(volume, position, shipRadius)) continue;
      nearest(volume, position);
      const gap = length(sub(position, near, radial));
      // On the axis itself: square to a corridor, or up out of a sphere.
      if (gap > 1e-3) way = scale(radial, 1 / gap, radial);
      else { radial[0] = axis[2]; radial[1] = Math.abs(axis[1]) < 0.9 ? 0 : 1; radial[2] = -axis[0]; way = normalize(radial, radial); }
    } else if (best === Infinity) return 0;
    else way = WAYS[i]!;
    const t = clearAlong(volumes, count, position, way, shipRadius);
    if (t < best) { best = t; add(position, scale(way, t, out), out); }
  }
  return best;
}

/** Effects allocate on a new cast only. */
export function createSignatureFx(ctx: SceneContext) {
  const warnings = new Map<string, Warning>();
  const right: Vec3 = [0, 0, 0], up: Vec3 = [0, 0, 0], toward: Vec3 = [0, 0, 0];
  const side: Vec3 = [0, 0, 0], point: Vec3 = [0, 0, 0], offset: Vec3 = [0, 0, 0];
  /** This frame's way out of the volumes the own ship is in (volumesExit), or null. */
  let exit: Vec3 | null = null;
  const zero: Vec3 = [0, 0, 0];
  let own: OwnShip | null = null;
  let generation = 0;
  const sprite = (color: Color, shape: Sprite["shape"] = "disc", blend: Sprite["blend"] = "add", softness = 0.8): Sprite => ({
    center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color, shape, blend, softness,
  });
  function build(attack: SpaceAttack, radius: number, caster: Vec3): Warning {
    const chargeColor: Color = [0, 0, 0, 1], haloColor: Color = [0, 0, 0, 1];
    const charge = sprite(chargeColor, "ring");
    charge.param = 0.88;
    return {
      attack, caster: [...caster] as Vec3, radius: Math.max(6, radius),
      volumes: attack.volumes.map(() => {
        const color: Color = [PAINT[0], PAINT[1], PAINT[2], 1], shape: Vec3 = [0, 0, 0], uv: Painted["uv"] = [0, 0, 0, 0];
        const beamColor: Color = [0, 0, 0, 1];
        return { sprite: { center: [0, 0, 0], right: [0, 0, 0], up: shape, color, uv, shape: "volume", blend: "alpha" }, color, shape, uv,
          beam: sprite(beamColor, "rect"), beamColor };
      }),
      charge, halo: sprite(haloColor), sparks: Array.from({ length: 6 }, () => sprite(chargeColor)), chargeColor, haloColor,
      seen: generation,
    };
  }

  /** Queues a camera-facing quad of half-size `size` at a world point. */
  function billboard(sprite: Sprite, at: Vec3, size: number) {
    add(at, offset, sprite.center);
    scale(right, size, sprite.right);
    scale(up, size, sprite.up);
    ctx.renderer.forward.add(sprite);
  }

  /**
   * Paints a sphere (`from` = `to`, its centre) or a corridor (the capsule round `from`–`to`) of `radius`, grown by
   * the own ship's, `progress` (0–1) of the way to its discharge, then `release` (0–1) through the discharge;
   * `pixel` radians a pixel. Yet to discharge, it shows the door where the own ship's way out meets its shell.
   */
  function paint(painted: Painted, volume: SpaceVolume, from: Vec3, to: Vec3, progress: number, release: number, pixel: number) {
    const grow = own?.radius ?? 0, { sprite, shape, uv, color } = painted;
    add(from, offset, sprite.center);
    add(to, offset, sprite.right);
    shape[0] = volume.radius + grow; shape[1] = progress; shape[2] = release > 0 ? 1 - release : 0;
    color[3] = release > 0 ? 1 - release * release : 1;
    uv[0] = pixel;
    sprite.param = 0;
    if (own && exit && release <= 0) {
      uv[1] = exit[0] + offset[0]; uv[2] = exit[1] + offset[1]; uv[3] = exit[2] + offset[2];
      sprite.param = own.radius * DOOR_SHIPS;
    }
    ctx.renderer.forward.add(sprite);
  }

  /** A corridor's discharge: a beam down its axis, inside the volume's flash, facing the eye. */
  function beam(painted: Painted, from: Vec3, to: Vec3, radius: number, view: MiningView, fade: number) {
    sub(to, from, toward);
    add(from, to, point);
    scale(point, 0.5, point);
    cross(toward, sub(view.eye, point, side), side);
    if (length(side) < 1e-5) return;
    const b = painted.beam, c = painted.beamColor;
    c[0] = 1.6 * fade; c[1] = 0.65 * fade; c[2] = 0.75 * fade;
    add(point, offset, b.center);
    scale(normalize(side, side), Math.max(0.6, radius * 0.12) * fade, b.right);
    scale(toward, 0.5, b.up);
    ctx.renderer.forward.add(b);
  }

  return {
    /** A frame's casts begin; `ship`: the own ship's sphere, whose radius every volume is drawn grown by. */
    begin(ship: OwnShip | null) { generation++; own = ship; },
    /** `caster`: where the caster is this frame (its charge follows it); `radius`: its hull's bound. */
    set(id: string, attack: SpaceAttack, radius: number, caster: Vec3) {
      let warning = warnings.get(id);
      if (!warning || warning.attack.startedAt !== attack.startedAt) {
        warning = build(attack, radius, caster);
        warnings.set(id, warning);
      }
      warning.caster[0] = caster[0]; warning.caster[1] = caster[1]; warning.caster[2] = caster[2];
      warning.seen = generation;
    },
    end() {
      for (const [id, warning] of warnings) if (warning.seen !== generation) warnings.delete(id);
    },
    /** `way`: where the own ship's centre is clear of every volume it is in (volumesExit), or null. */
    draw(view: MiningView, serverNow: number, way: Vec3 | null) {
      // A door hard by the eye (behind the ship, under the chase camera) would sweep across the whole view: the arrow
      // alone shows that way.
      exit = way && own && length(sub(way, view.eye, point)) > own.radius * DOOR_SHIPS * 4 ? way : null;
      // local(0) supplies the floating origin without changing the server's fixed warning geometry.
      add(ctx.renderer.space.local(zero), zero, offset);
      rightOf(view.rotation, right);
      upOf(view.rotation, up);
      const pixel = 2 * Math.tan(view.fovY / 2) / Math.max(1, ctx.size().height);
      for (const warning of warnings.values()) {
        const a = warning.attack, releaseMs = Math.max(1, a.endsAt - a.resolvesAt);
        if (serverNow < a.startedAt || serverNow >= a.endsAt) continue;
        for (let i = 0; i < a.volumes.length; i++) {
          const v = a.volumes[i]!, painted = warning.volumes[i]!;
          if (serverNow >= v.resolvesAt + releaseMs) continue;
          const progress = Math.max(0, Math.min(1, (serverNow - a.startedAt) / Math.max(1, v.resolvesAt - a.startedAt)));
          const release = serverNow >= v.resolvesAt ? Math.max(1e-3, (serverNow - v.resolvesAt) / releaseMs) : 0;
          const from = v.shape === "SPHERE" ? v.center : v.from, to = v.shape === "SPHERE" ? v.center : v.to;
          paint(painted, v, from, to, progress, release, pixel);
          if (release > 0 && v.shape === "CORRIDOR") beam(painted, from, to, v.radius, view, 1 - release);
        }
        // The charge gathers round the caster as it flies, until its first volume discharges.
        const first = a.volumes[0]?.resolvesAt ?? a.resolvesAt;
        if (serverNow >= first) continue;
        const progress = Math.max(0, Math.min(1, (serverNow - a.startedAt) / Math.max(1, first - a.startedAt)));
        const strength = 0.55 + progress * 0.45;
        warning.chargeColor[0] = strength * 1.6; warning.chargeColor[1] = strength * 0.3; warning.chargeColor[2] = strength * 0.25;
        warning.haloColor[0] = strength * 0.5; warning.haloColor[1] = strength * 0.07; warning.haloColor[2] = strength * 0.05;
        const size = warning.radius * (1.25 + (1 - progress) * 0.7);
        billboard(warning.halo, warning.caster, size * 1.8);
        billboard(warning.charge, warning.caster, size);
        for (let i = 0; i < warning.sparks.length; i++) {
          const angle = i * Math.PI / 3 + progress * Math.PI * 0.7;
          scale(right, Math.cos(angle) * size, point);
          scale(up, Math.sin(angle) * size, toward);
          add(point, toward, point);
          add(warning.caster, point, point);
          billboard(warning.sparks[i]!, point, Math.max(0.35, warning.radius * 0.09));
        }
      }
    },
    remove(id: string) { warnings.delete(id); },
    clear() { warnings.clear(); },
  };
}
