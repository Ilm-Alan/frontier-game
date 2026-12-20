// Speech bubbles over whoever said a LOCAL line: on foot over the speaker's head (view/labels.ts), at the helm over
// their ship (space/index.ts). A compact bubble at the interface scale: a Sofia Sans name tag over wrapping speech with a tail
// toward the speaker, fading over the last half-second of its newest line. Callers decide where and whether it shows.
import { cssZoom } from "../hud/dom";

export interface BubbleLine {
  author: string;
  text: string;
  channel: "LOCAL" | "PARTY" | "GLOBAL";
  /** Client clock time (performance.now() ms) at which this line stops showing. */
  until: number;
}

/** How long a spoken line stays over its speaker, ms. */
export const SPEECH_MS = 9000;
/** Bubble dimensions in CSS px: a compact name label over wrapping speech, with a tail toward the speaker. */
const BODY = { padX: 12, padY: 8, outline: 1, font: 14, line: 20, maxWidth: 280 } as const;
const TAG = { padX: 8, height: 24, outline: 1, font: 12 } as const;
const TAIL = { width: 14, height: 9 } as const;
/** The gap between a bubble's name tag and its body, and between a bubble and the nameplate under it, CSS px. */
export const SPEECH_GAP = 4;
const FACE = "var(--font)";
const PANEL = "var(--panel)";
const CHALK = "var(--text)";
const channelColor: Record<BubbleLine["channel"], string> = { LOCAL: CHALK, PARTY: "var(--party)", GLOBAL: CHALK };
/** A bubble fades out over the last this many ms of its newest line. */
const FADE_MS = 500;

interface Bubble {
  element: HTMLDivElement;
  tag: HTMLDivElement;
  body: HTMLDivElement;
  lines: BubbleLine[];
  /** Content key: the DOM is rebuilt only when this changes. */
  key: string;
  /** The opacity it last drew (FADE_MS). */
  opacity: string;
}

/** The bubbles' own look, once per document, in fixed CSS px. */
function speechStyle() {
  if (document.getElementById("engine-speech-style")) return;
  const style = document.createElement("style");
  style.id = "engine-speech-style";
  style.textContent = `
.bubble-layer { position: absolute; inset: 0; pointer-events: none; zoom: var(--ui-scale, 1); }
.bubble { position: absolute; top: 0; left: 0; display: flex; flex-direction: column; align-items: center; gap: ${SPEECH_GAP}px;
  max-width: ${BODY.maxWidth}px; padding-bottom: ${TAIL.height}px; font-family: ${FACE}; text-align: center; }
.bubble-tag { box-sizing: border-box; min-height: ${TAG.height}px; max-width: 100%; padding: 0 ${TAG.padX}px; border: ${TAG.outline}px solid var(--frame);
  border-radius: var(--control-radius); background: ${PANEL}; color: ${CHALK}; font: 600 ${TAG.font}px/${TAG.height - 2 * TAG.outline}px ${FACE};
  overflow-wrap: anywhere; }
.bubble-body { position: relative; box-sizing: border-box; max-width: ${BODY.maxWidth}px;
  padding: ${BODY.padY}px ${BODY.padX}px; border: ${BODY.outline}px solid var(--frame); border-radius: var(--control-radius);
  background: ${PANEL}; font: 400 ${BODY.font}px/${BODY.line}px ${FACE}; }
.bubble-body p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.bubble-body::after { content: ""; position: absolute; left: 50%; bottom: ${-TAIL.height}px; width: ${TAIL.width}px; height: ${TAIL.height}px;
  translate: -50% 0; background: var(--frame); clip-path: polygon(0 0, 100% 0, 50% 100%); }
.bubble-body::before { content: ""; position: absolute; left: 50%; bottom: ${-TAIL.height + BODY.outline + 1}px; z-index: 1;
  width: ${TAIL.width - 2 * BODY.outline}px; height: ${TAIL.height - BODY.outline}px; translate: -50% 0; background: ${PANEL};
  clip-path: polygon(0 0, 100% 0, 50% 100%); }
`;
  document.head.append(style);
}

