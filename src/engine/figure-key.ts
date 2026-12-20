/**
 * How much of the non-sun diffuse light (the lamps', the bounce) a figure's shadow takes at full cover. Small, so in
 * a sun patch a figure's shadow is nearly the shade the window bars beside it throw, not a darker shape across them,
 * and in shade it is a trace.
 */
export const KEY_OPACITY = 0.15;
/**
 * WebGL2's stand-in, where nothing moving casts a shadow (engine-gl/contact.ts): the floor round a figure's feet takes
 * the same fill (KEY_OPACITY), in full within the first of these distances (m), gone by the second.
 */
export const KEY_CONTACT: readonly [number, number] = [0.3, 1.0];
