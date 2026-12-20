import { expect, test } from "bun:test";
import { quat, type Quat, type Vec3 } from "../../src/engine/math";
import { CLIP_LIST, MODEL_SETS } from "../../src/client/anim";
import { MAX_LAG } from "../../src/client/anim/person/acting";
import { DEFEAT_SETTLES } from "../../src/client/anim/person/defeat";
import { REACTION_SETTLES } from "../../src/client/anim/person/reactions";
import { Animator, gait, type AnimatorInput } from "../../src/client/anim/animator";
import type { Clip } from "../../src/client/anim/clip";
import { Pose } from "../../src/client/anim/pose";
import { CONTENT } from "../../src/shared/content";
import { autoIntervalSeconds, ENEMY_SPEED, windupSeconds } from "../../src/shared/rules";
import { RIGS } from "../../src/shared/rigs";
import { machineScale } from "../../src/shared/machine-model";
import { PERSON_SET } from "../../src/client/anim/person";
import { EMOTE_KINDS, emoteAction, SEATS, type Seat } from "../../src/shared/emotes";

const quatOf = (pose: Pose, slot: number): Quat => [pose.rot[slot * 4]!, pose.rot[slot * 4 + 1]!, pose.rot[slot * 4 + 2]!, pose.rot[slot * 4 + 3]!];
const input = (extra: Partial<AnimatorInput> = {}): AnimatorInput => ({
  velocity: [0, 0], turn: 0, grounded: true, rise: 0, stance: "none", ready: false, charge: null, aim: null, brace: 1,
  at: [0, 0, 0], heading: 0, ...extra,
});
/** Every pace an enemy moves at, and each under a 30% slow. */
const PACES = Object.values(ENEMY_SPEED).flatMap(speed => [speed, speed * 0.7]);
const WALKERS = ["OLD_HOIST", "HEAVY_LOADER", "DOCK_LOADER"] as const;
/** The enemies that play a machine model's own clips; a person who fights plays the person's weapon stances instead. */
const MACHINES = Object.values(CONTENT.enemies).filter(enemy => enemy.rig !== "PERSON");
/** The walker's ankles in the world while it walks straight ahead at `speed` until `frames` 120ths in, `act` playing over it at 0. */
function stride(enemy: (typeof WALKERS)[number], speed: number, act?: (animator: Animator) => void, frames = 480) {
  const set = MODEL_SETS[enemy]!, animator = new Animator(set), scale = machineScale({ id: enemy });
  const dt = 1 / 120, state = input({ velocity: [0, speed], ready: true });
  const ankle = (side: "L" | "R"): Vec3 => {
    let q = quatOf(animator.pose, animator.pose.root);
    let at: Vec3 = [animator.pose.move[0]!, animator.pose.move[1]!, animator.pose.move[2]! + state.at[2]];
    for (const name of ["Hips", `Thigh.${side}`, `Shin.${side}`, `Foot.${side}`]) {
      const bone = RIGS[set.rig].bones.find(bone => bone.name === name)!;
      const offset = quat.rotate(q, bone.position.map(v => v * scale) as Vec3);
      at = at.map((v, k) => v + offset[k]!) as Vec3;
      q = quat.multiply(quat.multiply(q, bone.rotation), quatOf(animator.pose, animator.pose.slot(name)));
    }
    return at;
  };
  let previous: Vec3[] = [], height = 0, verticalSpeed = 0, contacts = 0, slip = 0, acceleration = 0, footfalls = 0, offbeat = 0;
  // Each sole's height over the floor for the last tenth of a second, newest last.
  const lifts: number[][] = [[], []];
  for (let frame = -240; frame < frames; frame++) {
    if (frame === 0) act?.(animator);
    state.at = [0, 0, (frame + 241) * speed * dt];
    const steps = animator.footsteps;
    animator.update(dt, state);
    const feet = [ankle("L"), ankle("R")], y = animator.pose.move[1]!, vy = (y - height) / dt;
    for (let side = 0; side < 2; side++) {
      lifts[side]!.push(feet[side]![1] - 0.2 * scale);
      if (lifts[side]!.length > 12) lifts[side]!.shift();
    }
    if (frame > -120) {
      acceleration = Math.max(acceleration, Math.abs(vy - verticalSpeed) / dt);
      for (let side = 0; side < 2; side++) {
        // A running sole lands with a little of its swing's speed and grips within a frame (a run's plant): slip is
        // measured from its second frame down.
        const now = feet[side]!, before = previous[side]!, lift = lifts[side]!;
        if (lift.length < 3 || lift.slice(-3).some(height => Math.abs(height) > 1e-4)) continue;
        contacts++;
        slip = Math.max(slip, Math.hypot(now[0] - before[0], now[2] - before[2]) / dt);
      }
      // A footfall is heard as a sole comes down: one is within a centimetre of the floor now and was well up a moment ago.
      for (let n = steps; n < animator.footsteps; n++) {
        footfalls++;
        if (!lifts.some(lift => Math.abs(lift.at(-1)!) < 0.01 && Math.max(...lift) > 0.04)) offbeat++;
      }
    }
    previous = feet; height = y; verticalSpeed = vy;
  }
  return { animator, contacts, slip, acceleration, footfalls, offbeat };
}

