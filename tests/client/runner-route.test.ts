import { describe, expect, test } from "bun:test";
import { ENEMIES } from "../../content/enemies";
import { FARADAY_STATION } from "../../content/zones/faraday-station";
import { RUNNER_STORY, sampleTrack, STORIES } from "../../src/shared/crew-stories";
import { bodyRadius } from "../../src/shared/rules";
import { roomBoxes, WORLD_ID, ZONE_LAYOUTS } from "../../src/shared/world";
import { HEIGHT } from "../../src/shared/ground";

/** The hub zone's rooms and links. */
const STATION_LAYOUTS = ZONE_LAYOUTS[WORLD_ID]!;

const runner = RUNNER_STORY.members.find(member => member.id === "sprinter")!;
const step = 0.04, body = 0.45, space = 0.12;
const samples = Array.from({ length: Math.ceil(RUNNER_STORY.period / step) }, (_, i) => {
  const t = i * step, sample = sampleTrack(runner.track, t, RUNNER_STORY.period);
  return { t, ...sample, speed: Math.hypot(...sample.velocity) };
});
const patrols = FARADAY_STATION.spawns.flatMap(spawn => spawn.points.map(point => ({
  id: point.id,
  radius: bodyRadius(ENEMIES.find(enemy => enemy.id === spawn.enemy)!),
  points: [point.position, ...(point.patrol?.stops.map(stop => stop.position) ?? [])],
})));

describe("the station-wide runner interval circuit", () => {
  test("the full body stays on supported floor and outside scenery, not just at waypoints", () => {
    const obstacles = STATION_LAYOUTS.flatMap(roomBoxes).filter(box => box.kind !== "FLOOR" && box.center[1] + box.size[1] / 2 > 0.01 && box.center[1] - box.size[1] / 2 < HEIGHT);
    for (const { at, t } of samples) {
      expect(at[1]).toBe(0);
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4, x = at[0] + body * Math.cos(angle), z = at[2] + body * Math.sin(angle);
        expect(STATION_LAYOUTS.some(({ floor }) => x >= floor.minX && x <= floor.maxX && z >= floor.minZ && z <= floor.maxZ), `unsupported at ${t}s`).toBe(true);
      }
      const hit = obstacles.find(box => {
        const dx = Math.max(0, Math.abs(at[0] - box.center[0]) - box.size[0] / 2);
        const dz = Math.max(0, Math.abs(at[2] - box.center[2]) - box.size[2] / 2);
        return Math.hypot(dx, dz) < body - 1e-5;
      });
      expect(hit?.id, `scenery at ${t}s: ${at}`).toBeUndefined();
    }
  });

  test("clears fixed people and stationary robots without asking them to move", () => {
    const fixed = [
      ...FARADAY_STATION.npcs.map(npc => ({ id: npc.npc, at: npc.position, radius: 0.35 })),
      ...patrols.filter(patrol => patrol.points.every(at => Math.hypot(at[0] - patrol.points[0]![0], at[2] - patrol.points[0]![2]) < 1e-6))
        .map(patrol => ({ id: patrol.id, at: patrol.points[0]!, radius: patrol.radius })),
    ];
    for (const actor of fixed) {
      const clearance = Math.min(...samples.map(({ at }) => Math.hypot(at[0] - actor.at[0], at[2] - actor.at[2])));
      expect(clearance, actor.id).toBeGreaterThan(body + space + actor.radius);
    }
  });

  test("keeps a lane of her own from the porters, wherever in their rounds they and their crates are", () => {
    const porters = STORIES.find(story => story.id === "arrivals")!;
    const near = samples.filter(({ at }) => at[0] > -6 && at[0] < 14 && at[2] > -22 && at[2] < -3);
    let clearance = Infinity;
    for (const { track } of [...porters.members, ...porters.props]) for (let t = 0; t < porters.period; t += 0.1) {
      const other = sampleTrack(track, t, porters.period).at;
      for (const { at } of near) clearance = Math.min(clearance, Math.hypot(at[0] - other[0], at[2] - other[2]));
    }
    expect(clearance).toBeGreaterThan(body * 2);
  });

  test("changes pace continuously and never snaps heading or reverses while moving", () => {
    for (let i = 1; i < samples.length; i++) {
      const previous = samples[i - 1]!, current = samples[i]!;
      expect(Math.abs(current.speed - previous.speed), `pace at ${current.t}s`).toBeLessThan(0.16);
      if (current.speed < 0.5 || previous.speed < 0.5) continue;
      const heading = Math.abs(Math.atan2(Math.sin(current.heading - previous.heading), Math.cos(current.heading - previous.heading)));
      expect(heading, `heading at ${current.t}s`).toBeLessThan(0.18);
      const dot = current.velocity[0] * previous.velocity[0] + current.velocity[1] * previous.velocity[1];
      const cross = current.velocity[0] * previous.velocity[1] - current.velocity[1] * previous.velocity[0];
      expect(Math.abs(Math.atan2(cross, dot)), `travel at ${current.t}s`).toBeLessThan(0.18);
    }
    expect(sampleTrack(runner.track, 0, RUNNER_STORY.period)).toEqual(sampleTrack(runner.track, RUNNER_STORY.period, RUNNER_STORY.period));
  });
});
