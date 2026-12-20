import { describe, expect, test } from "bun:test";
import { isMenuAction, routeMenu, type MenuAction } from "../../src/client/input/menus";

const actions: MenuAction[] = ["character", "bag", "questLog", "progress", "map", "social"];

function surfaces() {
  const open = new Set<string>();
  const toggled: MenuAction[] = [];
  const host = {
    toggle(action: MenuAction) {
      toggled.push(action);
      if (open.has(action)) open.delete(action);
      else open.add(action);
    },
  };
  return { open, toggled, host };
}

describe("menu shortcuts", () => {
  test("repeat and release never toggle, and a second press still closes the current menu", () => {
    for (const action of actions) {
      const { open, host, toggled } = surfaces();
      routeMenu(action, true, false, host);
      routeMenu(action, true, true, host);
      routeMenu(action, false, false, host);
      expect([...open]).toEqual([action]);
      expect(toggled).toEqual([action]);
      routeMenu(action, true, false, host);
      expect([...open]).toEqual([]);
    }
  });

  test("gameplay actions never close a modal or reach the menu dispatcher", () => {
    const { open, host, toggled } = surfaces();
    open.add("settings");
    for (const action of ["moveForward", "jump", "interact", "ability1", "chat", "autorun", "flightLeaveHelm"] as const) {
      expect(isMenuAction(action)).toBe(false);
      expect(routeMenu(action, true, false, host)).toBe(false);
    }
    expect([...open]).toEqual(["settings"]);
    expect(toggled).toEqual([]);
  });
});
