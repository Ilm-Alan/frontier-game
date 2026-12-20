// Fighting at the helm (Combat, Fight): the shard decides every hit; space/index.ts flies each bolt it
// reports to its target and hands the landing here. This keeps the enemies and ships a bolt flies to, answers
// landings with localized shield ripples, and answers the fight's events with explosions and sounds.
// It keeps the Shields gauge and incoming attack warnings; aboard, only the gauge's frame shows. Enemies wear the shared
// helm markers' nameplates, and only the target has corners (target-hud.ts). A kill's loot
// floats where it died as pickups (mining-fx.ts draws them, index.ts takes the scoop).
import { CONTENT, SHIP_STOCK } from "../../shared/content";
import { hullBound, hullRayHit, hullReach, hullSupport, type Hull } from "../../shared/enemy-hull";
import type { Defense } from "../../shared/fight";
import { dot, forwardOf, rightOf, sub, upOf, type Quat, type Vec3 } from "../../shared/flight";
import { spaceAttackContains } from "../../shared/space-attacks";
import { SIGNATURE_WINDUP } from "../audio";
import type { ServerEvents, SpaceSession } from "../../shared/protocol";
import type { Replica } from "../net/replica";
import type { SceneContext } from "../scenes/context";
import { defenseGauge } from "./fight";
import { createFightFx, type BodyShape, type CraftPose } from "./fight-fx";
import { createFightHud, type ExitCue } from "./fight-hud";
import type { MiningFx, MiningView } from "./mining-fx";
import { createSignatureFx, volumesExit, type OwnShip } from "./signature-fx";
import type { SpaceAttack, SpaceVolume } from "../../shared/protocol/space";

/** A ship as the frame places it: the own one predicted, the rest replicated. */
interface PlacedShip { id: string; hull: string; position: Vec3; orientation: Quat }
/** A bolt as combat sees it landing: whether it is a missile and whether your ship fired it. */
interface CombatBolt { key: string; missile: boolean; own: boolean }
/** A missile's or a kill's fire (linear RGB, for mining-fx's spark). */
const BLAST: Vec3 = [1.6, 0.6, 0.2];
/** A hit at a target (your bolt on an enemy or another ship) is quieter than one on your own ship, and another
 * ship's bolt landing quieter still. */
const TARGET_DB = -6, OTHER_DB = -4;
/** A missile's landing: a burst this many metres across. */
const MISSILE_BURST = 1.6;

/** An enemy's shape at its pose this frame: its hull (shared/enemy-hull.ts). */
function hullShape(hull: Hull, position: Vec3, orientation: Quat): BodyShape {
  return { position, orientation, bound: hullBound(hull),
    reach: toward => hullReach(hull, position, orientation, toward), support: axis => hullSupport(hull, orientation, axis),
    rayHit: (eye, direction, least) => hullRayHit(hull, position, orientation, eye, direction, least) };
}
/** A ship's shape: the sphere of its hull's radius. */
function sphereShape(radius: number, position: Vec3, orientation: Quat): BodyShape {
  const sphere: Hull = [radius, radius, radius];
  return { position, orientation, bound: radius, reach: () => radius, support: () => radius,
    rayHit: (eye, direction, least) => hullRayHit(sphere, position, orientation, eye, direction, least) };
}

