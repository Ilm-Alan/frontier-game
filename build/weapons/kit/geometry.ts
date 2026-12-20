// The toolkit a weapon model builds its geometry from, passed as the argument of the model's `geometry` so the file holds no
// runtime import of the generator (build/weapons/kit/model.ts): manifold's mesh conversion and closed-mesh check, the shape
// builders, the ship paint and the person's hold and rotation maths the grips are placed with.
export { toMesh } from "../../core/manifold";
export { assertClosed, concat } from "../../core/mesh";
export { glow } from "../../core/paint";
export { band, box, cylinder, dome, drum, lathe, ring, rod, rounded, sphere } from "../../machines/kit/geometry";
export { painted, shipPaint } from "../../ship/parts";
export { PERSON_HOLD } from "../../../src/client/anim/person/holds";
export { fromEuler, rotate } from "../../../src/client/anim/quat";
export { PALETTE } from "../../../src/shared/look";
