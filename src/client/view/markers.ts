// World guidance ignores scenery and UI. A watched turn-in, or work at a person, shares objective guidance when their
// nameplate glyph is unavailable: the mark then stands where their plate held it, over their head, only smaller. Enemy
// objectives retain map/edge guidance, not a floating spawn gem.
import type { Vec3 } from "../../engine/math";
import { distanceText } from "../../shared/format";
import { npcEntityId, type MapPing } from "../../shared/protocol/entities";
import { PERSON_STANDING_HEIGHT, personRestAt } from "../../shared/person";
import { CONTENT } from "../../shared/content";
import { SEATED_HIPS, SEATS, type Seat } from "../../shared/emotes";
import { markElement } from "../hud/marks";
import { CONTACT_MARK, contactMarkCentre, contactMarkScale } from "../hud/plate";
import { questMarkSymbol, symbolFor } from "../hud/symbols";
import { cssZoom } from "../hud/dom";
import type { ObjectiveMarker } from "../hud/objectives";
import { OVERHEAD, type ViewCamera } from "./context";
import { copyTable, say, template } from "../../shared/copy";

/** A captain's ping, named for the map and the world marker. */
export const PING_LABEL = copyTable("ping label", "control", {
  OF: template((name: string) => `${name}'s ping`, ["Ada"]),
});

/** The helm's marker ordering context. Angles are radians from the camera's forward axis. */
export interface MarkerContext {
  kind: "BODY" | "WAYPOINT" | "RESOURCE" | "SHIP" | "HOSTILE" | "GUIDE";
  distance: number;
  angleFromCentre: number;
  selected?: boolean;
  /** The target the guns or Tab picked, apart from the course and the Warp candidate that `selected` also covers. */
  targeted?: boolean;
  /** The region marker Warp would take the ship to. */
  warpCandidate?: boolean;
  questRelevant?: boolean;
  /** The manually selected helm area; its course remains visible beyond proximity range. */
  course?: boolean;
  docking?: boolean;
  /** An eligible static helm anchor, independent of camera angle. */
  navigation?: boolean;
  engagementRange?: number;
}
export const MARKER_CENTRE_ANGLE = 12 * Math.PI / 180;
export const MARKER_CLOSE_RANGE = 1200;

/** Tactical ordering, also used to identify engaged threats. Infinity sorts last; it never hides a caption. */
export function markerPriority(marker: MarkerContext): number {
  if (marker.questRelevant) return 0;
  if (marker.selected) return 1;
  if (marker.docking) return 2;
  if (marker.navigation || marker.kind === "BODY") return 2.5;
  if (marker.kind === "HOSTILE") return marker.distance <= (marker.engagementRange ?? 0) ? 3 : Infinity;
  if (marker.kind === "SHIP") return 4;
  if (marker.angleFromCentre <= MARKER_CENTRE_ANGLE) return 4;
  return marker.distance <= MARKER_CLOSE_RANGE ? 5 : Infinity;
}

/** What a world overlay stands for, in draw order: the selected target over quest, course and objective work over the rest. */
export const STACK_TIER = { other: 0, quest: 1, target: 2 } as const;
const STACK_STEPS = 1000;

/**
 * The z-index of an overlay among those sharing one stacking context: by tier, then nearer over farther (`distance` out of
 * `reach` metres, beyond which all stand alike). Overlays never move or hide for one another; this is the only thing
 * that tells which reads when they overlap.
 */
export function stackIndex(tier: number, distance: number, reach: number): number {
  const far = Math.round(Math.min(1, Math.max(0, distance / reach)) * (STACK_STEPS - 1));
  return tier * STACK_STEPS + STACK_STEPS - 1 - far;
}

// An objective's gem stands on the thing it marks (ObjectiveMarker.rise), its centre on the thing's own. Tried: a fixed
// lift over it (2.5 m over a stretch of floor, 0.6 m over an object's top), which left gems hanging in the air over
// crates and pads, each new kind of thing needing its lift chosen.
/** Where a standing contact's plate has its foot, over the floor they stand on (m): the `overhead` anchor of a person at rest. */
const CONTACT_PLATE = PERSON_STANDING_HEIGHT + OVERHEAD.crown;
let seats: ReadonlyMap<string, Seat> | null = null;
/** How far a contact's plate drops when they sit (m): a standing hip's height, less the seat's cushion and the seated hips over it. */
function seatedDrop(npcId: string): number {
  seats ??= new Map(Object.values(CONTENT.zones).flatMap(zone => zone.npcs.flatMap(post => post.seat ? [[post.npc, post.seat] as const] : [])));
  const seat = seats.get(npcId);
  return seat ? personRestAt("Hips")[1] - SEATS[seat] - SEATED_HIPS : 0;
}
/** Where an objective's gem, or a person's plate (ObjectiveMarker.npc), stands over its marker's position (m). */
export const objectiveLift = (marker: ObjectiveMarker) => marker.npc ? CONTACT_PLATE - seatedDrop(marker.npc) : marker.rise ?? 0;
/** Screen-edge bearings keep a fixed viewport inset, independent of open panels. */
export const EDGE_INSET = 44;
/** Objective gems stand alike past this ground distance, m, for draw order. */
const STACK_REACH = 250;

