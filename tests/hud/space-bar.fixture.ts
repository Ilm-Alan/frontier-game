import { createTargetHud, type TargetView } from "../../src/client/space/target-hud";
import type { AbilitySlotView } from "../../src/shared/protocol";
import "../../src/client/style.css";
import "../../src/client/hud/hud.css";
import "../../src/client/space/space.css";

const guns = { slot: 1, abilityId: null, name: "Guns", kind: "GUNS", target: "HOSTILE", cooldownMs: 0, readyAt: 0, range: 1400, damage: 23, interval: 0.16 } satisfies AbilitySlotView;
const bulkhead: AbilitySlotView = { slot: 3, abilityId: "BULKHEAD", name: "Bulkhead", kind: "BULKHEAD", target: "SELF", cooldownMs: 30_000, readyAt: 14_000, range: 0, kept: 0.6, seconds: 8 };
const volley: AbilitySlotView = { slot: 2, abilityId: "MISSILE_VOLLEY", name: "Missile Volley", kind: "VOLLEY", target: "HOSTILE", cooldownMs: 12_000, readyAt: 0, range: 1400, damage: 71, missiles: 4, speed: 420 };
const target: TargetView = { name: "Raider", star: null, disposition: "hostile", tapped: false, bars: [], gap: 0, bounds: null, turn: null };

function mount() {
  const layer = document.createElement("div");
  document.body.replaceChildren(layer);
  const pressed: number[] = [];
  let tip: unknown = null;
  const hud = createTargetHud(layer, { ability: slot => pressed.push(slot), hover: (_, next) => { tip = next; } });
  return (options: { bulkhead?: boolean; volley?: boolean; now?: number; gunsOn?: boolean; gap?: number; click?: string; hover?: string; deny?: number;
    press?: number; damage?: number; playerLevel?: number } = {}) => {
    const abilities = [{ ...guns, damage: options.damage ?? guns.damage }, ...(options.volley ? [volley] : []),
      ...(options.bulkhead ? [bulkhead] : [])];
    hud.update(options.gap === undefined ? null : { ...target, gap: options.gap }, abilities, options.gunsOn ?? false, options.now ?? 10_000, options.playerLevel ?? 4);
    const tiles = [...layer.querySelectorAll<HTMLButtonElement>(".space-bar .tile")];
    if (options.click) tiles.find(tile => tile.dataset.name === options.click)!.click();
    if (options.hover) tiles.find(tile => tile.dataset.name === options.hover)!.dispatchEvent(new PointerEvent("pointerenter"));
    if (options.deny) hud.deny(options.deny);
    if (options.press) hud.pressed(options.press);
    // Read the settled look: a tile eases its ring and filter in.
    for (const tile of tiles) for (const eased of tile.getAnimations({ subtree: true })) if (eased instanceof CSSTransition) eased.finish();
    return {
      tiles: tiles.filter(tile => tile.checkVisibility()).map(tile => ({
        label: tile.dataset.name ?? null, key: tile.querySelector("kbd")!.textContent,
        count: tile.querySelector(".count")!.textContent, sweep: tile.style.getPropertyValue("--sweep"),
        state: tile.dataset.state ?? null, ring: getComputedStyle(tile).boxShadow,
        keyColor: getComputedStyle(tile.querySelector("kbd")!).color,
        animated: tile.getAnimations().length > 0,
      })),
      pressed: [...pressed], tip,
    };
  };
}
Object.assign(window, { spaceBarFixture: mount });
