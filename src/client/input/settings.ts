// Player-facing preferences. Client-local and cosmetic: nothing here changes authoritative state, so every field is
// validated on load and a missing, unknown or invalid value falls back to its default alone: whatever build saved a
// store, each of its valid fields carries forward. Personal choices are account-local; graphics belong to this
// browser/device. Neither store is authoritative or synced between devices.
import { repairBindings, type Bindings } from "./bindings";
import { DEFAULT_SHADOW_SETTINGS, isShadowDetail, type ShadowDetail } from "../../engine/quality";
import { percent } from "../../shared/format";
import { currentDisplay } from "./display";
import { touchMode } from "./touch-mode";

export type VolumeChannel = "master" | "music" | "sfx" | "ui";

export type CameraAdjust = "NEVER" | "MOVING" | "ALWAYS";
export const CAMERA_ADJUST: readonly CameraAdjust[] = ["NEVER", "MOVING", "ALWAYS"];
export type ShipCameraAdjust = "ALWAYS" | "MOVING_OR_TURNING" | "TURNING";
export const SHIP_CAMERA_ADJUST: readonly ShipCameraAdjust[] = ["ALWAYS", "MOVING_OR_TURNING", "TURNING"];
/** XP's colour: the bar, the floating XP, XP amounts and XP marks (hud.css `[data-xp-colour]`). */
export type XpColour = "STARLIGHT" | "NEBULA";
export const XP_COLOURS: readonly XpColour[] = ["STARLIGHT", "NEBULA"];

export interface Settings {
  /** Ground loot takes everything when on; Shift+Interact or Shift-click inverts it for that opening only. */
  autoLoot: boolean;
  /** Left-click targeting also tries to talk to an NPC; right-click always interacts. */
  interactOnTarget: boolean;
  /** Silences every sound (the audio context is suspended), whatever the volumes. */
  muted: boolean;
  /** The refusal sound (`ui_deny`) when the game refuses an action; off, refusals are only seen. */
  errorSound: boolean;
  /**
   * When the camera moves by itself on foot: never (only the player moves it), while the body moves
   * (it swings behind after the mouse-release grace), or always (it also settles behind once the body stops).
   */
  cameraAdjust: CameraAdjust;
  /**
   * When free look eases back behind the ship at the helm, after the mouse-release grace: always, while the ship moves
   * or turns, or only while it turns (a pitch, yaw or roll key held, or the hull still spinning).
   */
  shipCameraAdjust: ShipCameraAdjust;
  /** Every rebindable action's two keys. */
  bindings: Bindings;
  /** Multiplies the mouse's turn and orbit. */
  lookSensitivity: number;
  /**
   * Swaps left/right camera drags on foot, never click actions. Off, the right drag steers the character with the
   * camera and the left orbits it alone. On, the roles trade buttons. At the helm both drags are free look.
   */
  swapCameraControls: boolean;
  /** Flips every mouse look's vertical: on foot either drag; at the helm the camera's orbit. */
  invertY: boolean;
  /** Linear 0–1 levels: master, then one per audio bus (audio.ts). */
  volumes: Record<VolumeChannel, number>;
  /** The menu buttons above Comms (index.html #buttons) drawn at nothing and taking no clicks; their keys still work (applyHudLayout). */
  hideButtons: boolean;
  /** Centred unit frames: your frame and your target's compact, side by side over the ability bar, on foot and at the helm (hud/layout.css). */
  centredFrames: boolean;
  /** Comms history height in whole lines, set by dragging the panel's top edge (ui/chat.ts). */
  chatLines: number;
  /** Comms at rest is its words alone over the world; its casing, entry well and grip show only while it is used (style.css, applyHudLayout). */
  clearChat: boolean;

  xpColour: XpColour;
  /** World pixels per CSS pixel at 100% browser zoom (1 by default), limited by the display's density (display.ts). */
  worldResolutionScale: number;
  /** Dynamic shadow map detail; coverage is fixed (engine/shadows.ts SUN_COVERAGE). */
  shadowDetail: ShadowDetail;
  /** The temporal anti-aliasing (engine/finish.ts `taa`); off, a plain unjittered resolve. */
  antialiasing: boolean;
  /** The glow round the frame's brightest light (engine/post.ts, the `bloom` pass). */
  bloom: boolean;
}

/** Each slider's range and step: a stored value outside it is invalid. */
export const RANGES = {
  lookSensitivity: { min: 0.25, max: 3, step: 0.05 },
  volume: { min: 0, max: 1, step: 0.05 },
  chatLines: { min: 3, max: 20, step: 1 },
} as const;
export const VOLUME_CHANNELS: readonly VolumeChannel[] = ["master", "music", "sfx", "ui"];

