// Named geography and physical targets own markers; activity volumes never masquerade as objects.
import { CONTENT, type Objective } from "../../shared/content";
import { ENEMY_AGGRO, notice } from "../../shared/enemy-aggro";
import { dot, forwardOf, length, rightOf, sub, upOf, type FlightStats, type Quat, type Vec3 } from "../../shared/flight";
import { hullBound, hullReach, hullSupport } from "../../shared/enemy-hull";
import { MINE, mineableName, rockSolid, SOL_MINEABLES } from "../../shared/mining";
import { bodyStop, SOL, type Body } from "../../shared/space";
import { LOCAL_RANGE } from "../../shared/protocol/entities";
import { REACH } from "../../shared/reach";
import { withinWaypointProximity, type NavigationDestination, type Waypoint, type WaypointActivity } from "../../shared/waypoint";
import { boundaryDistance, withinBoundary, type SpaceBoundary } from "../../shared/space-boundary";
import { regionOf } from "../../shared/deep-space";
import { wantsEnemy, wantsRock } from "../../shared/quests";
import type { Entity } from "../../shared/protocol";
import type { Replica } from "../net/replica";
import { SOL_RACE_GUIDES } from "./race";
import { GLYPH_REACH, type HudMarker, type LabelBox } from "./hud";
import { symbolFor, type SymbolChoice } from "../hud/symbols";
import { levelTone } from "../hud/units";
import { rankMark } from "../hud/marks";
import { viewGauge } from "./fight";
import { helmRange, HELM_HOLD, limit, slack, type Range } from "../visibility";
import { GUNNERY } from "../../shared/gunnery";

export interface NavigationGuide {
  id: string;
  position: Vec3;
  label: string;
  waypointId?: string;
  activityId?: string;
  /** The current watched objective, used to accent eligible physical targets. */
  objective?: Objective;
}
interface MarkerFrame {
  ship: Vec3;
  /** The flown hull's collision size: a world's distance is measured to where it stops this hull (space.ts `bodyStop`). */
  hull: Pick<FlightStats, "radius" | "keel"> | null;
  eye: Vec3;
  rotation: Quat;
  course: NavigationDestination | null;
  target: string | null;
  warpCandidate?: string | null;
  /**
   * A ride into another region (server ms, as `now`): its destination's marker stays hidden until you arrive. The planet
   * ahead keeps its marker only if it was marked as the ride began (`marked`), fading it out over the ride's first half.
   */
  warpingInto?: { anchorId: string; startedAt: number; arrivesAt: number; marked: boolean } | null;
  quests: readonly NavigationGuide[];
  discovered: ReadonlySet<string>;
  /**
   * The ship is flown by hand, so the shard charts every place it enters on its next tick (a ride charts none): a place
   * the ship is inside reads as known at once, never "Undiscovered" for the moment before the shard says so.
   */
  charting?: boolean;
  broken: ReadonlySet<string>;
  /** Normalized authoritative mineable health; unseen intact nodes start full. */
  rockHealth: ReadonlyMap<string, number>;
  /** Scene-owned proximity history; forced course/quest markers do not extend ordinary range. In range is targetable, drawn or not. */
  visible: Set<string>;
  /** Scene-owned: the rocks with a plate, each with its opacity and whether it holds a slot; `at` the `now` last stepped. */
  rockPlates: { at: number; rocks: Map<string, RockPlate> };
  ships: readonly { id: string; position: Vec3; entity: Entity & { ship: NonNullable<Entity["ship"]> } }[];
  /** Your own ship's entity id: an enemy whose `engaged` names it is fighting you. */
  ownShip: string | null;
  /** Whether captain `characterId` is in your party. */
  inParty(characterId: string): boolean;
  replica: Replica;
  now: number;
  /** Your level: an enemy's plate shows its level in the colour of the gap to yours. */
  playerLevel: number;
  markerAt(position: readonly number[], reach: LabelBox): { x: number; y: number; onScreen: boolean; angle: number; edgeAim?: { x: number; y: number } };
}
interface ActivityAnchor {
  waypoint: Waypoint;
  activity: WaypointActivity;
}
interface PlaceAnchor {
  id: string;
  position: Vec3;
  area?: Waypoint;
  /** A planet, moon or the sun: always known, marked only as your course or quest guidance, never for being near. */
  body?: Body;
  activities: ActivityAnchor[];
  boundaries: SpaceBoundary[];
}
/**
 * The reach each kind of marker enters at; all keep one hold beyond it (visibility.ts: one rule for plates, bubbles and
 * markers). An enemy fighting you or your party stays marked as far as its bolts are shown (GUNNERY.seen), past the
 * presence range: a threat already on you never drops off the screen.
 */
