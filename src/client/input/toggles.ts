import { BACK_SPEED, RUN_SPEED, WALK_SPEED } from "../../shared/ground";

/** A toggle changes only on the initial keydown, never on repeat or release. */
export function toggleNext(current: boolean, down: boolean, repeat: boolean): boolean {
  return down && !repeat ? !current : current;
}

/** Walking applies to every ground direction, including autorun, with the same status multiplier as running. */
export function groundPace(walking: boolean, backwards: boolean, run: number): number {
  return (walking ? WALK_SPEED : backwards ? BACK_SPEED : RUN_SPEED) * run / RUN_SPEED;
}
