import { describe, expect, test } from "bun:test";
import { Mouselook } from "../../src/client/input/mouselook";

/** A browser's pointer lock, as far as the controller meets it: it answers a request when the test says so. */
function lock() {
  const log: string[] = [];
  const said: string[] = [];
  const page = { activation: true };
  const mouselook: Mouselook = new Mouselook({ request: () => void log.push("request"), exit: () => void log.push("exit") }, {
    now: () => 0, activation: () => page.activation,
    refused: () => void said.push("try again"),
  });
  return {
    mouselook, log, said, page,
    /** The browser grants the lock. */
    grant() { mouselook.locked(); },
    /** The browser ends the lock itself: its Esc, a lost window or a scene change. */
    browserEnds() { mouselook.unlocked(); },
    /** The lock ending that our own exit asked for. */
    exited() { mouselook.unlocked(); },
    /** On and locked. */
    on() { mouselook.toggle(); mouselook.locked(); },
  };
}

describe("Mouselook is the player's to turn on and off", () => {
  test("the button or its key asks; it is lit at once, steering when the lock is granted, and asking again turns it off", () => {
    const { mouselook, log, grant, exited } = lock();
    const changes: boolean[] = [];
    mouselook.onChange(() => changes.push(mouselook.on));
    mouselook.toggle();
    expect(mouselook.engaged).toBe(true);
    expect(mouselook.on).toBe(false);
    grant();
    expect(mouselook.on).toBe(true);
    mouselook.toggle();
    exited();
    expect(mouselook.engaged).toBe(false);
    expect(mouselook.on).toBe(false);
    expect(log).toEqual(["request", "exit"]);
    expect(changes.at(-1)).toBe(false);
  });

  test("its key beneath an open window closes the window and steers, turned on or picked up again; with nothing to close it turns off", () => {
    const { mouselook, log, grant, exited } = lock();
    // Off, a window open: the key closes it and turns Mouselook on.
    let closed = 0;
    mouselook.toggle(() => { closed++; return true; });
    grant();
    expect(mouselook.on).toBe(true);
    // Steering, nothing is closed: the key turns it off.
    mouselook.toggle(() => { closed++; return true; });
    exited();
    expect(closed).toBe(1);
    expect(mouselook.engaged).toBe(false);
    // On beneath a window: the key closes the window and Mouselook stays on, locking again as the window goes.
    mouselook.toggle();
    grant();
    mouselook.suspend(true);
    exited();
    mouselook.toggle(() => true);
    expect(mouselook.engaged).toBe(true);
    mouselook.suspend(false);
    grant();
    expect(mouselook.on).toBe(true);
    // On beneath something the key cannot close: it turns off.
    mouselook.suspend(true);
    exited();
    mouselook.toggle(() => false);
    expect(mouselook.engaged).toBe(false);
    expect(log.filter(entry => entry === "request")).toHaveLength(3);
  });
});

describe("what needs the cursor suspends it, and it resumes", () => {
  test("the mode and the lit button stay; the lock is given back and the mouse does nothing; resumed with a gesture it re-locks at once", () => {
    const { mouselook, log, grant, exited } = lock();
    mouselook.toggle();
    grant();
    mouselook.suspend(true);
    exited();
    expect(mouselook.engaged).toBe(true);
    expect(mouselook.on).toBe(false);
    expect(mouselook.suspended).toBe(true);
    mouselook.suspend(false);
    expect(log).toEqual(["request", "exit", "request"]);
    grant();
    expect(mouselook.on).toBe(true);
    expect(mouselook.suspended).toBe(false);
  });

  test("resumed with no gesture (an Esc closed the window) it turns off and asks nothing", () => {
    const { mouselook, log, page, grant, exited } = lock();
    mouselook.toggle();
    grant();
    mouselook.suspend(true);
    exited();
    page.activation = false;
    mouselook.suspend(false);
    expect(log).toEqual(["request", "exit"]);
    expect(mouselook.engaged).toBe(false);
    expect(mouselook.suspended).toBe(false);
  });

  test("a refused resume turns it off and says so", () => {
    const { mouselook, said, grant, exited } = lock();
    mouselook.toggle();
    grant();
    mouselook.suspend(true);
    exited();
    mouselook.suspend(false);
    mouselook.refused();
    expect(mouselook.engaged).toBe(false);
    expect(said).toHaveLength(1);
  });
});

describe("a lost lock", () => {
  test("a lock the browser ends itself (Esc, a scene change, the window's focus) turns it off; the Esc keydown that follows is Mouselook's", () => {
    const { mouselook, browserEnds, grant } = lock();
    mouselook.toggle();
    grant();
    browserEnds();
    expect(mouselook.engaged).toBe(false);
    expect(mouselook.on).toBe(false);
    expect(mouselook.escape()).toBe(true);
    expect(mouselook.escape()).toBe(false);
  });
});

describe("Esc", () => {
  test("an Esc keydown while locked only ends Mouselook; the next Esc is the game's", () => {
    const { mouselook, grant, exited } = lock();
    mouselook.toggle();
    grant();
    expect(mouselook.escape()).toBe(true);
    exited();
    expect(mouselook.engaged).toBe(false);
    expect(mouselook.escape()).toBe(false);
  });

  test("Esc while a window suspends it only turns Mouselook off; the window's Esc is the next one", () => {
    const { mouselook, log, grant, exited } = lock();
    mouselook.toggle();
    grant();
    mouselook.suspend(true);
    exited();
    expect(mouselook.escape()).toBe(true);
    expect(mouselook.engaged).toBe(false);
    expect(mouselook.escape()).toBe(false);
    mouselook.suspend(false);
    expect(log).toEqual(["request", "exit"]);
  });
});

describe("the browser refusing the lock", () => {
  test("a refused first ask leaves it off and says so; it may be asked again", () => {
    const { mouselook, log, said, grant } = lock();
    mouselook.toggle();
    mouselook.refused();
    expect(mouselook.engaged).toBe(false);
    expect(said).toHaveLength(1);
    mouselook.toggle();
    grant();
    expect(mouselook.on).toBe(true);
    expect(log).toEqual(["request", "request"]);
  });
});
