// Mouselook: the pointer locked to the game and hidden, the mouse turning the view (on foot, in the cabin) or the camera and,
// through the flight model, the ship (helm). The one place the client locks the pointer: the player asks for it (the
// Menu's Mouselook toggle or its key), so Chrome's "Press Esc to show your cursor" banner appears only when it engages.
//
// Mouselook is never on without the lock unless something needing the cursor (a window, the map, a dialog, a defeat, the title)
// SUSPENDS it: the mode stays on, the lock is given back and the cursor shows, and when the last such surface goes
// the lock is asked for again. Chrome grants a lock only to a user gesture (transient activation), so a resume with none (a surface
// that closed by itself) turns it off. So does a refused ask, and any lock the browser ends itself: the player's Esc, a scene
// change, a load, the window losing focus. There is no state that waits for a click.
//
// Esc turns Mouselook off before it does anything else, suspended too: a window open over it stays open (its own key closes it).
// Chrome takes Esc itself while the pointer is locked: it ends the lock, and the keydown may or may not also reach the page.
// `escape` answers for the page's Esc handling so that press only leaves Mouselook and never also closes or opens anything.

/** What locking the pointer takes; the browser's, or a stand-in under test. */
export interface PointerPort {
  /** Asks the browser to lock the pointer; the answer arrives as `Mouselook.locked()` or `Mouselook.refused()`. */
  request(): void;
  /** Gives the pointer back. */
  exit(): void;
}

/** What the browser tells the controller about the page. */
export interface MouselookHost {
  /** The clock, ms. */
  now(): number;
  /** The page has a user gesture to spend: a lock request would be granted (transient activation). */
  activation(): boolean;
  /** The browser refused a lock the player's gesture asked for (it holds off about a second after an Esc). */
  refused(): void;
}

/** After the browser ends the lock on Esc, an Esc keydown this soon (ms) is that same press. */
const SAME_PRESS_MS = 150;

export type LookListener = (dx: number, dy: number, seconds: number) => void;
export type ButtonListener = (button: number, down: boolean) => void;

export class Mouselook {
  private mode = false;
  private held = false;
  private away = false;
  private asking = false;
  /** We ended the lock ourselves: its change event is not the browser's Esc. */
  private leaving = false;
  private browserEndedAt = -Infinity;
  private readonly looks = new Set<LookListener>();
  private readonly buttons = new Set<ButtonListener>();
  private readonly changes = new Set<() => void>();

  constructor(private readonly port: PointerPort, private readonly host: MouselookHost) {}

  /** The player has Mouselook on, whether or not the pointer is locked at this moment. */
  get engaged(): boolean {
    return this.mode;
  }

  /** Mouselook is steering: on, the pointer locked, nothing needing the cursor. */
  get on(): boolean {
    return this.mode && this.held && !this.away;
  }

  /** On but not steering: something needs the cursor, or the lock is being asked for. */
  get suspended(): boolean {
    return this.mode && !this.on;
  }

  /** The mouse moved `dx`, `dy` pixels at `seconds` while locked. */
  onLook(listener: LookListener): () => void {
    this.looks.add(listener);
    return () => void this.looks.delete(listener);
  }

  /** A mouse button went down or up while locked. */
  onButton(listener: ButtonListener): () => void {
    this.buttons.add(listener);
    return () => void this.buttons.delete(listener);
  }

  /** Anything about it changed: engaged, steering, suspended. */
  onChange(listener: () => void): () => void {
    this.changes.add(listener);
    return () => void this.changes.delete(listener);
  }

  /**
   * Its key, which never turns it on or off unseen beneath something open. Steering, it turns off. Otherwise `clear`
   * first closes what needs the cursor (true when it closed anything) and the mouse steers: turned on, or picked up
   * again when it was on beneath that. On with nothing to close (the lock still asked for, a defeat), it turns off.
   */
  toggle(clear: () => boolean = () => false) {
    if (this.on) return this.drop();
    const cleared = clear();
    if (!this.mode) this.engage();
    else if (!cleared) this.drop();
  }

  /** The player turns it on (a gesture): the lock is asked for, and a refusal leaves it off. */
  engage() {
    if (this.mode) return;
    this.mode = true;
    this.announce();
    if (this.away || this.held || this.asking) return;
    this.ask();
  }

  /** The player turns it off. Safe when off already. */
  drop() {
    if (!this.mode) return;
    this.mode = false;
    this.asking = false;
    this.release();
    this.announce();
  }

