import { describe, expect, test } from "bun:test";
import { ABILITY_ACTIONS, ACTION_IDS, actionFor, conflicts, defaultBindings, rebind, repairBindings, resetAction, setBindings, type Bindings } from "../../src/client/input/bindings";
import { BAR_ROW } from "../../src/shared/content";
import { effectiveUiScale, parseSettings } from "../../src/client/input/settings";

/** Every key held twice where both holders are read. */
function clashes(bindings: Bindings) {
  return ACTION_IDS.flatMap((id) => ([0, 1] as const).flatMap((slot) => {
    const code = bindings[id][slot];
    return code ? conflicts(bindings, id, slot, code) : [];
  }));
}

describe("key bindings", () => {
  test("every action but the bar's second row has a default key, and on foot and at the helm share keys without a clash", () => {
    const b = defaultBindings();
    expect(ACTION_IDS.filter((id) => !b[id][0])).toEqual(ABILITY_ACTIONS.slice(BAR_ROW));
    // On foot and at the helm share keys; nothing that is read in the same place does.
    expect(clashes(b)).toEqual([]);
  });

  test("a key used on foot and at the helm conflicts with an everywhere action in both, and with an on-foot one only on foot", () => {
    const b = defaultBindings();
    expect(conflicts(b, "interact", 0, "KeyW").map(({ action }) => action).sort()).toEqual(["flightPitchDown", "moveForward"]);
    expect(conflicts(b, "flightThrottleDown", 0, "KeyW")).toEqual([{ action: "flightPitchDown", slot: 0 }]);
    expect(conflicts(b, "chat", 0, "KeyW").map(({ action }) => action).sort()).toEqual(["flightPitchDown", "moveForward"]);
    // Enter is free for both, so both take it.
    const { bindings } = rebind(b, "chat", 0, "KeyW");
    expect([bindings.moveForward[0], bindings.flightPitchDown[0]]).toEqual(["Enter", "Enter"]);
    expect(clashes(bindings)).toEqual([]);
  });

  test("a swap that would clash again leaves the displaced binding unbound", () => {
    // Forward gives up W for Enter; W still pitches at the helm, so chat cannot take it.
    const { bindings, displaced } = rebind(defaultBindings(), "moveForward", 0, "Enter");
    expect(bindings.moveForward[0]).toBe("Enter");
    expect(bindings.chat[0]).toBeNull();
    expect(displaced).toEqual([{ action: "chat", slot: 0, code: null }]);
    expect(clashes(bindings)).toEqual([]);
  });

  test("a corrupt stored map keeps each valid key and gives only the bad slots their defaults", () => {
    const repaired = repairBindings({
      interact: ["KeyF", "Escape"],
      bag: ["KeyF", null],
      teleport: ["KeyT", null],
      jump: "Space",
      map: ["KeyM", 7],
      chat: [null, null],
    });
    expect(repaired.interact).toEqual(["KeyF", null]);
    // The duplicate F goes to its first holder; the other falls back to its own default and keeps its stored unbinding.
    expect(repaired.bag).toEqual([defaultBindings().bag[0], null]);
    expect("teleport" in repaired).toBe(false);
    expect(repaired.jump).toEqual(defaultBindings().jump);
    expect(repaired.map).toEqual(["KeyM", null]);
    expect(repaired.chat).toEqual([null, null]);
    expect(clashes(repaired)).toEqual([]);
  });

  test("a map saved by an older build keeps every stored key; actions added since take their defaults, never a key the player chose", () => {
    const defaults = defaultBindings();
    // Interact moved to G, the key Mouselook, added later, defaults to; a retired action and a one-key entry beside.
    const moved = rebind(defaults, "interact", 0, "KeyG").bindings;
    const stored: Record<string, unknown> = { ...moved, flightWarp: ["KeyX", null], moveForward: ["KeyT"] };
    for (const added of ["flightQuickWarp", "mouselook", "decorRotate"]) delete stored[added];
    const loaded = parseSettings({ bindings: stored, autoLoot: true });
    expect(loaded.bindings).toEqual({ ...moved, moveForward: ["KeyT", defaults.moveForward[1]], mouselook: [null, null] });
    expect(loaded.autoLoot).toBe(true);
    expect(clashes(loaded.bindings)).toEqual([]);
  });

  test("an action missing from the stored map never takes a key the player chose", () => {
    const chosen = defaultBindings().progress[0]!;
    const repaired = repairBindings({ interact: [chosen, null] });
    expect(repaired.interact).toEqual([chosen, null]);
    expect(repaired.progress[0]).toBeNull();
    expect(clashes(repaired)).toEqual([]);
  });

  test("a stored map with nothing valid loads the defaults without touching other preferences", () => {
    for (const bindings of [null, "KeyG", 7, ["KeyG"], { interact: "KeyG" }]) {
      const loaded = parseSettings({ bindings, autoLoot: true });
      expect(loaded.bindings).toEqual(defaultBindings());
      expect(loaded.autoLoot).toBe(true);
    }
  });

  test("walking and helm actions share keys without displacing each other across save and reset", () => {
    const original = defaultBindings();
    try {
      const bindings = rebind(original, "flightLeaveHelm", 0, "KeyZ").bindings;
      const restored = parseSettings({ bindings }).bindings;
      setBindings(restored);
      expect(actionFor("KeyZ", "ZONE")).toBe("walk");
      expect(actionFor("KeyZ", "CABIN")).toBe("walk");
      expect(actionFor("KeyZ", "FLIGHT")).toBe("flightLeaveHelm");
      const moved = rebind(restored, "walk", 0, "KeyY").bindings;
      expect(moved.flightLeaveHelm).toEqual(["KeyZ", null]);
      setBindings(moved);
      expect(actionFor("KeyY", "FLIGHT")).toBeNull();
      expect(resetAction(moved, "walk")).toEqual(restored);
      expect(clashes(restored)).toEqual([]);
    } finally { setBindings(original); }
  });

  test("the interface keeps its share of the screen, stops at the readable floor and never leaves the HUD less than its minimum window", () => {
    // Proportional to height: the reference layout's share of every 16:9 screen, whatever its width beside.
    for (const [w, h, scale] of [[1920, 1080, 1.25], [2560, 1440, 5 / 3], [3840, 2160, 2.5], [2560, 1080, 1.25], [1920, 1200, 25 / 18]] as const)
      expect(effectiveUiScale(w, h)).toBeCloseTo(scale, 4);
    // The floor stays in drawn pixels.
    expect(effectiveUiScale(1280, 720)).toBe(0.8333);
    expect(effectiveUiScale(1024, 576)).toBe(0.8);
    // A window under the minimum (a phone) shrinks past the floor rather than clip the HUD.
    expect(effectiveUiScale(844, 390)).toBeLessThan(0.8);
    for (const [w, h] of [[844, 390], [900, 700], [1024, 576], [1280, 577], [1440, 1080], [2560, 1440]] as const) {
      const scale = effectiveUiScale(w, h);
      expect(Math.min(w / scale / 1024, h / scale / 576)).toBeGreaterThanOrEqual(1 - 1e-3);
    }
  });

});
