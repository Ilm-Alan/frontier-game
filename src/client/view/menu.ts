// The front door's view: a slow orbit over the eastern Atlantic at dusk, the ocean in low western sun and Europe and
// North Africa past the terminator with their towns lit,
// drawn until a session starts and again after one ends; and, on the creation step, the person being made (a player
// actor: the person in the chosen suit colours and unarmed idle), standing on a transporter pad in open space in the
// free area beside the form, in a white-balanced portrait light.
import { quat, type Quat, type Vec3 } from "../../engine/math";
import type { Camera, Lighting, Look } from "../../engine/lighting";
import { lightingOf } from "../../engine/look";
import { skyFrom } from "../../engine/space";
import { linearColor } from "../../shared/look";
import { PERSON_NEAR, verticalFov } from "../../shared/camera";
import { SPACE_LOOK } from "../../shared/look";
import { motionAt, type Entity, type Motion } from "../../shared/protocol";
import { SOL_SKY } from "../../shared/space";
import { EARTH_TURN_MS, earthTurn } from "../../shared/earth-light";
import { PERSON_STANDING_HEIGHT } from "../../shared/person";
import { isSuitChannel, type SuitChannel, type SuitColours } from "../../shared/suit";
import type { Actors } from "./actors";
import type { ViewContext } from "./context";
import { createCreationPad, type CreationPad } from "./creation-pad";
import { createPortraitLamps } from "./portrait-lamps";

/** A screen rectangle in CSS px. */
interface CreationArea { left: number; top: number; right: number; bottom: number }

/** The person on the creation screen, empty-handed in the chosen colours. */
export interface CreationPreview {
  /** Shows the person, or hides it. */
  show(on: boolean): void;
  /** Dresses the person in `colours`. */
  dress(colours: SuitColours): void;
  /** Turns the person by `radians` (the player's drag). */
  turn(radians: number): void;
  /** Outlines the suit's channels that `lit` accepts with a soft pulsing glow (the colour slot being picked); null for none. */
  highlight(lit: ((channel: SuitChannel) => boolean) | null): void;
  /** The suit's paint channel under CSS pixel (x, y), or null off the person. */
  pick(x: number, y: number): Promise<SuitChannel | null>;
  /** The free screen area right of the front door's title, card and suit colours panel, which the person is fitted into. */
  place(area: CreationArea): void;
}

export interface MenuView {
  /** The creation step's live person, once the people's rig has loaded. */
  readonly creation: Promise<CreationPreview>;
  /** Draws one frame of the orbit; `time` is the rAF clock in ms. */
  render(time: number): void;
  /** The game view is drawing: the creation person leaves the world. */
  hide(): void;
  /**
 * Builds every actor the game can show once, behind the menu camera, so no rig, model or weapon mount is first built
 * mid-play; resolves once one frame with them has reached the GPU.
 */
  prewarm(fixtures: readonly Entity[]): Promise<void>;
  /** The creation person's transporter pad (dev: its switch). */
  readonly pad: CreationPad;
}

const DEGREES = Math.PI / 180;
/**
 * A menu-only orbit over the eastern Atlantic at a fixed dusk phase of Earth's turn: the sun low from the west lights
 * the ocean, its glint near the left limb, and the terminator crosses Iberia and Morocco, so Faraday's Europe and North
 * Africa show their towns lit. The Moon stays out of frame at every aspect through the whole sway. Earth fills `across`
 * of the sky, its own framing rather than any station's height (closer, its maps blur): a large, cropped backdrop whose
 * centre lies below screen right, the view axis just inside its limb. North stays upright while the observer sways in
 * longitude, not the planet's geographic axes. The camera remains level for the creation portrait.
 */
const MENU_ORBIT = { across: 50 * DEGREES, longitude: -10 * DEGREES, latitude: 25 * DEGREES, inside: 4 * DEGREES, toward: 50 * DEGREES, sweep: 6 * DEGREES, sweepSeconds: 150, standOff: 1000 } as const;
const MENU_SKY_TIME = EARTH_TURN_MS * 0.48;
/**
 * The creation hero, fitted into the free screen area the front door hands it (`CreationPreview.place`): standing
 * `fill` of the area's height with its feet `feet` of its height below the area's middle, so the person and the transporter
 * pad under it (creation-pad.ts) stand centred in the area, no wider than the area allows (`aspect`: the pad's width
 * over the person's height), hidden when there is under `minHeight` CSS px of room. It stands still at heading `start`
 * (a drag turns it), in a white-balanced portrait light, so a picked colour shows as it does in ordinary
 * world light: a key lamp (fixtures.ts PORTRAIT_KEY) high on the viewer's left, side-on, `distance` from the person's
 * chest, so the helmet and shoulder tops are the brightest shapes, and a fill lamp (PORTRAIT_FILL) at the camera, both
 * catalogue lamps; the person stands out of the sun's light (`sun` of it is left) and takes no Earthshine (its blue
 * from below would cool the shade). When a
 * colour slot is picked its parts glow `highlight.color` (display light): pulsing up to `high` of it `hertz` times a
 * second, the pulse fading over `fade` seconds to a steady `low`, so the parts are found at once and their colour then
 * judged nearly unlit.
 */
