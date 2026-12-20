// A cabin jukebox's window (the interact key at a placed jukebox, out of build mode), small like a doorway's. Its owner
// sees Area music and every track they have collected, the one playing marked, and a click plays another for everyone
// aboard; a guest sees only what is playing.
import { MUSIC_TRACKS, type MusicTrack } from "../../shared/audio-content";
import { copyTable } from "../../shared/copy";
import { h, setHidden } from "./dom";
import { windowFrame, type WindowFrame } from "./window-frame";
import "./jukebox.css";

const JUKEBOX_TEXT = copyTable("jukebox window", "control", {
  JUKEBOX: "Jukebox",
  AREA_MUSIC: "Area music",
  PLAYING: "Playing",
  NONE: "Explore and hear music to collect tracks for it.",
});

export interface JukeboxView { playing: MusicTrack | null; tracks: readonly MusicTrack[] | null }

export class JukeboxPanel {
  readonly frame: WindowFrame;
  readonly root: HTMLElement;
  private readonly body = h("div.jukebox-menu");
  private drawn = "";

  constructor(private readonly handlers: { choose(track: MusicTrack | null): void; close(): void }) {
    this.frame = windowFrame({ name: "jukebox-panel", title: JUKEBOX_TEXT.JUKEBOX, place: "row", close: handlers.close, body: [this.body] });
    this.root = this.frame.root;
  }

  get open(): boolean { return !this.root.hidden; }

  /** Shows the window, or hides it (null). */
  update(view: JukeboxView | null) {
    setHidden(this.root, !view);
    if (!view) { this.drawn = ""; return; }
    const key = JSON.stringify(view);
    if (key === this.drawn) return;
    this.drawn = key;
    const name = (track: MusicTrack | null) => track === null ? JUKEBOX_TEXT.AREA_MUSIC : MUSIC_TRACKS[track];
    if (!view.tracks) {
      this.body.replaceChildren(h("div.jukebox-playing", null, h("span.jukebox-label", null, JUKEBOX_TEXT.PLAYING), h("span.jukebox-track", null, name(view.playing))));
      return;
    }
    const choice = (track: MusicTrack | null) => h("button.btn.jukebox-choice", {
      type: "button", "data-track": track ?? "area", "aria-pressed": String(track === view.playing),
      onclick: () => { if (track !== view.playing) this.handlers.choose(track); },
    }, name(track));
    this.body.replaceChildren(h("div.jukebox-choices", { "data-scroll": "" }, choice(null), ...view.tracks.map(choice)),
      ...view.tracks.length ? [] : [h("p.empty", null, JUKEBOX_TEXT.NONE)]);
  }
}
