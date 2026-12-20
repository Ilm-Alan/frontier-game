// The tools the station's NPCs hold: props, not gear, each authored in its hand
// socket's frame (src/shared/person.ts "Sockets": the grip through the fist along +y, out past the knuckles along +z)
// and carried to the rest pose on the hand, so the stance (src/client/anim/person/contacts.ts) puts it wherever it puts
// the fist. A contact's loadout (build/person/catalog.ts) names the ones it holds.
import type { Manifold } from "manifold-3d";
import { manifold } from "../core/manifold";
import { at, BRASS, CHROME, LEATHER_DARK, Piece, rigid, rod, rounded, RUBBER, solid, surface, TONE_ENAMEL, WHITE, type Surface } from "./kit";
import { PERSON_SIP } from "../../src/shared/person";

const FACETED = 22;
/** The remote's stop button: the signal vermilion enamel. */
const SIGNAL = surface("signal", "enamel");

/**
 * A prop held in `side`'s fist: `parts` authored in the hand socket's frame, turned by the socket's rest turn
 * (Rx +90°) to its rest place and rigid on the hand.
 */
function held(name: string, side: "L" | "R", parts: readonly (readonly [Manifold, Surface])[]): Piece {
  const piece = new Piece(name, FACETED), socket = at(`Socket.Hand.${side}`);
  for (const [shape, s] of parts) solid(piece, shape.rotate([90, 0, 0]).translate(socket), s, rigid(`Hand.${side}`));
  return piece;
}

/**
 * Mara's giant wrench, 0.9 m: a chrome shaft through her fist, a leather grip, a brass cap close under the fist (clear
 * of her forearm when the wrist cocks), a brass adjuster and a heavy open jaw at the far end (the fist's thumb end),
 * which she plants on the deck.
 */
export function wrench(): Piece {
  const { Manifold } = manifold(), corner = 8;
  const jaw = rounded([0.07, 0.17, 0.28], 0.024, [0, 0.81, 0.0], corner).subtract(Manifold.cube([0.1, 0.1, 0.15], true).translate([0, 0.84, 0.1]));
  return held("wrench", "R", [
    [rod(-0.04, 0.76, 0.024), CHROME], [rod(-0.04, 0.1, 0.03, 0.03, 10), LEATHER_DARK], [jaw, CHROME],
    [rod(-0.06, -0.04, 0.03, 0.028, 12), BRASS], [rod(0.7, 0.75, 0.034, 0.034, 12, 0, -0.04), BRASS],
  ]);
}

/** The Quartermaster's clipboard, gripped by its near edge in his left fist, the paper on the palm's side. */
export function clipboard(): Piece {
  const corner = 8;
  return held("clipboard", "L", [
    [rounded([0.014, 0.32, 0.24], 0.005, [0, 0.11, 0.1], corner), LEATHER_DARK],
    [rounded([0.006, 0.27, 0.2], 0.002, [-0.009, 0.1, 0.1], corner), WHITE],
    [rounded([0.02, 0.03, 0.09], 0.006, [0, 0.265, 0.1], corner), BRASS],
  ]);
}

export function lance(): Piece {
  return held("lance", "L", [
    [rod(-0.07, 1.02, 0.013), CHROME], [rod(-0.06, 0.06, 0.022, 0.022, 10), RUBBER], [rod(0.12, 0.17, 0.022, 0.022, 12), BRASS],
    [rod(1.0, 1.1, 0.016, 0.045, 14), BRASS], [rod(-0.07, -0.06, 0.018, 0.022, 10), RUBBER],
  ]);
}

/** Adam's welding torch: a brass handle through his right fist, its neck bent forward at the thumb's end, a chrome tip; its hose end stub under the fist. */
export function torch(): Piece {
  const { Manifold } = manifold();
  const neck = rod(0, 0.13, 0.012).rotate([55, 0, 0]).translate([0, 0.13, 0]);
  return held("torch", "R", [
    [rod(-0.07, 0.14, 0.02, 0.018, 10), BRASS], [rod(-0.09, -0.07, 0.014, 0.014, 8), RUBBER], [neck, CHROME],
    [Manifold.cylinder(0.04, 0.016, 0.01, 10, false).rotate([-35, 0, 0]).translate([0, 0.2, 0.1]), CHROME],
    [rounded([0.03, 0.03, 0.04], 0.008, [0, 0.06, 0.03], 8), RUBBER],
  ]);
}

/**
 * Iko's pendant remote for the crane: a slim enamel handset through his left fist (its butt under it), a rubber panel
 * of three brass buttons on the face above the fist on the wrist's side (-z: turned back up to him), a red stop button
 * in a brass guard collar on its crown and a stub antenna by it. Its back (+z, what a visitor sees) carries a brass belt
 * clip on its hinge block, and a rubber bumper rings it just above the fist.
 */
export function remote(): Piece {
  const corner = 8;
  return held("remote", "L", [
    [rounded([0.05, 0.24, 0.044], 0.012, [0, 0.06, 0], corner), TONE_ENAMEL],
    [rounded([0.054, 0.016, 0.048], 0.004, [0, 0.05, 0], corner), RUBBER],
    [rounded([0.036, 0.1, 0.006], 0.002, [0, 0.125, -0.022], corner), RUBBER],
    ...[0.09, 0.125, 0.16].map(y => [rounded([0.022, 0.018, 0.008], 0.003, [0, y, -0.026], corner), BRASS] as const),
    [rounded([0.026, 0.085, 0.006], 0.002, [0, 0.115, 0.027], corner), BRASS],
    [rounded([0.032, 0.014, 0.01], 0.003, [0, 0.158, 0.024], corner), RUBBER],
    [rod(0.174, 0.184, 0.018, 0.018, 12, -0.006, 0), BRASS],
    [rod(0.178, 0.198, 0.013, 0.016, 12, -0.006, 0), SIGNAL],
    [rod(0.17, 0.26, 0.0055, 0.004, 6, 0.017, 0.01), RUBBER],
  ]);
}

/** A palm-sized enamel ration flask: a brass base and spout, one dark grip band round its cream body. */
export function flask(): Piece {
  const [x, y, z] = PERSON_SIP.spout;
  return held("flask", "R", [
    [rounded([0.085, 0.145, 0.055], 0.018, [0, 0.025, z], 8), TONE_ENAMEL],
    [rounded([0.09, 0.024, 0.06], 0.008, [0, -0.04, z], 8), BRASS],
    [rounded([0.09, 0.026, 0.06], 0.007, [0, 0.025, z], 8), RUBBER],
    [rod(0.095, y, 0.014, 0.011, 10, x, z), BRASS],
  ]);
}

