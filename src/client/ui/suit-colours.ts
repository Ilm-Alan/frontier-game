// The creation screen's suit colours, in the creation panel under the name: the fourteen slots by name and swatch,
// two columns read down; under them, headed by the colour's name across from Randomize, the selected slot's tuned
// swatches and R, G, B numbers (the shades derived from it follow unlisted). Randomize colours every slot at once and
// leaves the name. The person on the right is turned by a drag, and a click on a part selects its slot. The person
// wears each change at once, and the parts of a slot the player has picked glow; it opens unlit.
import {
  DEFAULT_COLOURS, hexOf, randomColours, rgbOf, SUIT_CHANNELS, SUIT_SLOTS, SUIT_SWATCHES, type SuitColours, type SuitSlot,
} from "../../shared/suit";
import type { CreationPreview } from "../view/menu";
import { registerWords } from "../../shared/copy";

/** Each slot's name, as the list and picker show it. */
const SLOT_NAME: Readonly<Record<SuitSlot, string>> = registerWords("suit slot names", "control", {
  helmet: "Helmet",
  helmetAccent: "Helmet accent",
  crest: "Crest",
  visor: "Visor",
  body: "Body",
  bodyAccent: "Body accent",
  pack: "Pack",
  shoulders: "Shoulder pads",
  legs: "Legs",
  legsAccent: "Legs accent",
  knees: "Knee pads",
  gloves: "Gloves",
  boots: "Boots",
  lights: "Lights",
} satisfies Record<SuitSlot, string>, Object.values);

const $ = <T extends HTMLElement>(root: ParentNode, selector: string) => root.querySelector<T>(selector)!;

export interface SuitPicker {
  /** The colours chosen so far. */
  colours(): SuitColours;
  /** The preview is ready: it wears the colours and lights the selected slot. */
  attach(preview: CreationPreview): void;
  /** Selects the slot that paints the part under CSS pixel (x, y) on the person, if any. */
  pickAt(x: number, y: number): Promise<void>;
}

export function createSuitPicker(root: HTMLElement): SuitPicker {
  const list = $(root, "#creation-slot-list"), swatches = $(root, "#picker-swatches");
  const channels = [$<HTMLInputElement>(root, "#picker-r"), $<HTMLInputElement>(root, "#picker-g"), $<HTMLInputElement>(root, "#picker-b")];
  let colours: SuitColours = { ...DEFAULT_COLOURS };
  /** The slot the colour controls edit. It starts as the body, which the person does not glow for: only a slot the
   * player picks (`chosen`) lights, so the screen opens on the plain suit rather than a pulse on its default part. */
  let selected: SuitSlot = "body";
  let chosen = false;
  let preview: CreationPreview | null = null;

  for (const slot of SUIT_SLOTS) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "btn creation-slot";
    row.dataset.id = slot;
    row.innerHTML = `<i class="creation-chip"></i><b></b>`;
    row.querySelector("b")!.textContent = SLOT_NAME[slot];
    row.onclick = () => select(slot);
    list.append(row);
  }
  for (const [name, hex] of SUIT_SWATCHES) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "btn creation-chip";
    chip.dataset.id = hex;
    // Hovered, a swatch names itself in the Colour header, where the chosen one's name stands.
    chip.onpointerenter = () => { $(root, "#picker-name").textContent = name; };
    chip.onpointerleave = () => show();
    chip.style.background = hex;
    chip.onclick = () => paint(hex);
    swatches.append(chip);
  }
  for (const [k, input] of channels.entries()) {
    input.addEventListener("input", () => {
      const value = Number(input.value);
      if (input.value === "" || !Number.isFinite(value)) return;
      const rgb = rgbOf(colours[selected]);
      rgb[k] = Math.max(0, Math.min(255, Math.round(value)));
      paint(hexOf(rgb), input);
    });
    // Leaving a field shows its value as the slot wears it (clamped and whole).
    input.addEventListener("change", () => show());
  }
  const random = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;
  $(root, "#creation-randomize").onclick = () => {
    colours = randomColours(random);
    show();
    preview?.dress(colours);
  };

  /** Every control shows the colours: the list's chips, the selected slot, its swatch checked and its numbers. */
  function show(editing?: HTMLInputElement) {
    const hex = colours[selected];
    for (const row of list.children as HTMLCollectionOf<HTMLElement>) {
      const slot = row.dataset.id as SuitSlot;
      row.querySelector<HTMLElement>(".creation-chip")!.style.background = colours[slot];
      row.setAttribute("aria-checked", String(slot === selected));
    }
    const swatch = SUIT_SWATCHES.find(([, at]) => at === hex);
    for (const chip of swatches.children as HTMLCollectionOf<HTMLElement>) {
      chip.setAttribute("aria-checked", String(chip.dataset.id === hex));
    }
    $(root, "#picker-name").textContent = swatch ? swatch[0] : "Custom";
    const rgb = rgbOf(hex);
    for (const [k, input] of channels.entries()) if (input !== editing) input.value = String(rgb[k]);
  }
  function select(slot: SuitSlot) {
    selected = slot;
    chosen = true;
    show();
    preview?.highlight(channel => SUIT_CHANNELS[channel].slot === slot);
  }
  function paint(hex: string, editing?: HTMLInputElement) {
    colours = { ...colours, [selected]: hex };
    show(editing);
    preview?.dress(colours);
  }
  show();

  return {
    colours: () => colours,
    attach(ready) {
      preview = ready;
      ready.dress(colours);
      if (chosen) ready.highlight(channel => SUIT_CHANNELS[channel].slot === selected);
    },
    async pickAt(x, y) {
      const channel = await preview?.pick(x, y);
      if (channel) select(SUIT_CHANNELS[channel].slot);
    },
  };
}