const DEVICE_KEY = "frontier.graphics";
/** Resolution is a multiple of CSS px at 100% zoom, never more than the display can show. */
export function resolutionRange(dpr: number) {
  return { min: Math.min(0.5, dpr), max: dpr, step: 0.05 };
}
export function effectiveResolutionScale(chosen: number, dpr: number): number {
  return Math.min(dpr, Math.max(Math.min(0.5, dpr), Number.isFinite(chosen) ? chosen : 1));
}
/** Match the renderer's rounded canvas and world dimensions, including fractional display ratios. */
export function worldResolution(chosen: number, width: number, height: number, dpr: number): [number, number] {
  const scale = effectiveResolutionScale(chosen, dpr) / dpr;
  return [Math.max(1, Math.round(Math.round(width * dpr) * scale)), Math.max(1, Math.round(Math.round(height * dpr) * scale))];
}
export function resolutionLabel(chosen: number, width: number, height: number, dpr: number): string {
  const scale = effectiveResolutionScale(chosen, dpr), [w, h] = worldResolution(scale, width, height, dpr);
  return `${percent(scale, "nearest")} (${w}×${h})`;
}
export function defaultSettings(): Settings {
  return {
    autoLoot: false, interactOnTarget: true, muted: false, errorSound: true, cameraAdjust: "MOVING", shipCameraAdjust: "MOVING_OR_TURNING", bindings: repairBindings(undefined),
    lookSensitivity: 1, swapCameraControls: false, invertY: false,
    volumes: { master: 1, music: 1, sfx: 1, ui: 1 },
    hideButtons: false, centredFrames: false, chatLines: 5, clearChat: false, xpColour: "STARLIGHT", worldResolutionScale: 1, ...DEFAULT_SHADOW_SETTINGS,
    antialiasing: true, bloom: true,
  };
}

function ranged(value: unknown, range: { min: number; max: number }, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= range.min && value <= range.max ? value : fallback;
}

/** A stored value made valid field by field (the storage test seam). */
export function parseSettings(raw: unknown, dpr = typeof devicePixelRatio === "number" ? currentDisplay().density : 1): Settings {
  const stored = raw && typeof raw === "object" ? raw as Partial<Record<keyof Settings, unknown>> : {};
  const defaults = defaultSettings();
  const volumes = stored.volumes && typeof stored.volumes === "object" ? stored.volumes as Partial<Record<VolumeChannel, unknown>> : {};
  const { shadowDetail } = stored;
  return {
    autoLoot: stored.autoLoot === true,
    interactOnTarget: stored.interactOnTarget !== false,
    muted: stored.muted === true,
    errorSound: stored.errorSound !== false,
    cameraAdjust: CAMERA_ADJUST.find((mode) => mode === stored.cameraAdjust) ?? defaults.cameraAdjust,
    shipCameraAdjust: SHIP_CAMERA_ADJUST.find((mode) => mode === stored.shipCameraAdjust) ?? defaults.shipCameraAdjust,
    bindings: repairBindings(stored.bindings),
    lookSensitivity: ranged(stored.lookSensitivity, RANGES.lookSensitivity, defaults.lookSensitivity),
    swapCameraControls: stored.swapCameraControls === true,
    invertY: stored.invertY === true,
    volumes: Object.fromEntries(VOLUME_CHANNELS.map((channel) =>
      [channel, ranged(volumes[channel], RANGES.volume, defaults.volumes[channel])])) as Settings["volumes"],
    hideButtons: stored.hideButtons === true,
    centredFrames: stored.centredFrames === true,
    chatLines: Number.isInteger(stored.chatLines) ? ranged(stored.chatLines, RANGES.chatLines, defaults.chatLines) : defaults.chatLines,
    clearChat: stored.clearChat === true,
    xpColour: XP_COLOURS.find((colour) => colour === stored.xpColour) ?? defaults.xpColour,
    worldResolutionScale: effectiveResolutionScale(typeof stored.worldResolutionScale === "number" ? stored.worldResolutionScale : defaults.worldResolutionScale, dpr),
    shadowDetail: isShadowDetail(shadowDetail) ? shadowDetail : defaults.shadowDetail,
    antialiasing: stored.antialiasing !== false,
    bloom: stored.bloom !== false,
  };
}

function readSettings(key: string): Settings {
  try {
    return parseSettings(JSON.parse(localStorage.getItem(key) ?? "{}"));
  } catch {
    return defaultSettings();
  }
}

function graphicsSettings(settings: Settings) {
  const { worldResolutionScale, shadowDetail, antialiasing, bloom } = settings;
  return { worldResolutionScale, shadowDetail, antialiasing, bloom };
}

export function loadSettings(accountId: string | null): Settings {
  const personal = accountId === null ? defaultSettings() : readSettings(`frontier.settings.${accountId}`);
  return { ...personal, ...graphicsSettings(readSettings(DEVICE_KEY)) };
}

export function saveSettings(settings: Settings, accountId: string | null) {
  const { worldResolutionScale, shadowDetail, antialiasing, bloom, ...personal } = settings;
  try {
    localStorage.setItem(DEVICE_KEY, JSON.stringify({ worldResolutionScale, shadowDetail, antialiasing, bloom }));
  } catch {
    // A blocked storage API only costs persistence, never gameplay.
  }
  if (accountId !== null) {
    try { localStorage.setItem(`frontier.settings.${accountId}`, JSON.stringify(personal)); } catch { /* Session-only preferences. */ }
  }
}