export interface Combat {
  /**
   * A new session's snapshot: the ship's Shields and fight start from it, and from then on only the shard's messages
   * change them; taking or leaving the helm only changes `show`. The ship's frame is named for whoever looks at it,
   * with their level: their own ship or one they are a guest aboard.
   */
  enter(session: SpaceSession, selfName: string | null, level?: number): void;
  /** The captain reached `level`: the frame shows it. */
  levelled(level: number): void;
  exit(): void;
  /** The helm's fight HUD, or aboard (walking the cabin) the ship's frame alone. */
  show(where: "HELM" | "ABOARD" | null): void;
  /** Places this frame's bodies: call before any bolt flies. */
  place(serverNow: number, ships: readonly PlacedShip[]): void;
  /** Where enemy or ship `id` is this frame, and its shape; null when it is not here. */
  bodyAt(id: string): BodyShape | null;
  /** A bolt reached body or ship `id` at `point`: its localized shield ripple (a missile's burst too). */
  landed(bolt: CombatBolt, id: string, point: Vec3): void;
  /** A `space_bolt` from `shipId`: its range if an enemy fired it, else null. */
  enemyBolt(shipId: string): number | null;
  /** Draws the struck shields, and at the helm the incoming attack warnings. */
  draw(view: MiningView): void;
  /** The ship's frame, once each drawn frame by the view on screen (the helm or the cabin): its Shields and Deep Space exposure. */
  frame(deepSpace: boolean): void;
  message(op: string, d: unknown): boolean;
}

