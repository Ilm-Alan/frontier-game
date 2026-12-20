// The shot tools' hooks on the ground view (`window.frontierDev.ground`): a fixed camera, crowds and a lineup of suited
// people drawn through the game's actors, the passers-by held at a time, the camera's trace, where actors and objective
// gems anchor, a point's screen position and the captain's own beam-in replayed. Dev builds only: the game hands over
// what the hooks read (DevGame) and none of this is in a release bundle.
import { CONTENT } from "../../shared/content";
import type { Entity, Vec3 } from "../../shared/protocol";
import { randomColours, type SuitColours } from "../../shared/suit";
import type { ObjectiveMarker } from "../hud/objectives";
import type { GroundView } from "../view/ground";
import { objectiveLift } from "../view/markers";

/** What the ground hooks read of the game; the ground view and scene are null until the ground first loads. */
export interface DevGame {
  ground(): GroundView | null;
  /** The ground scene's camera trace (`cam-path`): starts a fresh one, or stops it; what it recorded. */
  trace(on: boolean): readonly unknown[];
  /** The captain's ship ride as the cabin draws it (motion captures of the beam-in). */
  travel(): unknown;
  markers(): readonly ObjectiveMarker[];
  selfId(): string | null;
  /** Sends a game op as the client would (scenarios: `decor_place`, `pet_pet`); false when offline or transferring. */
  send(op: string, d: unknown): boolean;
}
/** A figure of the lineup: its name, suit colours and weapon in hand. */
export interface LineupFigure { name: string; colours: SuitColours; weapon: { itemId: string; typeId: string } | null }

/** Runners go round at the run's speed, facing along their circle. */
const CROWD_SPEED = 6;