const PROXIMITY = {
  enemy: helmRange(LOCAL_RANGE.space), fighting: helmRange(GUNNERY.seen), resource: helmRange(MINE.sighted), ship: helmRange(REACH.ship.metres),
} as const;
/**
 * Rocks in view share this many plates, nearest first, those a watched quest wants ahead of the rest; the target stands
 * outside it. Enemies and ships are never capped: a hidden threat is worse than a busy screen, and the presence range
 * already bounds them.
 */
const ROCK_SLOTS = 6;
/** A rock's nearness is weighed by where it lies: × `behind` ^ (its angle off the view's centre / π), so ahead as it is, beside twice, behind four times. */
const AHEAD = { behind: 4 } as const;
/**
 * A rock with a slot keeps it until a rival is nearer by the larger of these. Only ties need it: without it two rocks
 * at the sixth place's edge, swapping every frame, would both hang half faded.
 */
const ROCK_HOLD = { metres: 10, share: 0.1 } as const;
/** Seconds a rock's plate takes to fade in or out as it gains or loses a slot. */
const ROCK_FADE = 0.3;
export interface RockPlate { level: number; slot: boolean }
const positionKey = (position: Vec3) => `${position[0]},${position[1]},${position[2]}`;

/** Static source aliases never hold scene visibility. Area identities win at a shared physical anchor. */
const anchors = new Map<string, PlaceAnchor>();
const aliases = new Map<string, PlaceAnchor>();
const activityAliases = new Map<string, { anchor: PlaceAnchor; activity: WaypointActivity }>();
for (const waypoint of SOL.waypoints.values()) {
  const key = positionKey(waypoint.position), existing = anchors.get(key);
  if (existing) {
    if (waypoint.id < existing.id) { existing.id = waypoint.id; existing.area = waypoint; }
    aliases.set(waypoint.id, existing);
  } else {
    const anchor: PlaceAnchor = { id: waypoint.id, position: waypoint.position, area: waypoint, activities: [],
      boundaries: [] };
    anchors.set(key, anchor);
    aliases.set(waypoint.id, anchor);
  }
}
for (const waypoint of SOL.waypoints.values()) for (const activity of waypoint.activities) {
  if (activity.kind === "COMBAT" || activity.kind === "GATHERING") {
    const anchor = aliases.get(waypoint.id)!;
    activityAliases.set(activity.id, { anchor, activity });
    if (!SOL.waypoints.has(activity.markerId)) aliases.set(activity.markerId, anchor);
    continue;
  }
  const position = activity.kind === "RACE" ? SOL_RACE_GUIDES.get(activity.raceId)!.beacon.position : activity.position;
  const key = positionKey(position);
  let anchor = anchors.get(key);
  // A legacy field marker may borrow its area's ID despite having a distinct physical anchor.
  const id = SOL.waypoints.has(activity.markerId) ? `activity:${waypoint.id}:${activity.id}` : activity.markerId;
  if (!anchor) {
    anchor = { id, position, activities: [], boundaries: [] };
    anchors.set(key, anchor);
  } else if (!anchor.area && id < anchor.id) anchor.id = id;
  anchor.activities.push({ waypoint, activity });
  if (!anchor.area) anchor.boundaries.push({ position: activity.position, radius: activity.radius });
  activityAliases.set(activity.id, { anchor, activity });
  if (!SOL.waypoints.has(activity.markerId)) aliases.set(activity.markerId, anchor);
}
for (const body of SOL.bodies) {
  const anchor: PlaceAnchor = { id: body.id, position: body.position, body, activities: [], boundaries: [] };
  anchors.set(positionKey(body.position), anchor);
  aliases.set(body.id, anchor);
}
const guideAnchor = (guide: NavigationGuide): PlaceAnchor | undefined => {
  const source = guide.activityId ? activityAliases.get(guide.activityId) : undefined;
  if (source) {
    let atMarker = true, atBoundary = true;
    for (let axis = 0; axis < 3; axis++) {
      atMarker &&= guide.position[axis] === source.anchor.position[axis];
      atBoundary &&= guide.position[axis] === source.activity.position[axis];
    }
    if (atMarker || atBoundary) return source.anchor;
  }
  return aliases.get(guide.id) ?? anchors.get(positionKey(guide.position));
};

