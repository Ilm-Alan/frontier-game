import { copyTable } from "../shared/copy";

/**
 * What the loading cover says when the game cannot start. Here, not in boot.ts: boot.ts runs the game on import, and the copy
 * lint loads every module that registers a table.
 */
export const BOOT_FAILURES = copyTable("boot failures", "chat", {
  FILES: "Couldn't load the game files.",
  RENDERER: "Couldn't start the graphics renderer.",
});
