// What may hide what, and how near a label must be to draw: one place for both. The player's rule: the
// HUD never hides a surface on its own and what one surface shows never moves another, so every thing that may hide
// another is listed here with what it hides, and callers read the answer from here: the covers (`COVERS`, `setCover`),
// the scene's regions (`sceneShows`), the helm's HUD (`helmHudShown`, `helmTargetShown`), a conversation over
// the prompt that opened it (`conversationHidesPrompt`) and how far a label draws (`Range`, `limit`). A hide a feature
// keeps for its own state (a window's own open flag) is not cross-feature and stays with the feature.
import { LOCAL_RANGE } from "../shared/protocol/entities";

/**
 * Covers: a cover is a data attribute on `host` that a stylesheet selects (style.css) to hide `hides`. They are set and
 * cleared only through `setCover`, and the layout (hud/layout.ts) re-measures when any of them changes.
 */
export const COVERS = {
  /** The scene fade's black is up or lifting (scenes/transition.ts): projected overlays stand over the world and go with it. */
  worldLoading: { attribute: "data-world-loading", host: "body", hides: "projected overlays (world markers, helm markers, helm speech)" },
  /** The loading cover (`#loading`) is up (ui/loading.ts): the same overlays, since a `:has()` on the cover would restyle the page. */
  loadingCover: { attribute: "data-loading-cover", host: "body", hides: "projected overlays (world markers, helm markers, helm speech)" },
  /** Recording only (the trailer, the dev HUD toggle): every layer over the canvas, layout untouched. */
  recording: { attribute: "data-ui-hidden", host: "body", hides: "every layer over the canvas" },
} as const;
export type Cover = keyof typeof COVERS;
/** The attributes the covers use, for an observer that must notice any of them change. */
export const COVER_ATTRIBUTES: readonly string[] = Object.values(COVERS).map(entry => entry.attribute);

/** Puts `kind`'s cover up or lifts it (on `host`, by default the cover's own). */
export function setCover(kind: Cover, on: boolean, host: Element | null = document.querySelector(COVERS[kind].host)): void {
  host?.toggleAttribute(COVERS[kind].attribute, on);
}

/**
 * What a scene never shows (hud/layout.ts): the ground's target frame, the captain's centred frame, ability bar, defeat
 * card, interact prompt and cast bar stand only on foot (`scene` is the HUD source's `data-scene`), the decor bar only
 * aboard (in build mode: the bar hides itself otherwise), and the captain's frame is the ship's at the helm.
 */
const ZONE_ONLY = ".bottom-centre, .self-bar, .target-frame:not(.space-target-frame), .defeat, .interact-prompt, .cast-bar";
const CABIN_ONLY = ".decor-dock";
const NOT_AT_HELM = ".top-left";
export function sceneShows(region: Element, scene: string | undefined): boolean {
  return (!region.matches(ZONE_ONLY) || scene === "zone") && (!region.matches(CABIN_ONLY) || scene === "interior")
    && (!region.matches(NOT_AT_HELM) || scene !== "helm");
}

/**
 * What a cover does to the tutorial (scenes/game.ts). `HIDE`: no session or a hidden shell (the front door), or the black
 * fully up (`dark`), so its cues are gone. `HOLD`: the game is between places, a fade's black coming down or going away,
 * a beam, a snapshot loading or a shard's handover (a region's own handover, in flight, keeps the view): the tutorial
 * judges nothing, since the session may already name the next place while the old scene still stands, and what it drew
 * stays until the black covers it like the rest of the HUD, while the interact prompt that started the beam still shows.
 * Once hidden it stays hidden until uncovered, so the black lifting never shows the last place's cues.
 */
export function tutorialCover(game: { inSession: boolean; shellHidden: boolean; dark: boolean; faded: boolean; beaming: boolean; applying: boolean; transferring: boolean; continuingRegion: boolean }): "HIDE" | "HOLD" | null {
  if (!game.inSession || game.shellHidden || game.dark) return "HIDE";
  return game.faded || game.beaming || game.applying || game.transferring && !game.continuingRegion ? "HOLD" : null;
}

/** A race's prompt stands while a beacon is in reach, beside its card, and gives way to a start or leave under way. */
export function racePromptShown(race: { active: boolean; nearby: boolean; pending: boolean }): boolean {
  return race.active && race.nearby && !race.pending;
}

/**
 * The helm's HUD shows while the helm is the scene, and the target's frame unless the ship is disabled. `wanted` is the
 * recording toggle, `active` that the helm is the scene, `derelict` a disabled ship.
 */
export const helmHudShown = (wanted: boolean, active: boolean): boolean => wanted && active;
export const helmTargetShown = (wanted: boolean, active: boolean, derelict: boolean): boolean => helmHudShown(wanted, active) && !derelict;

/**
 * A conversation's window replaces the prompt that opened it (hud/index.ts): the prompt is gone while a fight, a cast
 * or a loot window has the captain busy, and while the one it would talk to is already in the window, where F answers
 * the panel. `talkingTo` is the contact whose window is open, `promptNpc` the contact the prompt is for.
 */
export const conversationHidesPrompt = (busy: boolean, talkingTo: string | undefined, promptNpc: string | undefined): boolean =>
  busy || (!!talkingTo && promptNpc === talkingTo);

/**
 * Range: a thing is drawn within `enter` metres and, once drawn, until it passes `enter + hold`, so one on the edge never
 * flickers. Nameplates, the quest marks on them, bubbles and the helm's markers all decide this one way (`limit`: the
 * farthest a thing is drawn, given whether it was drawn last time); they differ in these numbers and in `basis`, what
 * the metres are measured from (`measured`). The helm's entry reach is its kind's own (enemies, rocks, ships, places:
 * space/markers.ts), its hold one number.
 */
export interface Range {
  readonly enter: number;
  readonly hold: number;
  /** "eye": the camera's eye, straight line in 3D. "captain": the captain's (or ship's) place, flat on the ground plane on foot. */
  readonly basis: "eye" | "captain";
}
/**
 * On foot, a nameplate and the quest mark it carries: as far as local chat carries from the captain, held 5 m beyond
 * (view/labels.ts). The target's stands at any distance.
 */
export const PLATE_RANGE: Range = { enter: LOCAL_RANGE.ground, hold: 5, basis: "captain" };
/** On foot, a speech bubble: as far as local chat from the camera's eye, and no hold (a line ends where the voice does). */
export const BUBBLE_RANGE: Range = { enter: LOCAL_RANGE.ground, hold: 0, basis: "eye" };
/** At the helm, a marker keeps 100 m beyond whatever reach its kind enters at. */
export const HELM_HOLD = 100;
export const helmRange = (enter: number): Range => ({ enter, hold: HELM_HOLD, basis: "captain" });

/** The distance a `range` is measured as: the camera's `eye` distance or the `captain`'s, by its basis. */
export const measured = (range: Range, eye: number, captain: number): number => range.basis === "eye" ? eye : captain;
/** The extra reach a thing already drawn keeps. */
export const slack = (drawn: boolean, hold: number): number => drawn ? hold : 0;
/** The farthest a thing is drawn: `range.enter`, and `range.hold` more while it already is. */
export const limit = (drawn: boolean, range: Range): number => range.enter + slack(drawn, range.hold);
