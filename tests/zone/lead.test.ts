import { expect, test } from "bun:test";
import { CONTENT } from "../../src/shared/content";
import { attackGround, insideTelegraph, LEAD_CAP, windupSeconds } from "../../src/shared/rules";
import { fitLead, positionAtStamp, type Sample } from "../../src/server/zone/history";
import type { EnemyAttack } from "../../src/shared/content";
import type { Motion } from "../../src/shared/protocol/entities";
import type { Vec3 } from "../../src/shared/protocol/envelope";

type Ground = Parameters<typeof insideTelegraph>[0];
const enemy = CONTENT.enemies.MAGPIE!, move = enemy.attacks.find(attack => attack.verb === "LUNGE")!, seconds = windupSeconds(enemy, move), origin: Vec3 = [0, 0, 0];
const groundAt = (attack: EnemyAttack, yaw: number): Ground => ({ ...attackGround(attack), origin, yaw }) as Ground;
const lungeAt = (yaw: number) => groundAt(move, yaw);
const onCircle = (range: number, angle: number): Vec3 => [Math.sin(angle) * range, 0, Math.cos(angle) * range];
const bearing = (point: Vec3) => Math.atan2(point[0], point[2]);
const sample = (position: Vec3, at: number, sent?: number): Sample =>
  ({ at, motion: { position, velocity: [0, 0, 0], orientation: [0, 0, 0, 1], locomotion: "GROUNDED" } as unknown as Motion, ...(sent === undefined ? {} : { sent }) });
/** Poses of `where(ms)` every 50 ms up to `until`, the client's stamps `latency` ms before their acceptance. */
const scripted = (where: (ms: number) => Vec3, until: number, latency = 0, from = until - 400): Sample[] => {
  const out: Sample[] = [];
  for (let ms = from; ms <= until; ms += 50) out.push(sample(where(ms), ms + latency, ms));
  return out;
};
const circling = (range: number, rate: number, since = 0) => (ms: number) => onCircle(range, rate * (ms - since) / 1000);
const impact = (now: number) => now + seconds * 1000;

test("a captain who keeps circling at a steady pace is led into the locked telegraph", () => {
  for (const rate of [1, -1, 0.5]) {
    const range = 3, now = 1000, history = scripted(circling(range, rate), now), lead = fitLead(history, origin, now, impact(now))!;
    expect(lead.confidence).toBeGreaterThan(0.95);
    const arrival = circling(range, rate)(impact(now));
    expect(Math.abs(rate * seconds)).toBeLessThan(LEAD_CAP);
    expect(insideTelegraph(lungeAt(lead.yaw), arrival)).toBe(true);
  }
});

test("a captain sidestepping in a straight line is led along it", () => {
  const sprayer = CONTENT.enemies.IRRIGATION_SPRAYER!, spray = sprayer.attacks.find(attack => attack.verb === "SPRAY")!;
  const impactAt = 1000 + windupSeconds(sprayer, spray) * 1000, path = (ms: number): Vec3 => [-8 + 7 * ms / 1000, 0, 7];
  const lead = fitLead(scripted(path, 1000), origin, 1000, impactAt)!;
  expect(insideTelegraph(groundAt(spray, lead.yaw), path(impactAt))).toBe(true);
  expect(insideTelegraph(groundAt(spray, lead.yaw), path(1000))).toBe(false);
});

test("stopping or reversing after the wind-up starts dodges what was aimed", () => {
  const range = 3, now = 1000, lead = fitLead(scripted(circling(range, 1), now), origin, now, impact(now))!;
  expect(insideTelegraph(lungeAt(lead.yaw), circling(range, 1)(now))).toBe(false);
  expect(insideTelegraph(lungeAt(lead.yaw), circling(range, 1)(now - (impact(now) - now)))).toBe(false);
  const beside: Vec3 = circling(range, 1)(impact(now)); beside[0] += 1.5;
  expect(insideTelegraph(lungeAt(lead.yaw), beside)).toBe(false);
});