test("walker soles hold their world contacts without jolting the body at every enemy pace, slowed or not", () => {
  for (const enemy of WALKERS) for (const speed of PACES) {
    const { contacts, slip, acceleration, footfalls, offbeat } = stride(enemy, speed), label = `${enemy} at ${speed.toFixed(2)} m/s`;
    // Soles that land stand planted for frames before they lift again (a dash's stance is only a few frames long).
    expect(contacts, `${label} grounded contacts`).toBeGreaterThan(footfalls / 2);
    expect(slip, `${label} sole slip m/s`).toBeLessThan(speed * 0.03);
    expect(acceleration, `${label} body acceleration m/s²`).toBeLessThan(120);
    // Two footfalls a stride, each as a sole lands (the footstep's sound).
    expect(footfalls, `${label} footfalls`).toBeGreaterThan(4);
    expect(offbeat, `${label} footfalls heard off a landing`).toBe(0);
  }
});

test("every machine's legs keep a readable cadence at every pace it moves at", () => {
  const moves: [Clip, number][] = [];
  for (const set of Object.values(MODEL_SETS)) for (const speed of PACES) {
    if (!set.legs) continue;
    const steps = 2 * speed / gait(set.locomotion, 0, speed, moves);
    expect(steps, `${set.id} at ${speed.toFixed(2)} m/s, steps a second`).toBeGreaterThan(1.5);
    expect(steps, `${set.id} at ${speed.toFixed(2)} m/s, steps a second`).toBeLessThan(7.5);
  }
});

test("a walker under way keeps stepping through a telegraph's dash and its recovery", () => {
  const legs = (pose: Pose) => ["Hips", "Thigh.L", "Shin.L", "Foot.L", "Thigh.R", "Shin.R", "Foot.R"].flatMap(name => quatOf(pose, pose.slot(name)));
  for (const enemy of WALKERS) for (const [speed, phase] of [[ENEMY_SPEED.dash, "dash"], [ENEMY_SPEED.run, "release"]] as const) {
    const attack = CONTENT.enemies[enemy]!.attacks[0]!, verb = attack.verb;
    if (phase === "dash" && !attack.dash) continue;
    const strike = (animator: Animator) => { animator.windUp(verb, 0.01); if (phase === "dash") animator.dash(0.5); else animator.release(); };
    const plain = stride(enemy, speed, undefined, 30), striking = stride(enemy, speed, strike, 30), label = `${enemy} ${verb} ${phase} at ${speed} m/s`;
    expect(striking.animator.fullBody, label).toContain(`${verb}:${phase}`);
    expect(striking.slip, `${label} sole slip m/s`).toBeLessThan(speed * 0.03);
    expect(legs(striking.animator.pose), `${label} legs`).toEqual(legs(plain.animator.pose));
    expect(Array.from(striking.animator.pose.rot), `${label} body`).not.toEqual(Array.from(plain.animator.pose.rot));
  }
});