const CREATION = {
  fill: 0.78, feet: 0.46, aspect: 0.75, minHeight: 160, start: -0.5,
  light: { key: [-0.7, 0.7, 0] as Vec3, distance: 3, chest: 1.2, sun: 0.001 },
  highlight: { color: "#FFE2A8", low: 0.025, high: 0.32, hertz: 1.4, fade: 1.6 },
} as const;
const CREATION_ID = "creation";

const normalize = (v: Readonly<Vec3>): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** Rotates `v` by `angle` about the unit `axis` (Rodrigues). */
function rotateAbout(v: Readonly<Vec3>, axis: Readonly<Vec3>, angle: number): Vec3 {
  const c = Math.cos(angle), s = Math.sin(angle), d = (v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2]) * (1 - c);
  const k = cross(axis, v);
  return [v[0] * c + k[0] * s + axis[0] * d, v[1] * c + k[1] * s + axis[1] * d, v[2] * c + k[2] * s + axis[2] * d];
}
/** Earth's unchanged geographic frame at the menu's dusk phase. */
const MENU_EARTH = (() => {
  const earth = SOL_SKY.bodies.find(body => body.kind === "EARTH")!;
  return { ...earth, prime: rotateAbout(earth.prime, earth.north, earthTurn(MENU_SKY_TIME)) };
})();
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** `v` less its part along the unit `axis`, normalised. */
const across = (v: Readonly<Vec3>, axis: Readonly<Vec3>): Vec3 => {
  const d = dot(v, axis);
  return normalize([v[0] - axis[0] * d, v[1] - axis[1] * d, v[2] - axis[2] * d]);
};

/** A render-only entity (prewarm, creation). */
export function fixture(id: string, kind: string, position: Vec3 = [0, 0, 0]): Entity {
  return { id, kind, name: id, level: 1, motion: motionAt(position), asOf: 0 };
}
/** One menu frame: the level camera and a menu-only system-space observer, with the sky turned to the camera. */
export interface MenuFrame { camera: Camera; observer: Vec3; toRender: Quat; skyTime: number }
/** The level view: looking along `HEADING` from `EYE`; the people stand on +y. */
const HEADING: Vec3 = [0, 0, -1];
const UP: Vec3 = [0, 1, 0];
const EYE: Vec3 = [HEADING[0] * MENU_ORBIT.standOff, 0, HEADING[2] * MENU_ORBIT.standOff];

/**
 * The menu's view for `time` (ms) at `aspect` (width over height). Only the observer and its view change: gameplay's
 * planet axes, clock, stations and sky are untouched. North is aligned with screen up rather than rolling the globe
 * to place the sun; the creation person therefore stays upright without turning the continents sideways.
 */
function menuView(time: number, aspect: number): MenuFrame {
  const fovY = verticalFov(aspect) * DEGREES;
  const limb = MENU_ORBIT.across / 2, drop = limb - MENU_ORBIT.inside;
  const right = cross(HEADING, UP);
  const earth = normalize(HEADING.map((v, k) => v * Math.cos(drop)
    + Math.sin(drop) * (right[k]! * Math.cos(MENU_ORBIT.toward) - UP[k]! * Math.sin(MENU_ORBIT.toward))) as Vec3);
  const longitude = MENU_ORBIT.longitude + MENU_ORBIT.sweep * Math.sin((2 * Math.PI * time / 1000) / MENU_ORBIT.sweepSeconds);
  const meridian = rotateAbout(MENU_EARTH.prime, MENU_EARTH.north, longitude);
  const normal = normalize(meridian.map((v, k) => v * Math.cos(MENU_ORBIT.latitude) + MENU_EARTH.north[k]! * Math.sin(MENU_ORBIT.latitude)) as Vec3);
  const distance = MENU_EARTH.radius / Math.sin(limb);
  const observer = normal.map((v, k) => MENU_EARTH.position[k]! + v * distance) as Vec3;
  const toEarth = normal.map(v => -v) as Vec3;
  const arcAxis = normalize(cross(toEarth, earth));
  const arc = quat.axisAngle(arcAxis, Math.acos(Math.max(-1, Math.min(1, dot(toEarth, earth)))));
  const northNow = across(quat.rotate(arc, MENU_EARTH.north), earth), northWanted = across(UP, earth);
  const spin = Math.atan2(dot(cross(northNow, northWanted), earth), dot(northNow, northWanted));
  return {
    camera: { eye: [...EYE], target: [EYE[0] + HEADING[0], EYE[1] + HEADING[1], EYE[2] + HEADING[2]], fovY, near: PERSON_NEAR },
    observer,
    skyTime: MENU_SKY_TIME,
    toRender: quat.multiply(quat.axisAngle(earth, spin), arc),
  };
}

