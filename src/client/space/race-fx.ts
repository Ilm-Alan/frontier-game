// Race gates and quest course rings: each a glowing tube (the `space-beacon` pack's `gate-ring`), so a ring reads as a
// hoop from any side, with nothing round it. An idle course shows only its start beacon's lamp, never a ring.
import type { Sprite } from "../../engine/forward";
import type { MeshHandle } from "../../engine/world";
import type { Placement, SpaceInstance } from "../../engine/space";
import { lookRotation, rightOf, upOf, type Vec3 } from "../../shared/flight";
import type { Gate } from "../../shared/race";
import { SPACE_MODELS } from "../../shared/space";
import type { SceneContext } from "../scenes/context";
import type { MiningView } from "./mining-fx";
import type { GateLook } from "./race";
import { ringAxes } from "./ring-light";

/**
 * Every gate is the course's gold, the finish green: one hue per role, so the order reads by strength alone. The due
 * gate is the most saturated; each preview behind it pales toward white (`PALE`, by `GateLook.ahead`). A ring's glow
 * is its tone at `LIGHT` × its look's strength, in display terms; its paint is black, so the mesh's own glow never shows.
 */
const TONE = { GATE: [1, 0.6, 0.2], FINISH: [0.42, 1, 0.34], BEACON: [0.42, 1, 0.34] } as const;
const PALE = [0, 0.45, 0.7] as const;
const LIGHT = 2.4;
/**
 * A start beacon's lamp, the size of its mast's lens (m), never held to a size on screen: seen as you come near, too small
 * to show from afar, where the map and the place markers find the course. Its slow swell (s), its core's and its halo's
 * share of the light, and the halo's size.
 */
const BEACON = { size: 1.6, swell: 2.6, coreGain: 1, halo: 3, haloGain: 0.08 } as const;
/**
 * The due gate flown through does not vanish: its ring dims and dithers out over `seconds`, easing, swelling `grow` of
 * its radius. The chase camera is still short of the gate then, the ring at the screen's edge or past it, so this is
 * seen out of the corner of the eye.
 */
const PASS = { seconds: 0.4, grow: 0.15, slots: 4 } as const;
/**
 * Where the pilot looks, the preview that becomes due flares in its own colour: up to `gain` more light, easing out
 * over `seconds`, while a ping leaves it, a second ring swelling `grow` of its radius at `ping` of its light.
 */
const IGNITE = { seconds: 0.5, gain: 0.6, grow: 0.25, ping: 0.4 } as const;

/** A placed ring: its instances (the root's meshes) and the placement they share, rescaled in place. */
interface Ring { items: SpaceInstance[]; at: Placement }
/** A gate's ring and ping, how far ahead it was drawn (`ahead`) on draw `seen`, and when it last became due (`lit`, s). */
interface Glyph { ring: Ring; ping: Ring; ahead: number; seen: number; lit: number }
interface Burst { gate: Gate | null; tone: readonly [number, number, number]; start: number; ring: Ring | null }
type LampSprite = Sprite & { color: [number, number, number, number] };

interface RaceFx {
  draw(view: MiningView, gates: readonly Gate[], looks: readonly (GateLook | null)[]): void;
  /** The due gate (`look`) was just flown through: it fades out over the next frames' draws. */
  pass(gate: Gate, look: GateLook): void;
  /** Each course's independent activation buoy, never a timed gate. */
  beacons(view: MiningView, starts: readonly Gate[]): void;
  /** Holds the beacons' clock for matched stills; omit seconds to resume. */
  rings(seconds?: number): void;
  /** Hides every ring, as the helm is left. */
  hide(): void;
  dispose(): void;
}

function extent(out: Vec3, direction: Vec3, size: number) {
  out[0] = direction[0] * size; out[1] = direction[1] * size; out[2] = direction[2] * size;
}

/** `tone` taken `white` of the way to white. */
function pale(out: [number, number, number], tone: readonly [number, number, number], white: number) {
  for (let k = 0; k < 3; k++) out[k] = tone[k]! + (1 - tone[k]!) * white;
  return out;
}

