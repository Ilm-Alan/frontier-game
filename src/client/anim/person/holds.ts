// How the person holds its weapons (src/shared/person.ts sockets). A weapon's model is mounted with its `anchor:grip` on
// Socket.Hand.R and its frame on the socket's (the barrel along +z, the top +y: no extra turn), so the right fist's
// socket *is* the gun's frame and every hold is written in it or in the actor's frame. What is shared by every weapon is here;
// each weapon type's own holds (where its fists go at the ready, carried, through a charge) are its model file's
// (build/weapons/<type>.ts), which plays one upper-body stance. Every hold is placed for the camera behind and above the
// person first: a weapon or a fist reads only where it clears the helmet and the shoulders in that view, so the guns ride off
// the centre line to the right and up level with the helmet, and the elbows open out to the sides where they show past the shoulders.
//
// A long gun's left fist closes on its fore-grip, solved every frame (person/ik.ts supportHand), so it stays on the gun
// through the stride, the aim's turn and the recoil; the weapon generators build their fore-grips at `support`,
// along the left fist's grip axis there, and their `anchor:support` on it.
import type { Euler, Vec3 } from "../quat";

/** A fist's place: its socket at `at` (the actor's frame), turned to `gun` (Euler about the actor's axes), the elbow toward `pole`. */
export interface Hold { at: Readonly<Vec3>; gun: Euler; pole: Readonly<Vec3> }

export const PERSON_HOLD = {
  /**
   * Where the left fist's socket closes on the fore-grip, in the gun's frame (Socket.Hand.R): 30 cm ahead of the right
   * fist and low enough that the fist rides under the barrel, not in it.
   */
  support: [0, -0.025, 0.3] as Readonly<Vec3>,
  /** The left fist's turn on the fore-grip off the gun's axes: the grip raked a little forward, the knuckles rolled under. */
  supportTurn: [-0.12, 0, 0.25] as Euler,
  /** Where the left elbow points, in the chest's frame: down under the gun, out enough to clear the chest. */
  supportPole: [1, -1, 0] as Readonly<Vec3>,
} as const;