test("a captain who stopped before the wind-up is aimed at where they stand", () => {
  // Circling at a run until 1000 ms, then one pose standing and no more; the wind-up starts up to a second later.
  const path = circling(3, 2.3), standing = path(1055);
  const history = [...scripted(path, 1000), sample(standing, 1055, 1055)];
  for (const later of [200, 500, 960]) {
    const now = 1055 + later, lead = fitLead(history, origin, now, impact(now))!;
    expect(insideTelegraph(lungeAt(lead.yaw), standing)).toBe(true);
  }
});

test("the lead is capped at a quarter turn round the enemy", () => {
  const now = 1000;
  for (const rate of [3, -3]) {
    const lead = fitLead(scripted(circling(2, rate), now), origin, now, impact(now))!;
    expect(Math.abs(lead.yaw - bearing(circling(2, rate)(now)))).toBeCloseTo(LEAD_CAP, 9);
  }
});

test("a zig-zag is aimed at where the captain stands, not led", () => {
  const now = 1000, zig = (ms: number): Vec3 => onCircle(3, 0.35 * Math.sin(ms / 1000 * 2 * Math.PI * 2.5)), history = scripted(zig, now);
  const lead = fitLead(history, origin, now, impact(now))!, here = zig(now);
  expect(lead.confidence).toBeLessThan(0.3);
  expect(lead.yaw).toBeCloseTo(bearing(here), 9);
});

test("one A or D tap at wind-up start is aimed at where the captain stands", () => {
  const now = 1000, tap = (ms: number): Vec3 => onCircle(3, ms < 700 ? 0 : Math.min(0.25, (ms - 700) / 1000 * 2.5));
  const lead = fitLead(scripted(tap, now), origin, now, impact(now))!;
  expect(lead.yaw).toBeCloseTo(bearing(tap(now)), 9);
});

test("a target that has not moved, or too few poses, are aimed at where they stand", () => {
  const now = 1000, still = fitLead(scripted(() => onCircle(3, 0.7), now), origin, now, impact(now))!;
  expect(still.yaw).toBeCloseTo(0.7, 9);
  const few = fitLead([sample(onCircle(3, 0.7), now, now)], origin, now, impact(now))!;
  expect(few.confidence).toBe(0);
  expect(fitLead([], origin, now, impact(now))).toBeNull();
});

test("latency: a lead runs on from the latest sample's own stamp, not from now", () => {
  const range = 3, now = 1000, fresh = fitLead(scripted(circling(range, 1), now), origin, now, impact(now))!;
  const late = fitLead(scripted(circling(range, 1), now - 120, 120), origin, now, impact(now))!;
  // The late history ends 120 ms earlier on its own timeline, so its aim runs 120 ms further from its last pose: the same place.
  expect(late.yaw).toBeCloseTo(fresh.yaw, 6);
  const lateArrival = circling(range, 1)(impact(now));
  expect(insideTelegraph(lungeAt(late.yaw), lateArrival)).toBe(true);
});

test("a player 120 ms behind is judged where their own timeline puts them at the landing", () => {
  const landing = 2000, shape = lungeAt(0), inside = onCircle(2, 0), outside = onCircle(2, 1.2);
  // They step out at 1900 on their own clock; their samples reach the server 120 ms after they were sent.
  const stepped = scripted(ms => ms < 1900 ? inside : outside, 2000, 120, 1600);
  expect(positionAtStamp(stepped.slice(0, -2), landing)).toBeNull();
  expect(insideTelegraph(shape, positionAtStamp(stepped, landing)!)).toBe(false);
  const stayed = scripted(() => inside, 2000, 120, 1600);
  expect(insideTelegraph(shape, positionAtStamp(stayed, landing)!)).toBe(true);
  // Judged at the server's clock instead, the step would only have shown from 2020 onward and they would be hit.
  expect(insideTelegraph(shape, stepped.filter(s => s.at <= landing).at(-1)!.motion.position)).toBe(true);
});
