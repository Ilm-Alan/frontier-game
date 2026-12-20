// Esc, in order: (1) typing, binding a key or carrying an item: the field, the binding or the carry takes it and cancels that; (2) Mouselook on: it turns off
// (input/mouselook.ts); (3) something open: one step back out of the most recently opened layer here; (4) nothing open: stop what
// you are doing (a logout, then your cast, then your target); (5) else the System window opens. Each press does one of these and nothing more.

/** Something Esc closes: a window, panel, map, dialog or menu. */
export interface EscLayer {
  open(): boolean;
  /** One step back out of it: its innermost step first (a drag, a picker, a selection, a draft), else it closes. */
  back(): void;
}

/** More steps than any layer has inside it: closeAll gives up on a layer still open after these (one Esc never closes). */
const CLOSE_STEPS = 8;

/**
 * The open layers in the order they opened, newest first. They are watched (each frame, and before each Esc), so layers that
 * opened in the same look rank by their place in the list: an owner before what opens with it (a vendor before its bags).
 * `layers` is read at every look: the windows among them come and go with the scenes that build them (hud/windows.ts).
 */
export class EscLayers {
  private readonly since = new Map<EscLayer, number>();
  private looks = 0;
  /** The list last looked at: a new one may have lost layers, which are then forgotten. */
  private listed: readonly EscLayer[] | null = null;

  constructor(private readonly layers: () => readonly EscLayer[]) {}

  /** Notes what opened and closed since the last look. Returns the layers looked at. */
  watch(): readonly EscLayer[] {
    this.looks++;
    const layers = this.layers();
    if (layers !== this.listed) {
      this.listed = layers;
      for (const layer of this.since.keys()) if (!layers.includes(layer)) this.since.delete(layer);
    }
    for (const layer of layers) {
      if (!layer.open()) this.since.delete(layer);
      else if (!this.since.has(layer)) this.since.set(layer, this.looks);
    }
    return layers;
  }

  /** One step back out of the newest open layer; false when none is open. */
  back(): boolean {
    let newest: EscLayer | null = null, at = 0;
    for (const layer of this.watch()) {
      const since = this.since.get(layer);
      if (since !== undefined && since > at) [newest, at] = [layer, since];
    }
    newest?.back();
    return !!newest;
  }

  /**
   * Backs every open layer all the way out, newest first, each a step at a time as Esc would. A layer Esc never closes
   * stays. True when any closed.
   */
  closeAll(): boolean {
    this.watch();
    let closed = false;
    for (const [layer] of [...this.since].sort((a, b) => b[1] - a[1])) {
      for (let step = 0; step < CLOSE_STEPS && layer.open(); step++) layer.back();
      closed ||= !layer.open();
    }
    this.watch();
    return closed;
  }
}
