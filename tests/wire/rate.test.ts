import { afterEach, describe, expect, test } from "bun:test";
import type { ZoneShard } from "../../src/server/zone/shard";
import { distance } from "../../src/shared/flight";
import { startGame } from "../harness/game";
import type { Harness } from "../harness";
import { FPS, fly, frameTimes, peak, startFlight, Wire, type Flight, type Mouse } from "./rig";
import { WalkClient } from "./walk";

let flight: Flight | undefined, game: Harness | undefined;
afterEach(async () => {
  await flight?.h.stop();
  await game?.stop();
  flight = game = undefined;
});

/** The longest silence between consecutive sends, ms. */
const longestGap = (times: readonly number[]) => Math.max(...times.slice(1).map((t, i) => t - times[i]!));
/** The shard lets controls lapse after 500 ms of silence; a heartbeat well inside it keeps them. */
const HEARTBEAT_GAP = 120;
/** The first frame at or after `at`: where an edge's send must go. */
const nextFrame = (frames: readonly number[], at: number) => frames.find(t => t >= at)!;

const sweep: Mouse = { hz: 500, rates: t => [0.9 * Math.sin(t * 0.8), 0.5 * Math.cos(t * 0.55)] };

describe("flight_update sends", () => {
  for (const fps of FPS) test(`${fps} fps: steady keys send one sample per 50 ms heartbeat, never more, and never go quiet`, async () => {
    flight = await startFlight({ latency: { up: 25, down: 25 } });
    const { pilot, h } = flight, t0 = h.clock, frames = frameTimes(fps, 6, fps, t0);
    pilot.press([t0 + 300, { throttleUp: true, yawRight: true }]);
    fly(flight, frames);
    const steady = pilot.sends.filter(at => at > t0 + 500);
    expect(peak(steady)).toBeLessThanOrEqual(20);
    expect(steady.length).toBeGreaterThan(5.4 * 12);
    expect(longestGap(steady)).toBeLessThan(HEARTBEAT_GAP);
    expect(flight.client.closed).toBeNull();
  });

  for (const fps of FPS) test(`${fps} fps: a mouselook sweep, whose steering changes every frame, sends only on the heartbeat`, async () => {
    flight = await startFlight({ latency: { up: 25, down: 25 } });
    const { pilot, h } = flight, t0 = h.clock;
    pilot.keys = { ...pilot.keys, throttleUp: true };
    pilot.steer(sweep, t0);
    fly(flight, frameTimes(fps, 8, fps, t0));
    const steady = pilot.sends.filter(at => at > t0 + 500);
    expect(peak(steady)).toBeLessThanOrEqual(20);
    expect(steady.length).toBeGreaterThan(7.4 * 12);
    expect(longestGap(steady)).toBeLessThan(HEARTBEAT_GAP);
    expect(flight.client.closed).toBeNull();
  });

  for (const fps of FPS) test(`${fps} fps: every key edge goes out on the next frame, and tapping keys stays inside the gateway's limit`, async () => {
    flight = await startFlight({ latency: { up: 25, down: 25 } });
    const { pilot, h } = flight, t0 = h.clock, frames = frameTimes(fps, 6, fps, t0);
    // Yaw tapped ten times a second, the throttle and a roll pressed between, as a nervous hand does.
    for (let k = 0; k < 40; k++) pilot.press([t0 + 400 + k * 100, { yawRight: k % 2 === 0 }]);
    pilot.press([t0 + 1234, { throttleUp: true }], [t0 + 2345, { throttleUp: false, rollLeft: true }], [t0 + 3456, { rollLeft: false }]);
    fly(flight, frames);
    expect(pilot.edges.length).toBe(43);
    for (const edge of pilot.edges) expect(edge.sent).toBe(nextFrame(frames, edge.at));
    expect(peak(pilot.sends)).toBeLessThanOrEqual(25);
    expect(flight.client.closed).toBeNull();
  });
});

describe("motion_update sends", () => {
  /** Ada on Faraday Station's floor, walking on the zone's own movement step against its real shard. */
  async function walker() {
    game = await startGame();
    const client = await game.newPlayer("Ada"), wire = new Wire(game, client, { up: 25, down: 25 });
    return { client, wire, walk: new WalkClient(wire), h: game };
  }
  const settled = (w: Awaited<ReturnType<typeof walker>>) => {
    const zone = w.h.shard<ZoneShard>({ kind: "ZONE", id: "FARADAY_STATION" });
    return distance(w.walk.prediction.motion.position, zone.players.get(w.client.id)!.entity.motion.position);
  };
  const run = (w: Awaited<ReturnType<typeof walker>>, fps: number, seconds: number, seed = fps) => {
    const frames = frameTimes(fps, seconds, seed, w.h.clock + 1);
    for (const at of frames) w.walk.frame(at);
    return frames;
  };

  for (const fps of FPS) test(`${fps} fps: running sends at 10 Hz and the shard accepts every update unchanged; turning while running stays under its 20 a second`, async () => {
    const w = await walker(), { walk, client } = w, start = w.h.clock;
    walk.faceOpenGround();
    walk.press([start + 200, { forward: true }]);
    run(w, fps, 3);
    const running = walk.sends.filter(at => at > start + 400);
    expect(peak(running)).toBeLessThanOrEqual(10);
    expect(running.length).toBeGreaterThan(20);
    walk.sends.length = 0;
    walk.press([w.h.clock + 100, { turnRight: true }]);
    run(w, fps, 3);
    expect(peak(walk.sends)).toBeLessThanOrEqual(20);
    expect(walk.sends.length).toBeGreaterThan(30);
    expect(walk.outcomes.corrected).toBe(0);
    expect(walk.outcomes.resync).toBe(0);
    expect(walk.outcomes.accepted).toBeGreaterThan(60);
    // Stopped and heard out, the prediction and the shard are in the same place.
    walk.press([w.h.clock + 50, { forward: false, turnRight: false }]);
    run(w, fps, 1.5);
    expect(settled(w)).toBeLessThan(0.01);
    expect(client.closed).toBeNull();
  });

  for (const fps of FPS) test(`${fps} fps: key edges and jumps go out on the next frame, and rapid toggling stays inside the shard's limit`, async () => {
    const w = await walker(), { walk, client } = w, start = w.h.clock;
    for (let k = 0; k < 24; k++) walk.press([start + 300 + k * 125, { forward: k % 2 === 0 }]);
    walk.press([start + 3500, { forward: true }], [start + 4500, { jump: true }], [start + 5600, { jump: true }]);
    const frames = run(w, fps, 7);
    expect(walk.edges).toHaveLength(27);
    for (const edge of walk.edges) expect(edge.sent).toBe(nextFrame(frames, edge.at));
    expect(peak(walk.sends)).toBeLessThanOrEqual(20);
    expect(walk.outcomes.corrected).toBe(0);
    expect(client.closed).toBeNull();
  });
});