/**
 * The HUD's reference height: it draws at UI_BASE_SCALE here and scales proportionally at other heights,
 * so it keeps the same share of the screen. A wider window just has more room between the corners.
 */
export const UI_REFERENCE_HEIGHT = 1080;
/** The interface size at the reference height. */
export const UI_BASE_SCALE = 1.25;
/** The readable floor in drawn pixels: below it the layout tightens instead. */
export const UI_SCALE_FLOOR = 0.8;
/** The smallest window, in the interface scale's px, the HUD is ever drawn in: its narrow, compact layout fits it. */
const SCALED_HUD_MIN = { width: 1024, height: 576 } as const;
/** The smallest window the HUD's tall layout (a phone held upright: hud/layout.css `data-tall`) is drawn in. */
const SCALED_HUD_TALL = { width: 576, height: 840 } as const;
/** A window taller than wide takes the tall layout where the wide one would be drawn under this scale to fit its width. */
const TALL_UNDER = 0.6;
/** Whether a `width` × `height` window draws the HUD's tall layout: upright, and too narrow to read the wide one. */
export function tallLayout(width: number, height: number): boolean {
  return height > width && width / SCALED_HUD_MIN.width < TALL_UNDER;
}
/**
 * The interface scale the HUD is drawn at in a `width` × `height` window: UI_BASE_SCALE times the window's height
 * over the reference's, never under the readable floor, and never so large that the scaled HUD has less than its
 * layout's minimum: `SCALED_HUD_MIN` (a narrow window, or any window smaller than the floor allows, such as a phone on
 * its side), or `SCALED_HUD_TALL` in the tall layout.
 */
export function effectiveUiScale(width: number, height: number): number {
  const least = tallLayout(width, height) ? SCALED_HUD_TALL : SCALED_HUD_MIN;
  const fits = Math.min(width / least.width, height / least.height);
  return +Math.min(fits, Math.max(UI_SCALE_FLOOR, UI_BASE_SCALE * height / UI_REFERENCE_HEIGHT)).toFixed(4);
}

/**
 * The interface scale in a `width` × `height` window and the layout's breakpoints, in the scale's px (a media query
 * sees the window unscaled; style.css): narrow at most 1280 wide, tight at most 1150 wide (the button row and a full
 * action bar no longer fit side by side), compact at most 820 tall, short at most 760 tall, and tall (`tallLayout`).
 */
export function uiLayout(width: number, height: number) {
  const scale = effectiveUiScale(width, height);
  return { scale, narrow: width / scale <= 1280, tight: width / scale <= 1150, compact: height / scale <= 820, short: height / scale <= 760, tall: tallLayout(width, height) };
}

/**
 * The interface scale (`--ui-scale`), its breakpoints (`data-narrow`, `data-tight`, `data-compact`, `data-short`,
 * `data-tall`) and the window's size in the scale's px (`--screen-w`, `--screen-h`) on the root, for this window. The
 * window is laid out in CSS px at 100% browser zoom (display.ts) and the scale given as the device px it spans over the
 * device px a CSS px spans now, so the interface keeps its size on the screen at any zoom. The size is the part of the
 * page in view, which a phone browser's bars shorten and viewport units do not follow.
 */
export function applyUiScale() {
  const { width, height, density } = currentDisplay(), root = document.documentElement;
  const { scale, narrow, tight, compact, short, tall } = uiLayout(width / density, height / density);
  root.style.setProperty("--ui-scale", String(+(scale * density / devicePixelRatio).toFixed(4)));
  root.style.setProperty("--screen-w", `${+(width / density / scale).toFixed(2)}px`);
  root.style.setProperty("--screen-h", `${+(height / density / scale).toFixed(2)}px`);
  root.toggleAttribute("data-narrow", narrow);
  root.toggleAttribute("data-tight", tight);
  root.toggleAttribute("data-compact", compact);
  root.toggleAttribute("data-short", short);
  root.toggleAttribute("data-tall", tall);
}

/**
 * The HUD's layout choices on the root, for style.css, hud.css and space.css: `data-buttons-hidden`, `data-chat-clear`,
 * `data-xp-colour`, `--chat-lines`. Played by touch, Comms always rests as its words alone: its casing would stand under
 * a thumb.
 */
export function applyHudLayout(settings: Pick<Settings, "hideButtons" | "chatLines" | "clearChat" | "xpColour">) {
  const root = document.documentElement;
  root.style.setProperty("--chat-lines", String(settings.chatLines));
  root.toggleAttribute("data-buttons-hidden", settings.hideButtons);
  root.toggleAttribute("data-chat-clear", settings.clearChat || touchMode());
  root.setAttribute("data-xp-colour", settings.xpColour);
}
