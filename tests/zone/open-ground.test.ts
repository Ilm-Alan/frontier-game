// Open ground (a zone's height grid): walked by the shared step and accepted by the server's validator sample for
// sample, as a client's own movement is; what the ground refuses a walker, the server refuses a liar.
import { describe, expect, test } from "bun:test";
import { newGuard, validateMove, type MovementGuard } from "../../src/server/shard/movement";
import { createWorld, GRAVITY, initialMotion, JUMP_SPEED, RUN_SPEED, WALK_SPEED, type Box, type GroundWorld, type MoveInput } from "../../src/shared/ground";
import { encodeMessage, type Motion, type Vec3 } from "../../src/shared/protocol";
import { groundSolids, readTerrain, terrainHeight, terrainSlope, WALK_SLOPE, writeTerrain, type Terrain } from "../../src/shared/terrain";

/** A grid `width` × `depth` samples, `cell` metres apart from the origin, of `height(x, z)`. */
function grid(width: number, depth: number, cell: number, height: (x: number, z: number) => number): Terrain {
  const heights = new Float32Array(width * depth);
  for (let row = 0; row < depth; row++) for (let column = 0; column < width; column++) heights[row * width + column] = height(column * cell, row * cell);
  return { x0: 0, z0: 0, cell, width, depth, heights };
}

/** A client's run: 60 frames a second of the shared step, a sample over the wire every 100 ms, each one validated. */
function run(world: GroundWorld, start: Vec3, seconds: number, drive: (t: number) => MoveInput, speed = RUN_SPEED) {
  let local = initialMotion(start), accepted = local, path: Vec3[] = [];
  const guard = newGuard(0), refused: string[] = [], trace: Motion[] = [];
  const frames = Math.round(seconds * 60);
  for (let frame = 1; frame <= frames; frame++) {
    local = world.stepMovement(local, drive(frame / 60), 1 / 60, path);
    trace.push(local);
    if (frame % 6 === 0 || frame === frames) {
      const sample = JSON.parse(encodeMessage({ motion: local, path })) as { motion: Motion; path: Vec3[] };
      const reason = validateMove(world, accepted, sample.motion, guard, (frame * 1000) / 60, sample.path, speed);
      if (reason) refused.push(`${(frame / 60).toFixed(2)} s ${reason}`);
      accepted = sample.motion;
      path = [];
    }
  }
  return { motion: local, refused, trace };
}
const toward = (x: number, z: number, jump = false, pace = RUN_SPEED): MoveInput => {
  const length = Math.hypot(x, z) || 1;
  return { x: (x / length) * pace, z: (z / length) * pace, jump, yaw: 0 };
};
const still: MoveInput = { x: 0, z: 0, jump: false, yaw: 0 };
const degrees = (slope: number): number => Math.atan(slope) * 180 / Math.PI;

/** Rolling hills, their steepest ground about 35°: all of it walkable. */
const hills = grid(200, 200, 2, (x, z) => 6 * Math.sin(x / 9) * Math.cos(z / 11) + 0.02 * x);
/** A flat, a 60° face 20 m high from x = 60 to 72, and a flat on top. */
const FACE = { foot: 60, lip: 72, top: 12 * Math.tan(60 * Math.PI / 180) };
const face = grid(100, 40, 2, x => Math.min(FACE.top, Math.max(0, (x - FACE.foot) * Math.tan(60 * Math.PI / 180))));
const gravities = [["a station's gravity", GRAVITY], ["the Moon's", GRAVITY * 0.4]] as const;

describe("open ground's shape", () => {
  test("a point's height is its triangle's: the samples at the corners, and the north-west to south-east diagonal between them", () => {
    const terrain = grid(3, 3, 2, (x, z) => (x === 2 && z === 0 ? 4 : 0));
    expect(terrainHeight(terrain, 2, 0)).toBe(4);
    expect(terrainHeight(terrain, 0, 0)).toBe(0);
    // The first square's diagonal runs between two corners at 0: flat along it, whatever its north-east corner does.
    expect(terrainHeight(terrain, 1, 1)).toBe(0);
    expect(terrainHeight(terrain, 1.5, 0.5)).toBeCloseTo(2, 9);
    // Past the edge the ground keeps the edge's height.
    expect(terrainHeight(terrain, 2, -5)).toBe(4);
  });

  test("its file gives the server and the browser the same ground to the centimetre", () => {
    const read = readTerrain(writeTerrain(hills));
    expect([read.x0, read.z0, read.cell, read.width, read.depth]).toEqual([0, 0, 2, 200, 200]);
    let off = 0;
    for (let i = 0; i < hills.heights.length; i++) off = Math.max(off, Math.abs(read.heights[i]! - hills.heights[i]!));
    expect(off).toBeLessThanOrEqual(0.005 + 1e-6);
    expect(() => writeTerrain(grid(2, 2, 2, () => 400))).toThrow();
  });
});