test("a move's dash sets off from its strike without a jump, moves all through the dash, and recovers after", () => {
  const apart = (a: Pose, b: Pose) => Math.max(...Array.from(a.rot, (v, k) => Math.abs(v - b.rot[k]!)));
  for (const enemy of MACHINES) for (const move of enemy.attacks) {
    if (!move.dash) continue;
    const set = MODEL_SETS[enemy.model ?? enemy.id]!, label = `${enemy.id}/${move.verb}`, seconds = move.dash / ENEMY_SPEED.dash;
    const held = new Animator(set), dashing = new Animator(set);
    for (const animator of [held, dashing]) animator.windUp(move.verb, windupSeconds(enemy, move));
    for (let t = 0; t < windupSeconds(enemy, move) + 0.2; t += 1 / 60) { held.update(1 / 60, input()); dashing.update(1 / 60, input()); }
    expect(set.actions[`${move.verb}:dash`], label).toBeDefined();
    dashing.dash(seconds);
    held.update(1 / 60, input());
    dashing.update(1 / 60, input());
    expect(dashing.fullBody, label).toContain(`${move.verb}:dash`);
    expect(apart(dashing.pose, held.pose), `${label} leaving the strike`).toBeLessThan(0.03);
    const poses: Pose[] = [];
    for (let t = 1 / 60; t < seconds; t += 1 / 60) {
      dashing.update(1 / 60, input());
      poses.push(new Pose(set.rig).copy(dashing.pose));
    }
    // Never a held frame: every stretch of a sixth of the dash moves the body.
    const sixth = Math.max(1, Math.floor(poses.length / 6));
    for (let i = sixth; i < poses.length; i++) expect(apart(poses[i]!, poses[i - sixth]!), `${label} moving`).toBeGreaterThan(0.002);
    dashing.release();
    dashing.update(1 / 60, input());
    expect(dashing.fullBody, label).toContain(`${move.verb}:release`);
  }
});

test("every machine has its casts and a stable authored death matching dead-on-entry", () => {
  for (const enemy of MACHINES) {
    const set = MODEL_SETS[enemy.model ?? enemy.id]!;
    const verbs = enemy.attacks.map(move => move.verb);
    for (const verb of verbs) expect(set.actions[verb]?.hold).toBe(true);
    for (const left of [false, true]) {
      const animator = new Animator(set);
      animator.kill(false, left);
      const step = () => animator.update(1 / 30, input());
      for (let i = 0; i < 90; i++) step();
      const settled = new Float64Array(animator.pose.rot), position = new Float64Array(animator.pose.move);
      for (let i = 0; i < 30; i++) step();
      expect(animator.pose.curveOf("ground")).toBeCloseTo(1, 6);
      const enteredDead = new Animator(set);
      enteredDead.kill(true, left);
      enteredDead.update(0, input());
      // No exact authored-pose snapshot: live and already-dead instances must agree, and then remain still.
      for (let k = 0; k < settled.length; k++) {
        expect(Math.abs(animator.pose.rot[k]! - settled[k]!)).toBeLessThan(1e-9);
        expect(Math.abs(enteredDead.pose.rot[k]! - settled[k]!)).toBeLessThan(1e-9);
      }
      for (let k = 0; k < position.length; k++) {
        expect(Math.abs(animator.pose.move[k]! - position[k]!)).toBeLessThan(1e-9);
        expect(Math.abs(enteredDead.pose.move[k]! - position[k]!)).toBeLessThan(1e-9);
      }
    }
  }
});

test("every enemy's first auto survives cast release, incoming flinches and the next cast", () => {
  const state = input({ ready: true, aim: { yaw: 0.7, pitch: 0 } });
  const apart = (a: Animator, b: Animator) => Math.max(...Array.from(a.pose.rot, (v, k) => Math.abs(v - b.pose.rot[k]!)));
  for (const enemy of MACHINES) for (const move of enemy.attacks) {
    const set = MODEL_SETS[enemy.model ?? enemy.id]!;
    const baseline = new Animator(set), auto = new Animator(set), pair = [baseline, auto];
    const step = (seconds: number) => {
      for (let left = seconds; left > 1e-8; left -= 1 / 60)
        for (const animator of pair) animator.update(Math.min(left, 1 / 60), state);
    };
    for (const animator of pair) animator.windUp(move.verb, windupSeconds(enemy, move));
    step(windupSeconds(enemy, move));
    // The real encounter emits the telegraph's combat_hit before action_end and entity.cast clearing.
    for (const animator of pair) {
      animator.fire("none", move.verb);
      animator.release();
    }
    // Server ticks round the half-interval auto resumption up to 100 ms. Cutter and Hoist still recover here.
    const firstAuto = Math.ceil(autoIntervalSeconds(enemy) * 5) / 10;
    step(firstAuto);
    const recovering = set.actions[`${move.verb}:release`]!.clip.duration > firstAuto;
    if (recovering) expect(auto.fullBody, `${enemy.id}/${move.verb}`).toContain(`${move.verb}:release`);
    auto.fire("none", enemy.auto.verb);
    let peak = 0;
    const frames = Math.ceil((Math.max(...set.swings![enemy.auto.verb]!.map(clip => clip.duration)) + 0.25) * 60);
    for (let frame = 0; frame < frames; frame++) {
      if (frame === 3) for (const animator of pair) animator.hit([0, 1]);
      step(1 / 60);
      peak = Math.max(peak, apart(auto, baseline));
    }
    expect(peak, `${enemy.id}/${move.verb} first auto`).toBeGreaterThan(0.02);
    expect(apart(auto, baseline), `${enemy.id}/${move.verb} recovery`).toBeLessThan(1e-6);
    // An auto that has recovered must not leave a held pose over the next authoritative windup.
    for (const animator of pair) animator.windUp(move.verb, windupSeconds(enemy, move));
    step(windupSeconds(enemy, move));
    expect(apart(auto, baseline), `${enemy.id}/${move.verb} next cast`).toBeLessThan(1e-6);
    expect(auto.fullBody).toContain(move.verb);
  }
});