interface Placed {
  marker: ObjectiveMarker; element: HTMLElement; distance: HTMLElement; text: string; ping?: boolean;
  /** Its z-index (stackIndex), as last written. */
  stack?: string;
  guide?: { element: HTMLElement; arrow: HTMLElement; distance: HTMLElement };
}

/** `p` in clip space under `viewProj` (x, y, w): w is the depth in front of the eye. */
export function clip(viewProj: Readonly<Float32Array>, [x, y, z]: Readonly<Vec3>, out: Vec3): Vec3 {
  const m = viewProj;
  out[0] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
  out[1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
  out[2] = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  return out;
}
/** A guide at the viewport's edge: where it stands, the way its arrow points (radians), its unit direction from the centre. */
export interface EdgeGuide { x: number; y: number; angle: number; dx: number; dy: number }
/**
 * The guide toward `point` (`projected`: its `clip`) on a `width` × `height` viewport, `inset` px in from the edge. In
 * front: toward the projected point. Behind: to the side the player should turn to, at mid height.
 */
export function edgeGuide(camera: ViewCamera, point: Readonly<Vec3>, projected: Readonly<Vec3>, width: number, height: number, inset: number, out: EdgeGuide): EdgeGuide {
  const { eye, target } = camera;
  const fx = target[0] - eye[0], fz = target[2] - eye[2];
  // The camera's right in the floor plane (forward × up): its sign tells the side the point lies to.
  const side = (point[0] - eye[0]) * -fz + (point[2] - eye[2]) * fx;
  let dx = side >= 0 ? 1 : -1, dy = 0;
  if (projected[2] > 0) {
    const nx = projected[0] / projected[2], ny = projected[1] / projected[2];
    const length = Math.hypot(nx * width, ny * height);
    if (length > 1e-6) {
      dx = (nx * width) / length;
      dy = (-ny * height) / length;
    }
  }
  const cx = width / 2, cy = height / 2;
  const reach = Math.min(
    dx > 0 ? (width - inset - cx) / dx : dx < 0 ? (inset - cx) / dx : Infinity,
    dy > 0 ? (height - inset - cy) / dy : dy < 0 ? (inset - cy) / dy : Infinity,
  );
  out.x = cx + dx * reach;
  out.y = cy + dy * reach;
  const aimX = projected[2] > 0 ? (projected[0] / projected[2] + 1) * width / 2 : cx + dx * width * 4;
  const aimY = projected[2] > 0 ? (1 - projected[1] / projected[2]) * height / 2 : cy + dy * width * 4;
  out.angle = Math.atan2(aimY - out.y, aimX - out.x);
  out.dx = dx;
  out.dy = dy;
  return out;
}

export function createMarkers(layer: HTMLElement) {
  const root = document.createElement("div");
  root.className = "world-marker-layer";
  layer.append(root);
  let placed: Placed[] = [];
  let lastPings: readonly MapPing[] | null = null;
  const point: Vec3 = [0, 0, 0], projected: Vec3 = [0, 0, 0], raised: Vec3 = [0, 0, 0];
  const spot: EdgeGuide = { x: 0, y: 0, angle: 0, dx: 0, dy: 0 };
  function show(element: HTMLElement, visible: boolean) {
    if (element.hidden === visible) element.hidden = !visible;
  }
  return {
    set(markers: ObjectiveMarker[]) {
      const pings = placed.filter(item => item.ping);
      for (const item of placed) if (!item.ping) {
        item.element.remove();
        item.guide?.element.remove();
      }
      const guideAnchors = new Set<string>();
      placed = markers.filter(marker => marker.kind !== "CONTACT" || (marker.tracked && marker.contactState === "READY")).map<Placed>((marker) => {
        const element = document.createElement("div");
        element.hidden = true;
        element.dataset.work = marker.work ?? "QUEST";
        element.className = "world-marker world-marker-area";
        const distance = document.createElement("span");
        const symbol = questMarkSymbol(marker);
        element.dataset.role = symbol.role;
        element.append(markElement(symbol.mark), distance);
        root.append(element);
        let guide: Placed["guide"];
        if (marker.tracked) {
          const [x, y, z] = marker.position;
          const anchor = `${marker.work ?? "QUEST"}:${x}:${y + objectiveLift(marker)}:${z}`;
          if (!guideAnchors.has(anchor)) {
            guideAnchors.add(anchor);
            const chevron = document.createElement("div"), arrow = document.createElement("i"), guideDistance = document.createElement("span");
            chevron.className = "world-marker-chevron";
            chevron.dataset.work = marker.work ?? "QUEST";
            chevron.hidden = true;
            arrow.append(markElement(symbolFor("call", "POINTER").mark));
            chevron.append(arrow, guideDistance);
            root.append(chevron);
            guide = { element: chevron, arrow, distance: guideDistance };
          }
        }
        return { marker, element, distance, guide, text: "" };
      }).concat(pings);
    },
    /** Pings share objective projection, but never become tracked quest guides. */
    pings(pings: readonly MapPing[]) {
      if (pings === lastPings) return;
      lastPings = pings;
      for (const item of placed) if (item.ping) item.element.remove();
      placed = placed.filter(item => !item.ping);
      for (const ping of pings) {
        const element = document.createElement("div"), distance = document.createElement("span");
        element.className = "world-marker world-marker-area world-marker-ping";
        element.hidden = true;
        element.append(markElement(symbolFor("call", "PING").mark), distance);
        root.append(element);
        placed.push({
          marker: { id: ping.id, label: say(PING_LABEL, "OF", ping.fromName), position: ping.position, kind: "OBJECTIVE", targetIds: [], tracked: false },
          element, distance, text: "", ping: true,
        });
      }
    },
    /**
     * Once per frame after the render, with the camera it drew with: `visible` while the zone's actors are drawn.
     * `nameplateContacts`: the contacts whose plate carries their mark this frame; `selectedId`: the selected actor,
     * whose plate stands larger.
     */
    update(position: Vec3 | null, camera: ViewCamera, visible: boolean, nameplateContacts?: ReadonlySet<string>, selectedId: string | null = null) {
      // Project into compensated layer pixels so authored glyph sizes and edge insets stay fixed.
      const zoom = cssZoom(root), width = innerWidth / zoom, height = innerHeight / zoom;
      for (const item of placed) {
        const { marker, element, distance, guide } = item;
        const [x, y, z] = marker.position;
        const range = position ? Math.hypot(x - position[0], z - position[2]) : Infinity;
        if (!visible || !position || nameplateContacts?.has(marker.id)) {
          show(element, false);
          if (guide) show(guide.element, false);
          continue;
        }
        const text = distanceText(range, "whole");
        // Objective work reads over the names under it, nearer over farther; a teammate's ping is no work of yours.
        const stack = String(stackIndex(item.ping ? STACK_TIER.other : STACK_TIER.quest, range, STACK_REACH));
        if (item.stack !== stack) {
          element.style.zIndex = stack;
          if (guide) guide.element.style.zIndex = stack;
          item.stack = stack;
        }
        point[0] = x; point[1] = y + objectiveLift(marker); point[2] = z;
        clip(camera.viewProj, point, projected);
        let inViewport = false;
        if (projected[2] > 0) {
          const sx = (projected[0] / projected[2] + 1) * width / 2, foot = (1 - projected[1] / projected[2]) * height / 2;
          // A person's mark keeps the place it has on their plate (hud/plate.ts), so it never jumps as the plate comes and goes.
          let lift = 0;
          if (marker.npc) {
            raised[0] = point[0]; raised[1] = point[1] + CONTACT_MARK.rise; raised[2] = point[2];
            clip(camera.viewProj, raised, raised);
            const rise = raised[2] > 0 ? foot - (1 - raised[1] / raised[2]) * height / 2 : 0;
            lift = contactMarkCentre(contactMarkScale(rise), npcEntityId(marker.npc) === selectedId, !!CONTENT.npcs[marker.npc]?.job);
          }
          const sy = foot - lift;
          inViewport = sx >= 0 && sx <= width && sy >= 0 && sy <= height;
          if (inViewport) element.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px)`;
        }
        show(element, !marker.enemyIds?.length && inViewport);
        if (text !== item.text) {
          distance.textContent = item.text = text;
          if (guide) guide.distance.textContent = text;
        }
        if (!guide) continue;
        const { element: chevron, arrow, distance: chevronDistance } = guide;
        // Each tracked anchor guides independently at any distance, subject only to scene and viewport visibility.
        show(chevron, !inViewport);
        if (inViewport) continue;
        edgeGuide(camera, point, projected, width, height, EDGE_INSET, spot);
        chevron.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`;
        arrow.style.transform = `rotate(${spot.angle.toFixed(3)}rad)`;
        // The distance sits on the screen-centre side of the chevron so it never leaves the viewport.
        chevronDistance.style.transform = `translate(${(-spot.dx * 44).toFixed(1)}px, ${(-spot.dy * 30).toFixed(1)}px) translate(-50%, -50%)`;
      }
    },
  };
}