for (const [name, gravity] of gravities) {
  describe(`walking open ground under ${name}`, () => {
    const world = createWorld([], { terrain: hills, gravity });
    const start: Vec3 = [20, terrainHeight(hills, 20, 20), 20];

    test("a run over hills keeps its pace up and down them, on the ground all the way, and the server accepts it", () => {
      let steepest = 0;
      for (let x = 1; x < 397; x += 1.7) for (let z = 1; z < 397; z += 1.3) steepest = Math.max(steepest, terrainSlope(hills, x, z));
      expect(degrees(steepest)).toBeGreaterThan(30);
      expect(steepest).toBeLessThan(WALK_SLOPE);
      const { motion, refused, trace } = run(world, start, 30, () => toward(1, 0.8));
      expect(refused).toEqual([]);
      expect(trace.every(sample => sample.locomotion === "GROUNDED")).toBe(true);
      expect(Math.hypot(motion.position[0] - start[0], motion.position[2] - start[2])).toBeCloseTo(RUN_SPEED * 30, 3);
      expect(motion.position[1]).toBeCloseTo(terrainHeight(hills, motion.position[0], motion.position[2]), 6);
    });

    test("jumps taken on slopes land on them, uphill and down, and the server accepts each", () => {
      const { refused, trace } = run(world, start, 40, t => toward(Math.cos(t / 2), Math.sin(t / 2), t < 34 && Math.round(t * 60) % 150 === 0));
      expect(refused).toEqual([]);
      expect(trace.some(sample => sample.locomotion === "AIRBORNE")).toBe(true);
      expect(trace.at(-1)!.locomotion).toBe("GROUNDED");
    });

    test("a jump rises against the ground's own gravity", () => {
      const flat = createWorld([], { terrain: grid(20, 20, 2, () => 0), gravity });
      const { refused, trace } = run(flat, [10, 0, 10], 4, t => ({ ...still, jump: t < 0.02 }));
      expect(refused).toEqual([]);
      expect(Math.max(...trace.map(sample => sample.position[1]))).toBeCloseTo(JUMP_SPEED ** 2 / (2 * gravity), 1);
      expect(trace.filter(sample => sample.locomotion === "AIRBORNE").length / 60).toBeCloseTo(2 * JUMP_SPEED / gravity, 1);
    });
  });

  describe(`ground too steep to stand on under ${name}`, () => {
    const world = createWorld([], { terrain: face, gravity });

    test("a walker is stopped at the foot of the face, and turns along it when it meets it aslant", () => {
      const square = run(world, [40, 0, 40], 6, () => toward(1, 0));
      expect(square.refused).toEqual([]);
      expect(Math.max(...square.trace.map(sample => sample.position[1]))).toBe(0);
      expect(square.motion.position[0]).toBeGreaterThan(FACE.foot - 0.1);
      expect(square.motion.locomotion).toBe("GROUNDED");
      const aslant = run(world, [40, 0, 40], 6, () => toward(1, 0.6));
      expect(aslant.refused).toEqual([]);
      expect(Math.max(...aslant.trace.map(sample => sample.position[1]))).toBe(0);
      expect(aslant.motion.position[2]).toBeGreaterThan(55);
    });

    test("a jump into the face touches it, slides back down it and stands at its foot", () => {
      const { motion, refused, trace } = run(world, [57, 0, 40], 6, t => toward(1, 0, t < 0.05));
      expect(refused).toEqual([]);
      expect(Math.max(...trace.map(sample => sample.position[0]))).toBeGreaterThan(FACE.foot);
      expect(motion.locomotion).toBe("GROUNDED");
      expect(motion.position[1]).toBe(0);
      expect(motion.position[0]).toBeLessThanOrEqual(FACE.foot);
    });

    test("a walker who steps off the top slides down the face to the flat, even snared, and the server accepts the slide", () => {
      for (const pace of [RUN_SPEED, WALK_SPEED / 2]) {
        const { motion, refused, trace } = run(world, [FACE.lip + 2, FACE.top, 40], 12, t => (t < 4 ? toward(-1, 0, false, pace) : still), pace);
        expect(refused).toEqual([]);
        const onFace = trace.filter(sample => sample.position[0] > FACE.foot + 0.5 && sample.position[0] < FACE.lip - 0.5);
        expect(onFace.length).toBeGreaterThan(60);
        // On the face the body is never held, and only ever goes down.
        expect(onFace.every(sample => sample.locomotion === "AIRBORNE")).toBe(true);
        expect(onFace.every((sample, i) => i === 0 || sample.position[1] < onFace[i - 1]!.position[1])).toBe(true);
        expect(motion.locomotion).toBe("GROUNDED");
        expect(motion.position[1]).toBe(0);
      }
    });

    test("the server refuses a stand on the face, a walk up it, and a slide that climbs", () => {
      const onFace = (x: number): Vec3 => [x, terrainHeight(face, x, 40), 40];
      const foot = initialMotion([FACE.foot - 1, 0, 40]);
      const stand: Motion = { ...foot, position: onFace(FACE.foot + 0.5), velocity: [RUN_SPEED, 0, 0] };
      expect(validateMove(world, foot, stand, newGuard(0), 300, [], RUN_SPEED)).toBe("AIR_STATE");
      // Up a bank low enough to jump, as a walk: straight to its top, or in steps a walker could take on a stair.
      const pitch = Math.tan(75 * Math.PI / 180), rise = 0.9 * JUMP_SPEED ** 2 / (2 * gravity), run = rise / pitch;
      const low = grid(400, 8, 0.25, x => Math.min(rise, Math.max(0, (x - 60) * pitch)));
      const bank = createWorld([], { terrain: low, gravity });
      const below = initialMotion([59.9, 0, 1]), above: Motion = { ...below, position: [60.2 + run, rise, 1], velocity: [RUN_SPEED, 0, 0] };
      const quick = (): MovementGuard => ({ ...newGuard(0), budget: 100 });
      expect(validateMove(bank, below, above, quick(), 300, [], RUN_SPEED)).toBe("AIR_STATE");
      const steps: Vec3[] = [];
      for (let x = 60.05; x < 60 + run; x += 0.1) steps.push([x, terrainHeight(low, x, 1), 1]);
      expect(steps.length).toBeGreaterThan(2);
      expect(validateMove(bank, below, above, quick(), 300, steps, RUN_SPEED)).toBe("AIR_STATE");
      const slide = (x: number): Motion => ({ ...foot, position: onFace(x), velocity: [-2.5, -4.33, 0], locomotion: "AIRBORNE", airborneVelocity: [-5, 0] });
      const guard = newGuard(0);
      expect(validateMove(world, foot, slide(FACE.foot + 0.5), guard, 300, [], RUN_SPEED)).toBeUndefined();
      expect(validateMove(world, slide(FACE.foot + 0.5), slide(FACE.foot + 0.8), guard, 400, [], RUN_SPEED)).toBe("AIR_STATE");
    });

    test("a slide into a gully, where steep faces meet, goes on down its floor to ground that holds, and the server accepts it", () => {
      // A gully's floor on a mountain's flank, falling east between two ribs: samples 2.5 m apart, north row first.
      // East of its middle one face holds a walker; a body set down just west of it is on faces that do not.
      const samples = [
        [55.23, 51.57, 47.87, 44.13, 40.36],
        [52.80, 49.22, 45.59, 41.91, 38.20],
        [50.28, 46.86, 44.48, 42.19, 39.95],
        [52.55, 50.31, 48.07, 45.83, 43.57],
        [55.74, 53.73, 51.68, 49.44, 47.10],
      ];
      const ground = grid(5, 5, 2.5, (x, z) => samples[z / 2.5]![x / 2.5]!), gully = createWorld([], { terrain: ground, gravity });
      const start: Vec3 = [4.9, terrainHeight(ground, 4.9, 5), 5];
      expect(gully.steep(start)).toBe(true);
      const { motion, refused } = run(gully, start, 2, () => still);
      expect(refused).toEqual([]);
      expect(motion.locomotion).toBe("GROUNDED");
      expect(motion.position[1]).toBeLessThan(start[1]);
    });
  });

  describe(`solids standing on open ground under ${name}`, () => {
    const rock = (id: string, x0: number, x1: number, z0: number, z1: number, bottom: number, top: number): Box =>
      ({ id, center: [(x0 + x1) / 2, (bottom + top) / 2, (z0 + z1) / 2], size: [x1 - x0, top - bottom, z1 - z0], kind: "FIXTURE" });

    test("a slide that meets a rock comes to rest against it, and the body jumps on from there", () => {
      // A rock standing out of the face half way down it, across the slide's line.
      const world = createWorld([rock("rock", 65, 67, 36, 44, -2, 40)], { terrain: face, gravity });
      const { motion, refused, trace } = run(world, [FACE.lip + 2, FACE.top, 40], 14, t => (t < 4 ? toward(-1, 0) : t > 11 && t < 11.1 ? toward(-1, 0, true) : still));
      expect(refused).toEqual([]);
      const held = trace[Math.round(10.5 * 60)]!;
      expect(held.locomotion).toBe("GROUNDED");
      expect(held.position[0]).toBeGreaterThan(67);
      expect(held.position[0]).toBeLessThan(FACE.lip);
      expect(held.position[1]).toBeGreaterThan(5);
      // The jump takes it off the rock's side and the slide goes on to the flat.
      expect(trace.slice(Math.round(11.2 * 60)).some(sample => sample.locomotion === "AIRBORNE")).toBe(true);
      expect(motion.locomotion === "GROUNDED" || motion.position[1] < held.position[1]).toBe(true);
    });

    test("a body held against a rock on a face walks no higher up the face along it", () => {
      // A face too steep to stand on falling to the north-west, and a rock wall across it aslant to its fall.
      const slant = grid(60, 60, 2, (x, z) => x + z);
      const world = createWorld([rock("rock", 0, 120, 0, 40, -10, 400)], { terrain: slant, gravity });
      // It slides to rest against the rock, then is driven up along the rock's edge.
      const { refused, trace } = run(world, [60, 104, 44], 12, t => (t < 6 ? still : toward(1, 0)));
      expect(refused).toEqual([]);
      const held = trace[Math.round(5.5 * 60)]!;
      expect(held.locomotion).toBe("GROUNDED");
      expect(Math.max(...trace.slice(Math.round(6 * 60)).map(sample => sample.position[1]))).toBeLessThan(held.position[1] + 0.05);
    });

    test("a walker steps up low rocks, is stopped by a tall one, lands on one from a jump and walks off it, and the server accepts it all", () => {
      const flat = grid(50, 20, 2, () => 0);
      // Two low steps, a tall rock behind them, and a long low block a jump under any of these gravities comes down on.
      const world = createWorld([rock("low", 20, 22, 16, 24, -1, 0.25), rock("step", 22, 24, 16, 24, -1, 0.5), rock("tall", 24, 26, 16, 24, -1, 6), rock("block", 34, 62, 16, 24, -1, 1.2)], { terrain: flat, gravity });
      const climb = run(world, [14, 0, 20], 4, () => toward(1, 0));
      expect(climb.refused).toEqual([]);
      expect(climb.motion.position[1]).toBeCloseTo(0.5, 6);
      expect(climb.motion.position[0]).toBeLessThan(24);
      expect(climb.motion.locomotion).toBe("GROUNDED");
      // From the flat beyond, a running jump onto the block, a run along its top, then off its far edge to the ground.
      const hop = run(world, [28, 0, 20], 8, t => toward(1, 0, t > 0.5 && t < 0.6));
      expect(hop.refused).toEqual([]);
      expect(hop.trace.some(sample => sample.locomotion === "GROUNDED" && Math.abs(sample.position[1] - 1.2) < 1e-6 && sample.position[0] > 40)).toBe(true);
      expect(hop.motion.position[1]).toBe(0);
      expect(hop.motion.position[0]).toBeGreaterThan(62);
    });

    test("a climb that levels out at its top is one the server accepts: its foot stays a point of the path", () => {
      // A 48° bank, the steepest a walker climbs, onto a flat top.
      const bank = grid(60, 20, 2, x => Math.min(8, Math.max(0, (x - 40) * Math.tan(48 * Math.PI / 180))));
      const { motion, refused } = run(createWorld([], { terrain: bank, gravity }), [30, 0, 20], 6, () => toward(1, 0.02));
      expect(refused).toEqual([]);
      expect(motion.position[1]).toBeCloseTo(8, 6);
    });

    test("the rock a ground's file carries: a wall is never jumped over, and where it overhangs with headroom it is walked under", () => {
      // A low wall across the way, and past it rock that begins two and a half metres up.
      const solids = new Float32Array([20, 10, 22, 30, -1, 1, 1, 30, 10, 34, 30, 2.5, 12, 1]);
      const read = readTerrain(writeTerrain({ ...grid(50, 20, 2, () => 0), solids }));
      const world = createWorld(groundSolids(read), { terrain: read, gravity });
      const stopped = run(world, [14, 0, 20], 6, t => toward(1, 0, Math.floor(t * 2) % 2 === 0));
      expect(stopped.refused).toEqual([]);
      expect(Math.max(...stopped.trace.map(sample => sample.position[0]))).toBeLessThan(20);
      const under = run(world, [26, 0, 20], 4, t => toward(1, 0, t > 0.55));
      expect(under.refused).toEqual([]);
      expect(under.motion.position[0]).toBeGreaterThan(34);
      // A jump under it ends at the rock: the head meets its underside.
      const beneath = under.trace.filter(sample => sample.position[0] > 30.5 && sample.position[0] < 33.5);
      expect(beneath.some(sample => sample.locomotion === "AIRBORNE")).toBe(true);
      expect(Math.max(...beneath.map(sample => sample.position[1]))).toBeLessThan(1);
    });
  });
}
