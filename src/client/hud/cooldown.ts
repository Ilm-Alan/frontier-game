import { countdown } from "../../shared/format";
import { setData, setFraction, setText } from "./dom";

/** An action-bar cooldown with this little left (ms) shows only its sweep, no number. */
export const SWEEP_ONLY_MS = 1500;

/** Inventory and action-bar consumables read the same server clock and shared cooldown. */
export function showCooldown(root: HTMLElement, timer: HTMLElement, cooldown: { startAt: number; endsAt: number } | undefined, now: number) {
  const left = cooldown ? Math.max(0, cooldown.endsAt - now) : 0;
  setData(root, "state", left > 0 ? "waiting" : null);
  setFraction(root, "--sweep", left > 0 ? left / Math.max(1, cooldown!.endsAt - cooldown!.startAt) : 0);
  setText(timer, left > 0 ? countdown(left) : "");
}
