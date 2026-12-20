import { copyTable } from "../../shared/copy";
import { onTouchMode, touchMode } from "../input/touch-mode";
import { h, setData, setHidden } from "./dom";
import { markElement } from "./marks";

const ARC_TEXT = copyTable("ability bar", "control", { NEXT: "Next abilities" });

/** Shared tile anatomy; the ground bar also carries a consumable stack count. */
export function createBarSlot(props: Parameters<typeof h>[1], stack?: HTMLElement) {
  const art = h("span.art"), count = h("span.count"), key = h("kbd");
  const root = h("button.tile", { type: "button", ...props }, art, h("span.sweep"), count, stack, key);
  return { root, art, count, key };
}

/**
 * Whether an ability falls short of its target: `reach` is its range (0: none to fall short of), `gap` how far the target
 * is by the measure each bar's world uses (null: no target). One rule for the ground bar and the helm's.
 */
export function outOfReach(reach: number, gap: number | null): boolean {
  return reach > 0 && gap !== null && gap > reach + 1e-6;
}

/** A tile whose ability falls short of its target reads it in its key (the hostile red), on the ground bar and the helm's alike. */
export function rangeState(tile: HTMLElement, outOfRange: boolean) {
  setData(tile, "outOfRange", outOfRange ? "" : null);
}

export const BAR_COLUMNS = 5;
/** `tiles` (slot 1 first) in `.tiles` rows of BAR_COLUMNS, the bottom row first; a bar stands them in reverse. */
export function barRows(tiles: readonly HTMLElement[]): HTMLElement[] {
  return Array.from({ length: Math.ceil(tiles.length / BAR_COLUMNS) }, (_, row) =>
    h("div.tiles", { "data-row": String(row) }, ...tiles.slice(row * BAR_COLUMNS, (row + 1) * BAR_COLUMNS)));
}

/**
 * Shows `rows` (barRows) for slots `occupied` by index, a row only while it shows a tile. Empty slots keep their places
 * but appear only while something is dragged onto the ground bar; played by touch the arc has already chosen its tiles.
 */
export function showBarRows(rows: readonly HTMLElement[], occupied: readonly unknown[], dragging: boolean, arc: boolean) {
  rows.forEach((row, line) => {
    let visible = false;
    for (let index = 0; index < row.children.length; index++) {
      const tile = row.children[index] as HTMLElement;
      if (!arc) setHidden(tile, !dragging && !occupied[line * BAR_COLUMNS + index]);
      visible ||= !tile.hidden;
    }
    setHidden(row, !visible);
  });
}

/** The tiles a bar's arc holds at once, played by touch. */
export const ARC = 4;
/**
 * Played by touch a bar is an arc of ARC tiles round the right thumb's corner (input/touch.css): its filled slots in
 * their order, ARC at a time, and a button that turns to the next ARC (Black Desert Mobile's skill pages), so a kit of
 * any length stays under the thumb. `redraw` lays the bar out again: on a turn, and whenever the pointer in use changes.
 */
export class ArcPages {
  readonly button: HTMLButtonElement;
  private page = 0;
  constructor(redraw: () => void) {
    this.button = h("button.btn.touch-button.arc-page", { type: "button", hidden: true, "aria-label": ARC_TEXT.NEXT }, markElement("pages"));
    this.button.addEventListener("click", () => { this.page++; redraw(); });
    onTouchMode(redraw);
  }
  /**
   * Played by touch, shows the tiles of the page in view among those whose slot (`occupied`, by index) holds something,
   * each numbered by its place in the arc (`data-arc`), and hides the rest; returns false otherwise, the bar showing its
   * own rows.
   */
  show(tiles: readonly HTMLElement[], occupied: readonly unknown[]): boolean {
    const touch = touchMode();
    let filled = 0;
    if (touch) for (let index = 0; index < tiles.length; index++) if (occupied[index]) filled++;
    const pages = Math.ceil(filled / ARC);
    this.page = pages ? this.page % pages : 0;
    setHidden(this.button, pages < 2);
    let place = -this.page * ARC;
    for (let index = 0; index < tiles.length; index++) {
      const tile = tiles[index]!, at = touch && occupied[index] ? place++ : -1;
      setData(tile, "arc", at >= 0 && at < ARC ? String(at) : null);
      if (touch) setHidden(tile, at < 0 || at >= ARC);
    }
    return touch;
  }
}
