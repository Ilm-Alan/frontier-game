import type { Action } from "./bindings";
import { typingInto } from "./keys";

export type MenuAction = "character" | "ship" | "bag" | "questLog" | "progress" | "map" | "social";

export function isMenuAction(action: Action | null): action is MenuAction {
  return action === "character" || action === "ship" || action === "bag" || action === "questLog" || action === "progress" ||
    action === "map" || action === "social";
}

/** Only text entry and binding capture take keys away from gameplay; menu focus never does. */
export function menuKeyAllowed(event: KeyboardEvent): boolean {
  return !event.defaultPrevented && !event.ctrlKey && !event.metaKey && !event.altKey && !typingInto(event.target);
}

interface MenuHost {
  toggle(action: MenuAction): void;
}

/** Route each shortcut to its own window; shared dock limits belong to the HUD, not input routing. */
export function routeMenu(action: Action, down: boolean, repeat: boolean, host: MenuHost): boolean {
  if (!isMenuAction(action)) return false;
  if (down && !repeat) host.toggle(action);
  return true;
}