  /**
   * Something that needs the cursor shows (`on`) or the last such thing is gone. Suspended, the lock is given back; resumed, it is
   * asked for again if there is a gesture to spend, else Mouselook turns off.
   */
  suspend(on: boolean) {
    if (on === this.away) return;
    this.away = on;
    if (on) {
      this.asking = false;
      this.release();
    } else if (this.mode) {
      if (this.host.activation()) this.ask();
      else this.mode = false;
    }
    this.announce();
  }

  /** The browser locked the pointer (`pointerlockchange`, locked). */
  locked() {
    this.asking = false;
    if (!this.mode || this.away) {
      // A lock nobody wants any more: hand it back.
      this.leaving = true;
      this.port.exit();
      return;
    }
    this.held = true;
    this.announce();
  }

  /**
   * The pointer lock ended (`pointerlockchange`, unlocked): by us, or by the browser (the player's Esc, a scene change, the window
   * losing focus). One the browser ended turns Mouselook off; after an Esc the keydown may never reach the page.
   */
  unlocked() {
    const asked = this.leaving;
    this.leaving = false;
    this.held = false;
    if (!asked && this.mode && !this.away) {
      this.mode = false;
      this.browserEndedAt = this.host.now();
    }
    this.announce();
  }

  /** The browser would not lock the pointer (`pointerlockerror`): Mouselook turns off and the player is told. */
  refused() {
    if (!this.asking) return;
    this.asking = false;
    if (this.mode) {
      this.mode = false;
      this.announce();
    }
    this.host.refused();
  }

  /**
   * The page's Esc handling asks first: true when this Esc was Mouselook's (it turned Mouselook off now, suspended or not, or the
   * browser just ended the lock) and must do nothing else. The next Esc is the page's.
   */
  escape(): boolean {
    if (this.mode) {
      this.drop();
      return true;
    }
    if (this.host.now() - this.browserEndedAt < SAME_PRESS_MS) {
      this.browserEndedAt = -Infinity;
      return true;
    }
    return false;
  }

  /** Mouse movement from the page, forwarded only while steering. */
  moved(dx: number, dy: number, seconds: number) {
    if (!this.on) return;
    for (const listener of this.looks) listener(dx, dy, seconds);
  }

  /** A mouse button from the page, forwarded only while steering. */
  pressed(button: number, down: boolean) {
    if (!this.on) return;
    for (const listener of this.buttons) listener(button, down);
  }

  private ask() {
    this.asking = true;
    this.port.request();
  }

  /** Gives the pointer back if it is held. */
  private release() {
    if (!this.held) return;
    this.leaving = true;
    this.held = false;
    this.port.exit();
  }

  private announce() {
    for (const listener of this.changes) listener();
  }
}

/** Mouselook on the browser's pointer lock: `target` takes the lock, `doc` carries its events. Returns it and how to undo the wiring. */
export function bindMouselook(target: HTMLElement, hooks: Pick<MouselookHost, "refused">, doc: Document = document): { mouselook: Mouselook; dispose(): void } {
  const mouselook = new Mouselook({
    request: () => {
      try {
        // Chrome answers with a promise too; the change and error events below are the answer either way.
        const asked = (target.requestPointerLock() as unknown) as Promise<void> | undefined;
        asked?.catch(() => {});
      } catch {
        mouselook.refused();
      }
    },
    exit: () => doc.exitPointerLock(),
  }, {
    now: () => performance.now(),
    activation: () => navigator.userActivation?.isActive ?? true,
    ...hooks,
  });
  const abort = new AbortController(), { signal } = abort;
  doc.addEventListener("pointerlockchange", () => {
    if (doc.pointerLockElement === target) mouselook.locked();
    else mouselook.unlocked();
  }, { signal });
  doc.addEventListener("pointerlockerror", () => mouselook.refused(), { signal });
  doc.addEventListener("mousemove", (event) => mouselook.moved(event.movementX, event.movementY, event.timeStamp / 1000), { signal });
  // The page's own buttons never take a click while the pointer is locked; the game's ability keys do.
  doc.addEventListener("mousedown", (event) => {
    if (!mouselook.on) return;
    event.preventDefault();
    mouselook.pressed(event.button, true);
  }, { signal, capture: true });
  doc.addEventListener("mouseup", (event) => {
    if (!mouselook.on) return;
    event.preventDefault();
    mouselook.pressed(event.button, false);
  }, { signal, capture: true });
  doc.addEventListener("contextmenu", (event) => { if (mouselook.on) event.preventDefault(); }, { signal, capture: true });
  return { mouselook, dispose: () => abort.abort() };
}
