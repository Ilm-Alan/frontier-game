import { copyTable } from "../../shared/copy";
import { keyHint, keyLabel, onBindingsChange, UNBOUND, type Action } from "../input/bindings";
import { onTouchMode, touchMode } from "../input/touch-mode";
import type { BuildKeys } from "./decorate";
import { h, setHidden } from "./dom";

const KEY_TEXT = copyTable("build mode keys", "control", {
  TURN: "Turn", REMOVE: "Remove", PUT_BACK: "Put back", CANCEL: "Cancel",
});

export class BuildKeyLine {
  readonly root = h("div.build-keys", { hidden: true });
  private keys: BuildKeys | null = null;
  private drawn = "";

  constructor() {
    onBindingsChange(() => this.draw());
    onTouchMode(() => this.draw());
  }

  /** What the keys would do now (null: nothing, or out of build mode). */
  update(keys: BuildKeys | null) {
    this.keys = keys;
    this.draw();
  }

  private draw() {
    const keys = this.keys;
    type Cue = { label: string; caps: string[]; press: Action | "escape" };
    const bound = (...actions: Action[]) => actions.map(keyHint).filter(cap => cap !== UNBOUND);
    // A key left unbound has no cap, and a cue with none is gone.
    const cues: Cue[] = !keys ? [] : [
      ...keys.turn ? [{ label: KEY_TEXT.TURN, caps: bound("decorRotate", "decorRotateFine"), press: "decorRotate" as const }] : [],
      ...keys.remove ? [{ label: KEY_TEXT.REMOVE, caps: bound("decorRemove"), press: "decorRemove" as const }] : [],
      ...keys.back && touchMode() ? [{ label: KEY_TEXT[keys.back], caps: [keyLabel("Escape")], press: "escape" as const }] : [],
    ].filter(cue => cue.caps.length);
    const key = JSON.stringify(cues);
    if (key === this.drawn) return;
    this.drawn = key;
    setHidden(this.root, !cues.length);
    this.root.replaceChildren(...cues.map(({ label, caps, press }) => h("span.build-key", { "data-press": press }, ...caps.map(cap => h("kbd", null, cap)), label)));
  }
}