/** What the menu needs of the view: the canvas's size and render scale, and the camera the overlays project with. */
export interface MenuHost {
  size(): { width: number; height: number; scale: number };
  setCamera(camera: Camera): void;
}

export function createMenu(ctx: ViewContext, host: MenuHost, actorsLoad: Promise<Actors>): MenuView {
  const { renderer } = ctx;
  // The backdrop takes the game's open-space look unchanged; only its framing belongs to the menu.
  const look: Look = lightingOf(SPACE_LOOK);
  // The portrait's lamps stand round the person; the sun is all but out of its light (the sky behind it keeps the game's
  // body radiance: its share of the sun goes up as the person's goes down).
  const pad = createCreationPad(renderer), lamps = createPortraitLamps(renderer);

  function menuLighting(frame: MenuFrame): Lighting {
    const sky = skyFrom(SOL_SKY, frame.observer, frame.toRender);
    return { ...look, sunDirection: sky.sunDirection, shadowCenter: frame.camera.eye, sky, skyTime: frame.skyTime };
  }

  // ---- the creation preview ----
  let shown = false;
  let heading: number = CREATION.start;
  let lit: ((channel: SuitChannel) => boolean) | null = null;
  /** When the parts lit now were picked (the first frame after), for the pulse's fade. */
  let litSince: number | null = null;
  const highlightColor = linearColor(CREATION.highlight.color), pulse: Vec3 = [0, 0, 0];
  let last: number | null = null;
  let actors: Actors | null = null;
  let area: CreationArea | null = null;
  const motion: Motion = motionAt([0, 0, 0]);
  let dressed: Required<Pick<Entity, "colours" | "weapon">> | null = null;
  /** The person's height in CSS px in the free area, or 0 when it does not fit. */
  const tallPx = (): number => {
    if (!area) return 0;
    const tall = Math.min((area.bottom - area.top) * CREATION.fill, (area.right - area.left) / CREATION.aspect);
    return tall < CREATION.minHeight ? 0 : tall;
  };
  let present = false;
  /** Adds the person to the world while it is shown and fits, and removes it otherwise. */
  function sync() {
    if (!actors) return;
    if (present) actors.remove(CREATION_ID);
    present = shown && tallPx() > 0;
    pad.show(present);
    lamps.show(present);
    last = null;
    if (!present) return;
    if (!dressed) throw new Error("The creation hero is shown before it is dressed");
    // Leaving gameplay hides the shared actors; creation takes ownership while its person is shown.
    actors.setVisible(true);
    const entity = Object.assign(fixture(CREATION_ID, "PLAYER"), dressed);
    entity.motion = motion;
    actors.create(entity, false);
  }
  const creation: CreationPreview = {
    show(on) {
      shown = on;
      sync();
    },
    dress(colours) {
      dressed = { colours, weapon: null };
      sync();
    },
    turn(radians) {
      heading += radians;
    },
    highlight(next) {
      lit = next;
      litSince = null;
    },
    async pick(x, y) {
      // A CPU raycast against the posed suit's triangles: no GPU readback.
      if (!actors || !present) return null;
      const mesh = actors.surface(CREATION_ID, x, y);
      if (!mesh) return null;
      const channel = mesh.name.slice(0, mesh.name.indexOf(":"));
      return isSuitChannel(channel) ? channel : null;
    },
    place(next) {
      const fitted = tallPx() > 0;
      area = next;
      if (fitted !== tallPx() > 0) sync();
    },
  };
  const creationLoad = actorsLoad.then((loaded) => {
    actors = loaded;
    sync();
    return creation;
  });

  /** Places, poses and lights the creation person for this menu frame; its lighting, or null while it is hidden. */
  function creationLighting(seconds: number, frame: MenuFrame, base: Lighting): Lighting | null {
    if (!actors || !present || !area) return null;
    // Fitted into the free area (CSS px): as tall as the area allows, no wider than it, centred in it.
    const tall = tallPx();
    const dt = last === null ? 0 : Math.min(seconds - last, 0.1);
    last = seconds;
    const menu = frame.camera, aspect = innerWidth / innerHeight, tan = Math.tan(menu.fovY / 2);
    const x = ((area.left + area.right) / innerWidth) - 1;
    const feet = 1 - ((area.top + area.bottom) / 2 + tall * CREATION.feet) * 2 / innerHeight;
    // The fixed skeleton span, never equipment bounds, sets the person's screen scale.
    const distance = PERSON_STANDING_HEIGHT / ((tall * 2 / innerHeight) * tan);
    const along = normalize([menu.target[0] - menu.eye[0], 0, menu.target[2] - menu.eye[2]]);
    const right = normalize(cross(along, [0, 1, 0])), up: Vec3 = [0, 1, 0];
    const at = [0, 1, 2].map(k => menu.eye[k]! + along[k]! * distance + right[k]! * x * distance * tan * aspect
      + up[k]! * feet * distance * tan) as Vec3;
    motion.position = at;
    pad.frame(at, menu.eye, seconds);
    // Facing the viewer at heading 0, turned by `heading`.
    const yaw = Math.atan2(-along[0], -along[2]) + heading;
    motion.orientation = [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)];
    // The drag turns the person on the spot: the idle plays on and the feet pivot.
    actors.update(CREATION_ID, motion, dt, undefined, true);
    const { low, high, hertz, fade } = CREATION.highlight;
    litSince ??= seconds;
    const age = seconds - litSince, wave = 0.5 - 0.5 * Math.cos(age * 2 * Math.PI * hertz);
    const level = low + (high - low) * Math.max(0, 1 - age / fade) * wave;
    for (let c = 0; c < 3; c++) pulse[c] = highlightColor[c]! * level;
    actors.glow(CREATION_ID, mesh => {
      const channel = mesh.name.slice(0, mesh.name.indexOf(":"));
      return lit && isSuitChannel(channel) && lit(channel) ? pulse : null;
    });
    actors.frame(dt);
    // The lamps are fixed to the view, so each side comes round into the key as the person turns.
    const k = CREATION.light.key, { distance: reach, chest } = CREATION.light;
    const chestAt: Vec3 = [at[0], at[1] + chest, at[2]];
    lamps.frame({
      PORTRAIT_KEY: [0, 1, 2].map(i => chestAt[i]! + (right[i]! * k[0] + up[i]! * k[1] - along[i]! * k[2]) * reach / Math.hypot(k[0], k[1], k[2])) as Vec3,
      PORTRAIT_FILL: [0, 1, 2].map(i => chestAt[i]! - along[i]! * reach) as Vec3,
    });
    return {
      ...base, sunColor: base.sunColor.map(c => c * CREATION.light.sun) as Vec3, skyFill: 0, bodyLight: (base.bodyLight ?? 1) / CREATION.light.sun,
      everyLamp: true, shadowCenter: at,
    };
  }

  let refinementStarted = false;
  function draw(time: number) {
    const frame = menuView(time, innerWidth / innerHeight);
    const { width, height: tall, scale } = host.size();
    host.setCamera(frame.camera);
    const base = menuLighting(frame);
    renderer.render(frame.camera, creationLighting(time / 1000, frame, base) ?? base, width, tall, scale);
    if (!refinementStarted) {
      refinementStarted = true;
      // Show coarse Earth first; the shared loader refines behind sign-in and keeps its low-memory policy.
      void renderer.finished().then(() => renderer.texturesReady("refine"))
        .catch(error => console.error("Menu sky maps failed", error));
    }
  }

  return {
    creation: creationLoad,
    pad,
    render: draw,
    hide() {
      if (shown) creation.show(false);
    },
    async prewarm(fixtures) {
      const loaded = await actorsLoad;
      const frame = menuView(performance.now(), innerWidth / innerHeight), menu = frame.camera;
      const behind = normalize([menu.eye[0] - menu.target[0], menu.eye[1] - menu.target[1], menu.eye[2] - menu.target[2]]);
      fixtures.forEach((entity, i) => {
        entity.motion = motionAt([0, 1, 2].map(k => menu.eye[k]! + behind[k]! * (20 + i * 2)) as Vec3);
        loaded.create(entity, false);
        loaded.update(entity.id, entity.motion, 1 / 60);
      });
      await renderer.texturesReady();
      const { width, height: tall, scale } = host.size();
      host.setCamera(menu);
      renderer.render(menu, menuLighting(frame), width, tall, scale);
      await renderer.finished();
      for (const entity of fixtures) loaded.remove(entity.id);
    },
  };
}