test("machine auto swings recover before the next auto is due", () => {
  for (const enemy of MACHINES) {
    const set = MODEL_SETS[enemy.model ?? enemy.id]!;
    const longest = Math.max(...set.swings![enemy.auto.verb]!.map(clip => clip.duration));
    expect(longest + 0.2, `${enemy.id} ${enemy.auto.verb}`).toBeLessThanOrEqual(autoIntervalSeconds(enemy));
  }
});

test("machine flinches cannot stack, restart continuously, or obscure attacks and death", () => {
  const set = MODEL_SETS.MAINTENANCE_DRONE!, quiet = input();
  const same = (a: Animator, b: Animator) => {
    expect(Array.from(a.pose.rot)).toEqual(Array.from(b.pose.rot));
    expect(Array.from(a.pose.move)).toEqual(Array.from(b.pose.move));
  };
  const once = new Animator(set), spammed = new Animator(set);
  once.hit(); spammed.hit();
  for (let frame = 0; frame < 36; frame++) {
    spammed.hit();
    once.update(1 / 60, quiet); spammed.update(1 / 60, quiet);
    same(once, spammed);
  }
  for (let frame = 0; frame < 6; frame++) {
    once.update(1 / 60, quiet); spammed.update(1 / 60, quiet);
  }
  spammed.hit();
  once.update(0.025, quiet); spammed.update(0.025, quiet);
  expect(Array.from(spammed.pose.rot)).not.toEqual(Array.from(once.pose.rot));

  for (const action of ["cast", "auto", "death"] as const) {
    const clean = new Animator(set), struck = new Animator(set);
    struck.hit();
    struck.update(0.025, quiet); clean.update(0.025, quiet);
    if (action === "death") struck.fire("none", "JAB");
    for (const animator of [clean, struck]) {
      if (action === "cast") animator.windUp("LUNGE", 1.05);
      else if (action === "auto") animator.fire("none", "JAB");
      else animator.kill();
    }
    for (let frame = 0; frame < 18; frame++) {
      struck.hit();
      clean.update(1 / 60, quiet); struck.update(1 / 60, quiet);
      same(clean, struck);
    }
  }
});

test("every clip the game plays has an id of its own", () => {
  const ids = CLIP_LIST.map(clip => clip.id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
});

test("every action the game plays on a captain or contact by name is in the person set: falls, flinches, respawns, take-offs, emotes and seats", () => {
  const named = ["death", "hit", "respawn", "takeoff", ...EMOTE_KINDS.map(kind => emoteAction({ kind })),
    ...(Object.keys(SEATS) as Seat[]).map(on => emoteAction({ kind: "sit", on }))];
  expect(named.filter(name => !PERSON_SET.actions[name])).toEqual([]);
});

test("every death, reaction and get-up holds still at least the longest part lag before it ends", () => {
  const settles = { ...DEFEAT_SETTLES, ...REACTION_SETTLES };
  for (const id of Object.keys(settles)) expect(CLIP_LIST.some(clip => clip.id === id), id).toBe(true);
  expect(Object.entries(settles).filter(([, seconds]) => seconds < MAX_LAG)).toEqual([]);
});