export function createCombat(ctx: SceneContext, deps: { replica: Replica; miningFx: MiningFx; impact(k: number): void; selectSelf(): void }): Combat {
  const fx = createFightFx(ctx, at);
  const hud = createFightHud(ctx.layer, deps.selectSelf);
  const signatures = createSignatureFx(ctx);
  let shown = false, aboard = false, alive = true, serverTime = 0;
  let incoming: SpaceAttack | null = null, incomingName = "", incomingCaster = "", incomingCount = 0;
  /** How far the charge has built of the furthest-built volume the own ship is inside; 0 when inside none. */
  let danger = 0;
  /**
   * Every volume yet to discharge this frame (the first `liveCount`), and the own ship's way out of all it is inside:
   * the point its centre must reach and how far that is (0: inside none), laid out on screen as `exitCue`.
   */
  const liveVolumes: SpaceVolume[] = [];
  let liveCount = 0, exitMetres = 0;
  const exitPoint: Vec3 = [0, 0, 0], exitWay: Vec3 = [0, 0, 0], axis: Vec3 = [0, 0, 0];
  const exitCue: ExitCue = { across: 0, lift: 0, ahead: 0, metres: 0 };
  /** The own ship's sphere as the server judges it, this frame. */
  const ownShip: OwnShip = { position: [0, 0, 0], radius: 0 };
  /** The cast each caster was last heard winding up (its `startedAt`). */
  const heard = new Map<string, number>();
  hud.show(null);
  let session: SpaceSession | null = null;
  /** The captain's own name, which the frame wears aboard any ship. */
  let ownName = "";
  let defense: Defense | null = null;
  const maxDefense = { ...SHIP_STOCK.defense };
  /** This frame's enemies, by entity id. */
  const bodies = new Map<string, BodyShape>();
  let ships: readonly PlacedShip[] = [];
  /** Where each enemy was last seen (its kill may come after it leaves). */
  const lastAt = new Map<string, { position: Vec3; enemyId: string }>();

  /** This frame's ship shapes, made as asked for. */
  const shipShapes = new Map<string, BodyShape>();
  function at(id: string): BodyShape | null {
    const body = bodies.get(id) ?? shipShapes.get(id);
    if (body) return body;
    const s = ships.find(p => p.id === id);
    if (!s) return null;
    const shape = sphereShape(CONTENT.ships[s.hull]?.radius ?? 6, s.position, s.orientation);
    shipShapes.set(id, shape);
    return shape;
  }

  /** Forgets the session's fight: its enemies, casts and effects. */
  function clear() {
    session = null;
    bodies.clear();
    lastAt.clear();
    signatures.clear();
    heard.clear();
    incoming = null;
    fx.clear();
  }

  return {
    enter(next, name, level) {
      clear();
      session = next;
      alive = next.state.derelict === null;
      ownName = name ?? "";
      hud.identity(ownName, level);
      defense = { ...next.defense };
      maxDefense.shields = next.maxShields;
    },
    levelled(level) {
      hud.identity(ownName, level);
    },
    exit() {
      clear();
      shown = aboard = false;
      hud.show(null);
    },
    show(where) {
      shown = where === "HELM" && !!session;
      aboard = where === "ABOARD" && !!session;
      hud.show(shown ? "HELM" : aboard ? "ABOARD" : null);
      if (!shown) { signatures.clear(); hud.incoming(null, "", 0, serverTime); }
    },
    place(serverNow, placed) {
      ships = placed;
      serverTime = serverNow;
      danger = 0;
      liveCount = 0;
      const own = session ? placed.find(s => s.id === session!.ship.id) : undefined;
      const ownRadius = own ? CONTENT.ships[own.hull]?.radius ?? 6 : 0;
      if (own) {
        ownShip.position[0] = own.position[0]; ownShip.position[1] = own.position[1]; ownShip.position[2] = own.position[2];
        ownShip.radius = ownRadius;
      }
      signatures.begin(own ? ownShip : null);
      incoming = null;
      incomingName = "";
      incomingCaster = "";
      incomingCount = 0;
      bodies.clear();
      shipShapes.clear();
      const crafts: CraftPose[] = [];
      for (const e of deps.replica.entities.values()) {
        const look = e.kind === "SPACE_ENEMY" ? e.spaceEnemy : undefined;
        if (!look) continue;
        const m = deps.replica.motionAt(e.id, serverNow) ?? e.motion;
        const position = [...m.position] as Vec3, orientation = [...m.orientation] as Quat;
        if (!e.derelict) bodies.set(e.id, hullShape(CONTENT.spaceEnemies[look.enemyId]?.hull ?? [4, 4, 4], position, orientation));
        const attack = look.attack;
        if (shown && alive && !e.derelict && attack && serverNow >= attack.startedAt && serverNow < attack.endsAt) {
          signatures.set(e.id, attack, hullBound(CONTENT.spaceEnemies[look.enemyId]?.hull ?? [4, 4, 4]), position);
          if (serverNow < attack.resolvesAt) {
            const late = (serverNow - attack.startedAt) / 1000;
            // Heard once per cast, from its caster, conformed so the rise peaks at the first discharge.
            if (heard.get(e.id) !== attack.startedAt) {
              heard.set(e.id, attack.startedAt);
              ctx.audio.windup(SIGNATURE_WINDUP[attack.kind], (attack.volumes[0]!.resolvesAt - attack.startedAt) / 1000 - late, late,
                { at: position, key: `signature:${e.id}`, why: `signature ${look.enemyId}` });
            }
            // Inside a volume yet to discharge, as the server will judge it: the screen's edge says so.
            for (const volume of attack.volumes) {
              if (serverNow >= volume.resolvesAt) continue;
              liveVolumes[liveCount++] = volume;
              if (own && spaceAttackContains(volume, own.position, ownRadius))
                danger = Math.max(danger, 0.05, Math.min(1, late * 1000 / Math.max(1, volume.resolvesAt - attack.startedAt)));
            }
          }
          if (attack.targetId === session?.ship.id) {
            incomingCount++;
            // The next unresolved cast takes priority over the brief tail of a previous discharge.
            if (!incoming || (incoming.resolvesAt <= serverNow && attack.resolvesAt > serverNow) ||
                ((incoming.resolvesAt > serverNow) === (attack.resolvesAt > serverNow) && attack.resolvesAt < incoming.resolvesAt)) {
              incoming = attack;
              incomingCaster = e.id;
              incomingName = CONTENT.spaceEnemies[look.enemyId]?.signatures.find(signature => signature.kind === attack.kind)?.name ?? "";
            }
          }
        }
        lastAt.set(e.id, { position, enemyId: look.enemyId });
        crafts.push({ id: e.id, root: CONTENT.spaceEnemies[look.enemyId]?.model ?? `enemy:${look.enemyId}`, position, orientation,
          derelict: !!e.derelict });
      }
      fx.set(crafts);
      signatures.end();
      exitMetres = own && shown && alive ? volumesExit(liveVolumes, liveCount, own.position, ownRadius, exitPoint) : 0;
    },
    bodyAt: at,
    landed(bolt, id, point) {
      if (bolt.missile) deps.miningFx.burst(point, MISSILE_BURST, BLAST, `${bolt.key}:missile`);
      const where = bodies.get(id) ?? ships.find(s => s.id === id);
      if (!where) return;
      fx.struck(id, point, `${bolt.key}:shield`);
      // Heard where it lands; the own ship's shield hit stays in the head (TAKEN).
      if (id === session?.ship.id) ctx.audio.cue("ship_shield_hit", { when: 0, why: id });
      else ctx.audio.cue("ship_shield_hit", { at: point, gainDb: TARGET_DB + (bolt.own ? 0 : OTHER_DB), when: 0, why: id });
    },
    enemyBolt(shipId) {
      const e = deps.replica.entities.get(shipId);
      const def = e?.spaceEnemy ? CONTENT.spaceEnemies[e.spaceEnemy.enemyId] : undefined;
      return def ? def.guns.range : null;
    },
    draw(view) {
      fx.draw(view);
      if (!shown) return;
      signatures.draw(view, serverTime, exitMetres > 0 ? exitPoint : null);
      hud.incoming(incoming, incomingName, incomingCount, serverTime);
      if (alive && exitMetres > 0) {
        sub(exitPoint, ownShip.position, exitWay);
        exitCue.across = dot(exitWay, rightOf(view.rotation, axis));
        exitCue.lift = dot(exitWay, upOf(view.rotation, axis));
        exitCue.ahead = dot(exitWay, forwardOf(view.rotation, axis)) / Math.max(1e-6, Math.hypot(exitWay[0], exitWay[1], exitWay[2]));
        exitCue.metres = exitMetres;
        hud.danger(danger, exitCue);
      } else hud.danger(alive ? danger : null, null);
    },
    frame(deepSpace) {
      if (!shown && !aboard) return;
      hud.centred(ctx.settings.centredFrames);
      hud.update(defense ? defenseGauge(defense, maxDefense) : null, deepSpace);
    },
    message(op, d) {
      if (!session) return false;
      switch (op) {
        case "ship_state": {
          const state = d as ServerEvents["ship_state"];
          if (state.shipId === session.ship.id) alive = state.derelict === null;
          return false;
        }
        case "ship_defense":
          defense = { shields: (d as ServerEvents["ship_defense"]).shields };
          maxDefense.shields = (d as ServerEvents["ship_defense"]).maxShields;
          return true;
        case "ship_hit": {
          const hit = d as ServerEvents["ship_hit"];
          if (hit.shipId !== session.ship.id) return true;
          if (hit.damage > 0) hud.struck();
          return true;
        }
        case "enemy_killed": {
          const kill = d as ServerEvents["enemy_killed"];
          signatures.remove(kill.id);
          heard.delete(kill.id);
          ctx.audio.stop(`signature:${kill.id}`);
          if (incomingCaster === kill.id) {
            incoming = null;
            hud.incoming(null, "", 0, serverTime);
          }
          const where = lastAt.get(kill.id);
          if (where) {
            const radius = hullBound(CONTENT.spaceEnemies[kill.enemyId]?.hull ?? [4, 4, 4]);
            deps.miningFx.burst(where.position, radius * 1.6, BLAST, `enemy_killed:${kill.id}:burst`);
            deps.miningFx.spark(where.position, BLAST, `enemy_killed:${kill.id}:spark`);
            ctx.audio.cue("enemy_explode", { at: where.position, why: kill.id });
          }
          return true;
        }
        // Its recap panel is the ground HUD's, aboard and at the helm alike (hud/chrome.ts ShipLossPanel).
        case "ship_destroyed": {
          alive = false;
          signatures.clear();
          incoming = null;
          hud.incoming(null, "", 0, serverTime);
          deps.impact(1);
          ctx.audio.cue("enemy_explode", { why: "destroyed" });
          return true;
        }
        default:
          return false;
      }
    },
  };
}
