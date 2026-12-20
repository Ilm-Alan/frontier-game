// The Character and Trade windows with the one carry they share: a test lifts a stack from a stand-in source and lets
// it go on their targets through the same path a pointer release takes.
export { CharacterPanel } from "../../src/client/hud/character";
export { TradePanel } from "../../src/client/hud/trade";
import { carrySource, dropCarried, lift } from "../../src/client/hud/carry";
import type { Stack } from "../../src/shared/protocol";

/** Lets inventory slot `index` holding `stack` go on `target`; true when the target took it. */
export function carryTo(target: Element, index: number, stack: Stack): boolean {
  const source = document.createElement("div");
  let taken = true;
  carrySource(source, { lift: () => ({ kind: "SLOT", index, stack }), away: () => { taken = false; } });
  lift(source);
  dropCarried(target);
  return taken;
}