export function createRaceFx(ctx: SceneContext): RaceFx {
  const { space, world } = ctx.renderer;
  const glyphs = new Map<Gate, Glyph>();
  let time = 0, held: number | undefined, frame = 0, disposed = false;
  let meshes: readonly MeshHandle[] | null = null;
  void ctx.pack(SPACE_MODELS.beacon.pack).then(pack => {
    if (!disposed) meshes = pack.handle.roots.get(SPACE_MODELS.beacon.ring) ?? [];
  });

  /** `ring`'s placement at `gate`: its centre, the torus's axis (+y) along the gate's normal, its radius. */
  function pose(at: Placement, gate: Gate): Placement {
    at.position = gate.position; at.rotation = lookRotation(ringAxes(gate).u, gate.normal); at.scale = gate.radius;
    return at;
  }
  /** A ring at `gate`, hidden: its paint black, so its glow alone is what it shows. */
  function placeRing(gate: Gate): Ring {
    const at = pose({ position: gate.position, rotation: [0, 0, 0, 1] }, gate);
    const items = meshes!.flatMap(mesh => space.placeCopies(mesh, at, { castsShadow: false }));
    for (const { instance } of items) {
      instance.paint.fill(0);
      world.setVisible(instance, false);
    }
    return { items, at };
  }
  /** Shows `ring` at `scale` of its gate's radius, glowing `tone` × `gain`, `cover` of it drawn. */
  function show(ring: Ring, radius: number, scale: number, tone: readonly [number, number, number], gain: number, cover: number) {
    if (ring.at.scale !== radius * scale) {
      ring.at.scale = radius * scale;
      for (const item of ring.items) space.move(item, ring.at);
    }
    for (const { instance } of ring.items) {
      for (let k = 0; k < 3; k++) instance.glow[k] = tone[k]! * gain;
      world.touch(instance);
      world.setCover(instance, cover);
      world.setVisible(instance, true);
    }
  }
  function hideRing(ring: Ring) {
    for (const { instance } of ring.items) world.setVisible(instance, false);
  }

  /** Each activation buoy's lamp and halo. */
  const lamps = new WeakMap<Gate, [LampSprite, LampSprite]>();
  const bursts: Burst[] = Array.from({ length: PASS.slots }, () => ({ gate: null, tone: TONE.GATE, start: 0, ring: null }));
  const tone: [number, number, number] = [0, 0, 0];

  return {
    rings(seconds) { held = seconds; },
    pass(gate, look) {
      if (!meshes) return;
      let slot = bursts[0]!;
      for (const b of bursts) if (!b.gate || b.start < slot.start) { slot = b; if (!b.gate) break; }
      if (slot.ring) for (const item of slot.ring.items) space.move(item, pose(slot.ring.at, gate));
      else slot.ring = placeRing(gate);
      slot.gate = gate; slot.tone = look.role === "FINISH" ? TONE.FINISH : TONE.GATE; slot.start = time;
    },
    beacons(view, starts) {
      const forward = ctx.renderer.forward;
      time += view.seconds;
      const now = held ?? time, right = rightOf(view.rotation), up = upOf(view.rotation);
      for (const gate of starts) {
        let lamp = lamps.get(gate);
        if (!lamp) {
          const disc = (): LampSprite => ({ center: [0, 0, 0], right: [0, 0, 0], up: [0, 0, 0], color: [0, 0, 0, 1], shape: "disc", blend: "add", softness: 1 });
          lamp = [disc(), disc()];
          lamps.set(gate, lamp);
        }
        // The start beacon's mast lens is exactly at the activation point (ring-light.ts beaconPose).
        const at = space.local(gate.position);
        const swell = 0.8 + 0.2 * Math.sin((now / BEACON.swell) * Math.PI * 2);
        for (const [k, s] of lamp.entries()) {
          s.center[0] = at[0]; s.center[1] = at[1]; s.center[2] = at[2];
          const size = k ? BEACON.size * BEACON.halo : BEACON.size;
          extent(s.right, right, size); extent(s.up, up, size);
          const gain = LIGHT * swell * (k ? BEACON.haloGain : BEACON.coreGain);
          s.color[0] = TONE.BEACON[0] * gain; s.color[1] = TONE.BEACON[1] * gain; s.color[2] = TONE.BEACON[2] * gain;
          forward.add(s);
        }
      }
    },
    draw(_view, gates, looks) {
      frame++;
      if (meshes) for (let i = 0; i < gates.length; i++) {
        const gate = gates[i]!, look = looks[i];
        if (!look) continue;
        let glyph = glyphs.get(gate);
        if (!glyph) {
          glyph = { ring: placeRing(gate), ping: placeRing(gate), ahead: 0, seen: 0, lit: -Infinity };
          glyphs.set(gate, glyph);
        }
        if (look.ahead === 0 && glyph.seen === frame - 1 && glyph.ahead > 0) glyph.lit = time;
        glyph.ahead = look.ahead; glyph.seen = frame;
        const left = look.ahead === 0 ? 1 - Math.min(1, (time - glyph.lit) / IGNITE.seconds) : 0, flare = left * left;
        const gain = LIGHT * look.strength * (1 + IGNITE.gain * flare);
        pale(tone, look.role === "FINISH" ? TONE.FINISH : TONE.GATE, PALE[look.ahead]);
        show(glyph.ring, gate.radius, 1, tone, gain, 1);
        if (flare > 0) show(glyph.ping, gate.radius, 1 + IGNITE.grow * (1 - flare), tone, gain * IGNITE.ping, flare);
        else hideRing(glyph.ping);
      }
      for (const glyph of glyphs.values()) if (glyph.seen !== frame) { hideRing(glyph.ring); hideRing(glyph.ping); }
      for (const b of bursts) {
        const gate = b.gate;
        if (!gate || !b.ring) continue;
        const t = (time - b.start) / PASS.seconds;
        if (t >= 1) { hideRing(b.ring); b.gate = null; continue; }
        const fade = (1 - t) * (1 - t);
        show(b.ring, gate.radius, 1 + PASS.grow * (1 - fade), b.tone, LIGHT * fade, fade);
      }
    },
    hide() {
      for (const glyph of glyphs.values()) { hideRing(glyph.ring); hideRing(glyph.ping); }
      for (const b of bursts) { if (b.ring) hideRing(b.ring); b.gate = null; }
    },
    dispose() {
      disposed = true;
      for (const glyph of glyphs.values()) for (const item of [...glyph.ring.items, ...glyph.ping.items]) space.remove(item);
      for (const b of bursts) if (b.ring) for (const item of b.ring.items) space.remove(item);
      glyphs.clear();
    },
  };
}