/** Installs `window.frontierDev.ground` and `.send`; returns their removal. */
export function installGroundHooks(game: DevGame): () => void {
  let crowd: { members: { entity: Entity; angle: number; radius: number; running: boolean }[]; at: Vec3 } | null = null;
  let lineup: string[] = [];
  let frame = 0, last = 0;

  /** Every crowd member walked on and posed each frame, the runners round their circles. */
  function step(now: number) {
    const ground = game.ground();
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    if (!crowd || !ground) return void (frame = 0);
    const { members, at } = crowd;
    for (const member of members) {
      const { entity, radius, running } = member, motion = entity.motion;
      if (running) {
        member.angle += (CROWD_SPEED / radius) * dt;
        const a = member.angle, heading = a + Math.PI / 2;
        motion.position[0] = at[0] + Math.sin(a) * radius;
        motion.position[2] = at[2] + Math.cos(a) * radius;
        motion.velocity[0] = Math.sin(heading) * CROWD_SPEED;
        motion.velocity[2] = Math.cos(heading) * CROWD_SPEED;
        motion.orientation[1] = Math.sin(heading / 2);
        motion.orientation[3] = Math.cos(heading / 2);
      }
      ground.updateActor(entity.id, motion, dt);
    }
    frame = requestAnimationFrame(step);
  }

  const person = (id: string, name: string, level: number, colours: SuitColours, weapon: LineupFigure["weapon"], at: Vec3, yaw: number): Entity => ({
    id, kind: "PLAYER", name, asOf: 0, level, colours, ...weapon ? { weapon } : {},
    motion: {
      position: [...at], velocity: [0, 0, 0], orientation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)],
      acceleration: [0, 0, 0], angularVelocity: [0, 0, 0], locomotion: "GROUNDED",
    },
  });

  window.frontierDev!.ground = {
    travel: () => game.travel(),
    /** The local player's actor id (motion captures crop to it). */
    self: () => game.selfId(),
    /** A fixed camera instead of the boom; null hands it back. */
    camera: (pose: { eye: Vec3; target: Vec3 } | null) => game.ground()?.devCamera(pose),
    /**
     * `count` people of the game's actors, suit colours and weapons round `at`: rings with alternating runners, or
     * `hub`, all standing within nine metres. Zero sends them away.
     */
    crowd(count: number, at: Vec3, layout: "rings" | "hub" = "rings") {
      const ground = game.ground();
      if (!ground) return;
      for (const member of crowd?.members ?? []) ground.removeActor(member.entity.id);
      crowd = null;
      cancelAnimationFrame(frame);
      frame = last = 0;
      if (!count) return;
      const weapons = Object.values(CONTENT.items).filter(item => item.kind === "WEAPON");
      // The compact hub keeps a large standing crowd on the same floor; rings retain their wider moving stress case.
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      let ring = 0, slot = 0;
      crowd = { at: [...at], members: Array.from({ length: count }, (_, i) => {
        let radius: number, angle: number;
        if (layout === "hub") {
          radius = 9 * Math.sqrt((i + 0.5) / count);
          angle = i * goldenAngle;
        } else {
          radius = 3 + ring * 2.5;
          const places = Math.floor((2 * Math.PI * radius) / 2);
          angle = (slot / places) * 2 * Math.PI + ring * 0.3;
          if (++slot === places) { ring++; slot = 0; }
        }
        const weapon = weapons[i % weapons.length]!;
        const colours = randomColours(((seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647)((i + 1) * 48271));
        const entity = person(`crowd-${i}`, `Crowd ${i + 1}`, 1 + (i % 5), colours, { itemId: weapon.id, typeId: weapon.type },
          [at[0] + Math.sin(angle) * radius, at[1], at[2] + Math.cos(angle) * radius], angle);
        ground.setActor(entity);
        return { entity, angle, radius, running: layout === "rings" && i % 2 === 1 };
      }) };
      frame = requestAnimationFrame(step);
    },
    crowdStats: () => {
      const ground = game.ground();
      return ground ? { ...ground.actorStats(), crowd: crowd?.members.length ?? 0 } : null;
    },
    /**
     * The `suits` scenario: `figures` standing in a row across `at`, each facing `yaw` (radians, 0 toward +z), 1.3 m
     * apart, the first on the left as seen from behind; an empty row sends them away.
     */
    lineup(at: Vec3, yaw: number, figures: readonly LineupFigure[]) {
      const ground = game.ground();
      if (!ground) return;
      for (const id of lineup) ground.removeActor(id);
      lineup = figures.map((figure, i) => {
        const across = ((figures.length - 1) / 2 - i) * 1.3;
        const entity = person(`lineup-${i}`, figure.name, 1, figure.colours, figure.weapon,
          [at[0] + Math.cos(yaw) * across, at[1], at[2] - Math.sin(yaw) * across], yaw);
        ground.setActor(entity);
        return entity.id;
      });
    },
    /** The passers-by outside the windows (shared/window-dressing.ts) held at a server time (ms); null resumes. */
    traffic: (serverMs: number | null) => game.ground()?.devTraffic(serverMs),
    trace: (on: boolean) => game.trace(on),
    // The sync probes' ground truth: each drawn actor's anchors, and the objective gems' world anchors.
    anchors: () => game.ground()?.actorAnchors() ?? [],
    markers: () => game.markers().map(marker => ({
      id: marker.id, kind: marker.kind, tracked: marker.tracked,
      anchor: [marker.position[0], marker.position[1] + objectiveLift(marker), marker.position[2]],
    })),
    // Where a world point draws, in CSS px (null off screen): scenarios point the mouse at people and things.
    project: (at: Vec3) => {
      const out = { x: 0, y: 0 };
      return game.ground()?.project(at, out) ? out : null;
    },
    /** In build mode, the placed piece a CSS pixel is visibly on (view/ground.ts pieceOn), by placement id; null on none. */
    pieceAt: (x: number, y: number) => {
      const ground = game.ground(), ray = ground?.ray(x, y);
      return ray ? ground!.pieceOn(ray) : null;
    },
    /** The captain's own arrival replayed as a beam-down shows it. */
    arrive: () => {
      const self = game.selfId(), ground = game.ground();
      if (!self || !ground) return;
      ground.beamed(self, false);
      ground.arrive(self);
    },
  };
  window.frontierDev!.send = (op, d) => game.send(op, d);
  return () => {
    cancelAnimationFrame(frame);
    delete window.frontierDev!.ground;
    delete window.frontierDev!.send;
  };
}
