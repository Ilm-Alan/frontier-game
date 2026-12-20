// Discontinuous travel and recovery fade through black, revealing only a playable destination.
// Camera switches (taking or leaving the helm) and continuing regional authority handoffs keep the frame uncovered.
import { createLoadingProgress, type LoadingProgress } from "../ui/loading";
import { setCover } from "../visibility";

/** Quick departure, softer reveal, with no minimum black hold. */
export const FADE = { outMs: 150, inMs: 250 } as const;

interface Transition {
  /** The black fills the screen; resolves true once it does, false if cancelled. */
  cover(ms?: number): Promise<boolean>;
  /** The black fades away; resolves true once clear, false if cancelled. */
  reveal(ms?: number): Promise<boolean>;
  /** Cancels any fade and removes the cover immediately when returning to the front door. */
  reset(): void;
  /** The next cover counts its arrival on `progress`, an indicator already on screen over it (boot's), instead of starting its own. */
  handOver(progress: LoadingProgress): void;
  /** Count this arrival's `total` units of resident work (a completion takes a task's weight), leaving one final unit for its first settled frame. */
  tasks(total: number): (weight?: number) => void;
  /** The black is up, going up, or still fading away. */
  readonly covered: boolean;
  /** Input waits only until the destination is playable, not for its reveal animation. */
  readonly blocking: boolean;
}

export function createTransition(element: HTMLElement): Transition {
  let covered = false;
  let blocking = false;
  let animation: Animation | null = null;
  let revealCompletion: Promise<boolean> | null = null;
  const own = createLoadingProgress(element.querySelector<HTMLElement>(".loading-orbit")!);
  let progress = own, handed: LoadingProgress | null = null;
  let settled: ((weight?: number) => void) | null = null;
  element.setAttribute("popover", "manual");
  function fade(to: number, ms: number): Promise<boolean> {
    const from = Number(getComputedStyle(element).opacity) || 0;
    animation?.cancel();
    animation = null;
    revealCompletion = null;
    element.hidden = false;
    if (!element.matches(":popover-open")) element.showPopover();
    element.style.opacity = String(to);
    // The projected overlays fade with the world they stand over: hidden once the black is up, back as it lifts.
    if (!to) setCover("worldLoading", false);
    if (ms === 0) {
      if (to) setCover("worldLoading", true);
      else {
        element.hidden = true;
        element.hidePopover();
        covered = false;
      }
      return Promise.resolve(true);
    }
    animation = element.animate([{ opacity: from }, { opacity: to }], { duration: ms, easing: to ? "ease-in" : "ease-out" });
    const current = animation;
    return current.finished.then(() => {
      if (current !== animation) return false;
      animation = null;
      revealCompletion = null;
      if (to) setCover("worldLoading", true);
      else {
        element.hidden = true;
        element.hidePopover();
        covered = false;
      }
      return true;
    }, () => false);
  }
  return {
    get covered() {
      return covered;
    },
    get blocking() {
      return blocking;
    },
    cover(ms = FADE.outMs) {
      settled = null;
      if (handed) setCover("worldLoading", true);
      covered = true;
      blocking = true;
      if (handed) {
        // The cover that owns the handed indicator is already up; this veil promoted over it would hide the indicator
        // until the reveal. Its reveal still runs (transparent) so `covered` holds through that cover's own fade.
        progress = handed;
        handed = null;
        return Promise.resolve(true);
      }
      progress = own;
      progress.start(2000);
      return fade(1, ms);
    },
    reveal(ms = FADE.inMs) {
      if (!covered) return Promise.resolve(true);
      blocking = false;
      settled = null;
      const finishing = progress;
      progress = own;
      if (revealCompletion) return revealCompletion;
      // Whatever was left is done: the Moon closes its orbit, then the cover fades with the full orbit on it. A cover
      // laid again meanwhile takes the screen back, and this reveal stands down.
      const completion: Promise<boolean> = finishing.finish()
        .then(() => {
          if (completion !== revealCompletion) return false;
          const fading = fade(0, ms);
          // `fade` lets go of the reveal it may be cancelling; this one carries on, so a repeated reveal joins it.
          revealCompletion = completion;
          return fading;
        })
        .then(clear => {
          // A cover that cancelled this reveal has started its own indicator; only a finished reveal puts this one away.
          if (clear) finishing.stop();
          return clear;
        });
      revealCompletion = completion;
      return completion;
    },
    handOver(next) {
      handed = next;
    },
    tasks(total) {
      settled = progress.tasks(total + 1);
      return settled;
    },
    reset() {
      progress.stop();
      progress = own;
      handed = null;
      settled = null;
      element.hidePopover();
      setCover("worldLoading", false);
      covered = false;
      blocking = false;
      animation?.cancel();
      animation = null;
      revealCompletion = null;
      element.style.opacity = "0";
      element.hidden = true;
    },
  };
}

/** A playable destination needs two submitted frames and successful readiness; obsolete arrivals resolve false. */
export function afterSettled(renderer: { readonly settling: boolean }, current: () => boolean): Promise<boolean> {
  const { promise, resolve, reject } = Promise.withResolvers<boolean>();
  let frames = 2;
  const tick = () => {
    if (!current()) { resolve(false); return; }
    try {
      if (--frames > 0 || renderer.settling) requestAnimationFrame(tick);
      else resolve(true);
    } catch (error) {
      reject(error);
    }
  };
  requestAnimationFrame(tick);
  return promise;
}