/** What one frame's pass builds in, kept between frames: nothing here outlives `spaceMarkers`'s return (its markers are copied out). */
const markerScratch = new Map<string, HudMarker>(), retainedScratch = new Set<string>(), partyScratch = new Set<string>();
const objectiveScratch: Objective[] = [], contenderScratch: { id: string; quest: boolean; rank: number; size: number; draw(): void }[] = [];
/** The rock plates' map two frames ago, which this frame's fills in turn: the two swap, so none is allocated. */
let spareRocks = new Map<string, RockPlate>();

export function spaceMarkers(frame: MarkerFrame): HudMarker[] {
  const markers = markerScratch, forward = forwardOf(frame.rotation);
  markers.clear();
  const angleAt = (position: Vec3) => {
    const sight = sub(position, frame.eye), range = length(sight);
    return range > 0 ? Math.acos(Math.max(-1, Math.min(1, dot(sight, forward) / range))) : 0;
  };
  /** What is in range this frame; everything else leaves `visible` once the frame is built. */
  const retained = retainedScratch;
  retained.clear();
  const retain = (id: string, nearby: boolean): boolean => {
    if (nearby) {
      retained.add(id);
      frame.visible.add(id);
    }
    return nearby;
  };
  const nearby = (id: string, position: Vec3, radius: number, range: Range): boolean =>
    retain(id, withinBoundary(frame.ship, position, radius, limit(frame.visible.has(id), range)));
  const selectedAnchor = frame.course ? aliases.get(frame.course.markerId) : undefined;
  const courseId = selectedAnchor?.id ?? frame.course?.markerId;
  const candidateAnchor = frame.warpCandidate ? aliases.get(frame.warpCandidate) : null;
  const add = (id: string, name: string, position: Vec3, kind: HudMarker["kind"], known = true, engagementRange?: number, icon?: SymbolChoice, navigation = false, questRelevant = false, radius = 0, boundaryPosition = position) => {
    const entity = frame.replica.entities.get(id), targeted = id === frame.target;
    // As a ground nameplate: an enemy's bar always, anything else's while hurt, and the target's.
    const shields = (kind === "SHIP" || kind === "HOSTILE") && entity?.defense && !entity.derelict ? viewGauge(entity.defense).share : null;
    const health = kind === "RESOURCE" ? Math.max(0, Math.min(1, frame.rockHealth.get(id) ?? 1)) : null;
    const vital: HudMarker["vital"] = health !== null && (targeted || health < 1) ? { kind: "health", share: health }
      : shields !== null && (targeted || kind === "HOSTILE" || shields < 1) ? { kind: "shields", share: shields } : undefined;
    const existing = markers.get(id);
    if (existing) {
      existing.questRelevant ||= questRelevant;
      existing.vital = vital ?? existing.vital;
      return;
    }
    const range = boundaryDistance(frame.ship, boundaryPosition, radius), course = id === courseId;
    const context = { kind, distance: range, angleFromCentre: angleAt(position), course,
      selected: id === frame.target || course || id === candidateAnchor?.id, targeted: id === frame.target, warpCandidate: id === candidateAnchor?.id,
      questRelevant, engagementRange, navigation };
    const at = frame.markerAt(position, GLYPH_REACH);
    markers.set(id, { id, name: known ? name : "Undiscovered", ...context, ...at, position, known, icon: icon?.mark, role: icon?.role, vital,
      disposition: kind === "HOSTILE" ? entity?.hostile ? "hostile" : "neutral" : undefined,
      tapped: !!entity?.spaceEnemy?.tapped });
  };
  const addAnchor = (anchor: PlaceAnchor) => {
    if (markers.has(anchor.id)) return;
    const { area, body } = anchor;
    if (body) {
      add(anchor.id, body.name, body.position, "BODY", true, undefined, symbolFor("place", body.id), true, false, bodyStop(body, frame.hull));
    } else {
      const first = anchor.activities[0]!, place = area ?? first.waypoint;
      const known = frame.discovered.has(place.id) || !!frame.charting && withinWaypointProximity(place, frame.ship);
      add(anchor.id, area?.name ?? first.activity.name, anchor.position, "WAYPOINT", known, undefined,
        known ? area ? symbolFor("place", area.id) : symbolFor("activity", first.activity.kind) : symbolFor("place", "UNKNOWN"), true, false,
        area?.radius ?? first.activity.radius, area?.position ?? first.activity.position);
    }
    const marker = markers.get(anchor.id)!;
    // Arrived once the distance would read 0m: inside a place, or a hull resting against a world's shell.
    marker.arrived = marker.distance < 0.5;
  };
  for (const anchor of anchors.values()) {
    // A world is no place to come upon: it is marked only as the course (here) or as quest guidance (below).
    if (anchor.body) {
      if (anchor === selectedAnchor) addAnchor(anchor);
      continue;
    }
    const retention = slack(frame.visible.has(anchor.id), HELM_HOLD);
    const local = retain(anchor.id, anchor.area
      ? withinWaypointProximity(anchor.area, frame.ship, retention)
      : anchor.boundaries.some(boundary => withinBoundary(frame.ship, boundary.position, boundary.radius, REACH.place.metres + retention)));
    if (local || anchor === selectedAnchor) {
      addAnchor(anchor);
      if (anchor !== selectedAnchor && !markers.get(anchor.id)!.onScreen) markers.delete(anchor.id);
    }
  }
  if (frame.course && !selectedAnchor) {
    const goal = frame.course, known = !goal.waypointId || frame.discovered.has(goal.waypointId);
    add(goal.markerId, goal.name, goal.position, "WAYPOINT", known, undefined, symbolFor("place", "UNKNOWN"), true);
  }
  const objectives = objectiveScratch;
  objectives.length = 0;
  for (const goal of frame.quests) if (goal.objective) objectives.push(goal.objective);
  const partyShips = partyScratch, up = upOf(frame.rotation);
  partyShips.clear();
  /**
   * Draws an enemy, ship or rock: off the screen only what you act on or what threatens you (`bearing`: enemies
   * fighting you, quest work, party ships) and the target keep a bearing; an ordinary rock, an idle enemy or a
   * stranger's ship shows only while in view. `size`: its radius as drawn, metres; its plate stands over its top as
   * drawn, the projected distance from its centre to its rim above.
   */
  const physical = (id: string, bearing: boolean, size: number, draw: () => void) => {
    draw();
    const marker = markers.get(id)!, p = marker.position;
    if (!marker.onScreen) {
      if (!bearing && id !== frame.target) markers.delete(id);
      return;
    }
    const top = frame.markerAt([p[0] + up[0] * size, p[1] + up[1] * size, p[2] + up[2] * size], GLYPH_REACH);
    marker.extent = top.onScreen ? Math.hypot(top.x - marker.x, top.y - marker.y) : Infinity;
  };
  for (const ship of frame.ships) {
    const party = frame.inParty(ship.entity.ship.ownerId);
    if (party) partyShips.add(ship.id);
    if (!ship.entity.lingering && !ship.entity.derelict && nearby(ship.id, ship.position, 0, PROXIMITY.ship))
      physical(ship.id, party, CONTENT.ships[ship.entity.ship.hull]?.radius ?? 0, () => add(ship.id, ship.entity.ship.ownerName, ship.position, "SHIP"));
  }
  for (const entity of frame.replica.entities.values()) {
    const enemyId = entity.spaceEnemy?.enemyId;
    if (!enemyId || entity.derelict) continue;
    const def = CONTENT.spaceEnemies[enemyId];
    if (!def) continue;
    const motion = frame.replica.motionAt(entity.id, frame.now) ?? entity.motion, position = motion.position;
    const engaged = entity.spaceEnemy!.engaged;
    const fighting = engaged !== null && (engaged === frame.ownShip || partyShips.has(engaged));
    if (!nearby(entity.id, position, hullBound(def.hull), fighting ? PROXIMITY.fighting : PROXIMITY.enemy) && frame.target !== entity.id) continue;
    const bearing = fighting || objectives.some(objective => wantsEnemy(objective, enemyId));
    // Its plate stands over its outline across the view, its larger half, as the target's corners fit it (index.ts targetView).
    const outline = Math.max(hullSupport(def.hull, motion.orientation, up), hullSupport(def.hull, motion.orientation, rightOf(frame.rotation)));
    physical(entity.id, bearing, outline, () => add(entity.id, def.name, position, "HOSTILE", true, notice("space", def.aggroRange ?? ENEMY_AGGRO.space, def.level, frame.playerLevel),
      undefined, false, false, hullReach(def.hull, position, motion.orientation, frame.ship)));
    const marker = markers.get(entity.id);
    if (!marker) continue;
    if (fighting) marker.fighting = true;
    // Its plate reads as a ground nameplate does: the level in the colour of its gap to yours, and an elite or boss one's star.
    if (entity.level !== undefined) {
      marker.level = entity.level;
      marker.difficulty = levelTone(frame.playerLevel, entity.level);
    }
    marker.star = rankMark(entity.rank);
  }
  // Rocks in view contend for ROCK_SLOTS plates, the quest's first; the target stands outside the cap. Off the screen
  // only the nearest rock the quest wants keeps a bearing: a field of them is one way to go, not a ring of arrows.
  const plates = frame.rockPlates, step = Math.max(0, frame.now - plates.at) / 1000 / ROCK_FADE;
  const held = plates.rocks, kept = spareRocks;
  kept.clear();
  const contenders = contenderScratch;
  contenders.length = 0;
  plates.at = frame.now;
  let wantedId: string | null = null, wantedSize = 0, wantedDraw = (): void => undefined, wantedAt = Infinity, wantedSeen = false;
  for (const [id, rock] of SOL_MINEABLES) {
    if (frame.broken.has(id)) continue;
    const radius = rockSolid(rock.rock), position = rock.rock.position;
    if (!nearby(id, position, radius, PROXIMITY.resource) && frame.target !== id) continue;
    const draw = () => add(id, mineableName(rock), position, "RESOURCE", true, undefined, symbolFor("contact", "RESOURCE"), false, false, radius);
    if (id === frame.target) {
      physical(id, false, rock.rock.radius, draw);
      kept.set(id, { level: 1, slot: true });
      continue;
    }
    const quest = objectives.some(objective => wantsRock(objective, rock));
    const range = boundaryDistance(frame.ship, position, radius), seen = frame.markerAt(position, GLYPH_REACH).onScreen;
    if (quest && range < wantedAt) { wantedId = id; wantedSize = rock.rock.radius; wantedDraw = draw; wantedAt = range; wantedSeen = seen; }
    if (!seen) continue;
    const weighed = range * AHEAD.behind ** (angleAt(position) / Math.PI);
    const hold = held.get(id)?.slot ? Math.max(ROCK_HOLD.metres, weighed * ROCK_HOLD.share) : 0;
    contenders.push({ id, quest, rank: weighed - hold, size: rock.rock.radius, draw });
  }
  if (wantedId !== null && !wantedSeen) {
    physical(wantedId, true, wantedSize, wantedDraw);
    kept.set(wantedId, { level: 1, slot: true });
  }
  contenders.sort((a, b) => Number(b.quest) - Number(a.quest) || a.rank - b.rank);
  for (let i = 0; i < contenders.length; i++) {
    const { id, size, draw } = contenders[i]!, slot = i < ROCK_SLOTS, was = held.get(id)?.level ?? 0;
    const level = slot ? Math.min(1, was + step) : Math.max(0, was - step);
    if (level <= 0) continue;
    kept.set(id, { level, slot });
    physical(id, false, size, draw);
    if (level < 1) markers.get(id)!.fade = level;
  }
  plates.rocks = kept;
  spareRocks = held;
  const shipRegion = frame.quests.length ? regionOf(SOL, frame.ship).id : null;
  // Guidance marks its place until the work is done, named by the work until the place is discovered; the targets in
  // reach that count for it are accented too.
  for (const goal of frame.quests) {
    const objective = goal.objective;
    if (objective) for (const marker of markers.values()) {
      const enemyId = marker.kind === "HOSTILE" ? frame.replica.entities.get(marker.id)?.spaceEnemy?.enemyId : undefined;
      const rock = marker.kind === "RESOURCE" ? SOL_MINEABLES.get(marker.id) : undefined;
      if (enemyId && wantsEnemy(objective, enemyId) || rock && wantsRock(objective, rock)) marker.questRelevant = true;
    }
    // Guidance into another region leads to that region first: its planet, the way in.
    const region = regionOf(SOL, goal.position).id;
    const anchor = (region !== shipRegion ? aliases.get(region) : undefined) ?? guideAnchor(goal);
    if (anchor) {
      addAnchor(anchor);
      const marker = markers.get(anchor.id)!;
      marker.questRelevant = true;
      // Guidance may name the work before discovery without exposing the place's identity.
      if (!marker.known) {
        marker.name = goal.label;
        marker.known = true;
      }
    } else {
      add(goal.id, goal.label, goal.position, "GUIDE", true, undefined, symbolFor("quest", "OBJECTIVE"), true, true);
    }
  }
  // A ride into another region can act on nothing it passes, so it leaves the screen to the planet ahead: only enemies and
  // player ships stay marked (a hidden threat is worse). The planet keeps a marker only if it had one as the ride began,
  // in view only, fading out from the start to halfway: it confirms the aim, then leaves the planet to grow into view.
  // Places, guidance and rocks come back on arrival.
  const ride = frame.warpingInto, destination = ride ? aliases.get(ride.anchorId) : undefined;
  if (ride && destination) {
    const half = (ride.arrivesAt - ride.startedAt) / 2, shown = half > 0 ? Math.min(1, 1 - (frame.now - ride.startedAt) / half) : 0;
    if (ride.marked && shown > 0) addAnchor(destination);
    for (const marker of markers.values()) if (marker.kind !== "HOSTILE" && marker.kind !== "SHIP" && marker.id !== destination.id) markers.delete(marker.id);
    const marker = markers.get(destination.id);
    if (marker && (!ride.marked || shown <= 0 || !marker.onScreen)) markers.delete(destination.id);
    else if (marker && shown < 1) marker.fade = shown;
  }
  // Depleted nodes and entities leaving replication must not leave stale retention behind; capped ones in range keep theirs.
  for (const id of frame.visible) if (!retained.has(id)) frame.visible.delete(id);
  return [...markers.values()];
}