/**
 * The speech bubbles in `parent`, by speaker id. Each frame: `begin`, then per speaker `speaking` (drops lines past
 * their time) and either `show` at its projected anchor or `hide`; `sweep` drops speakers no longer present.
 */
export function createSpeech(parent: HTMLElement) {
  speechStyle();
  const root = document.createElement("div");
  root.className = "bubble-layer";
  parent.append(root);
  const bubbles = new Map<string, Bubble>();
  let zoom = 1;

  function drop(id: string) {
    const bubble = bubbles.get(id);
    if (!bubble) return;
    bubble.element.remove();
    bubbles.delete(id);
  }

  return {
    /** Adds a line over speaker `id`. */
    say(id: string, line: BubbleLine) {
      let bubble = bubbles.get(id);
      if (!bubble) {
        const element = document.createElement("div");
        element.className = "bubble";
        element.hidden = true;
        const tag = document.createElement("div"), body = document.createElement("div");
        tag.className = "bubble-tag";
        body.className = "bubble-body";
        element.append(tag, body);
        root.append(element);
        bubble = { element, tag, body, lines: [], key: "", opacity: "" };
        bubbles.set(id, bubble);
      }
      bubble.lines.push(line);
    },
    /** The speakers with a bubble. */
    speakers(): IterableIterator<string> {
      return bubbles.keys();
    },
    /** Reads the layer's zoom once for this frame's placements. */
    begin() {
      zoom = cssZoom(root);
    },
    /** Whether `id` still has a line to show at `now`; spent lines go. */
    speaking(id: string, now: number): boolean {
      const bubble = bubbles.get(id);
      if (!bubble) return false;
      if (bubble.lines.some(line => line.until <= now)) bubble.lines = bubble.lines.filter(line => line.until > now);
      return bubble.lines.length > 0;
    },
    /**
     * Shows `id`'s bubble named `name` (null: its newest line's author), its tail's tip at viewport CSS px (`x`, `y`)
     * less `lift` of the layer's px, drawn over bubbles with a lower `stack`; `fade` (0–1) dims it as its speaker leaves sight.
     */
    show(id: string, name: string | null, x: number, y: number, stack: number, now: number, lift = 0, fade = 1) {
      const bubble = bubbles.get(id);
      if (!bubble?.lines.length) return;
      name ??= bubble.lines.at(-1)!.author;
      const key = `${name}\u0000${bubble.lines.map(line => `${line.channel}\u0001${line.author}\u0001${line.text}`).join("\u0002")}`;
      if (key !== bubble.key) {
        bubble.key = key;
        bubble.tag.textContent = name;
        bubble.body.replaceChildren(...bubble.lines.map(line => {
          const row = document.createElement("p");
          row.textContent = line.text;
          row.style.color = channelColor[line.channel];
          return row;
        }));
      }
      bubble.element.style.transform = `translate(${(x / zoom).toFixed(1)}px, ${(y / zoom - lift).toFixed(1)}px) translate(-50%, -100%)`;
      bubble.element.style.zIndex = String(stack);
      const opacity = (Math.min(1, (bubble.lines.at(-1)!.until - now) / FADE_MS) * fade).toFixed(2);
      if (opacity !== bubble.opacity) bubble.element.style.opacity = bubble.opacity = opacity;
      if (bubble.element.hidden) bubble.element.hidden = false;
    },
    hide(id: string) {
      const bubble = bubbles.get(id);
      if (bubble && !bubble.element.hidden) bubble.element.hidden = true;
    },
    /** Drops `id`'s bubble at once. */
    drop,
    /** Drops every bubble whose speaker is not `present` or that has no line left. */
    sweep(present: (id: string) => boolean) {
      for (const [id, bubble] of bubbles) if (!present(id) || !bubble.lines.length) drop(id);
    },
    /** Drops every bubble (a new scene, a new session). */
    clear() {
      for (const id of [...bubbles.keys()]) drop(id);
    },
    dispose() {
      bubbles.clear();
      root.remove();
    },
  };
}
