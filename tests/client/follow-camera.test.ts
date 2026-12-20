import { describe, expect, test } from "bun:test";
import { gameplayCamera, OPEN_SPACE, type Framing } from "../../src/shared/camera";
import type { Vec3 } from "../../src/shared/protocol";
import { CAMERA } from "../../src/shared/rules";
import type { CameraAdjust } from "../../src/client/input/settings";
import { angleTo, FollowCamera, FollowSwing, mouseRoles, TURN, type SteerInput } from "../../src/client/scenes/follow-camera";

const ASPECT = 16 / 9, DEG = Math.PI / 180;
const open = (): Framing => ({ aspect: ASPECT, ...OPEN_SPACE });
/** An opaque plane, optionally a finite vertical patch; tests intersect the actual queried segment. */
function wall(z: number, low = -Infinity, high = Infinity): Framing {
  return {
    ...open(),
    obstruction: {
      blocked(from, to) {
        const dz = to[2] - from[2];
        if (Math.abs(dz) < 1e-12) return from[2] === z && from[1] >= low && from[1] <= high;
        const t = (z - from[2]) / dz;
        if (t < 0 || t > 1) return false;
        const y = from[1] + (to[1] - from[1]) * t;
        return y >= low && y <= high;
      },
    },
  };
}

type FrameInput = SteerInput & { moving: boolean; follow: CameraAdjust };
/** One simulated frame: controls, travel, then automatic follow. */
function step(camera: FollowCamera, input: FrameInput) {
  camera.steer(input);
  camera.follow(input.dt, input.moving ? 7 : 0, input.follow);
}

/** What the player does over the frame starting at `t` seconds, `dt` long (a drag calls `camera.look`). */
type Script = (t: number, dt: number, camera: FollowCamera) => Omit<FrameInput, "dt"> & { feet?: Vec3; framing?: Framing };
interface Sample {
  t: number; facing: number; yaw: number; behind: number; view: number; tilt: number; boom: number; feet: number; eye: Vec3; reach: number;
}

/**
 * Runs `script` for `seconds` at `fps` (the camera placed facing 0, with `setup` after), steering, then framing round
 * the feet each frame; samples at the end of every frame whose end is a multiple of `every` seconds.
 */
function run(fps: number, seconds: number, script: Script, setup?: (camera: FollowCamera) => void, every = 1 / 6): Sample[] {
  const camera = new FollowCamera();
  camera.place(0);
  setup?.(camera);
  const samples: Sample[] = [], frames = Math.round(seconds * fps), stride = Math.round(every * fps), dt = 1 / fps;
  for (let frame = 0; frame < frames; frame++) {
    const { feet = [0, 0, 0], framing = open(), ...input } = script(frame / fps, dt, camera);
    step(camera, { dt, ...input });
    const { eye, target } = camera.frame(feet, framing, dt);
    if ((frame + 1) % stride) continue;
    samples.push({
      t: (frame + 1) / fps, facing: camera.facing, yaw: camera.yaw, behind: angleTo(camera.facing - Math.PI, camera.yaw),
      view: Math.atan2(target[0] - eye[0], target[2] - eye[2]), tilt: Math.atan2(target[1] - eye[1], Math.hypot(target[0] - eye[0], target[2] - eye[2])),
      boom: camera.reach, feet: feet[1], eye: [...eye],
      reach: Math.hypot(eye[0] - feet[0], eye[1] - feet[1] - CAMERA.pivotHeight, eye[2] - feet[2]),
    });
  }
  return samples;
}

const still = { turn: 0, moving: false, buttons: 0, follow: "MOVING" as CameraAdjust };
const between = (t: number, from: number, to: number) => t >= from - 1e-9 && t < to - 1e-9;

describe("shared movement and grace gating", () => {
  test("moving during grace does not shorten it or add a movement delay afterward", () => {
    const swing = new FollowSwing(), grace = CAMERA.follow.graceSeconds, angle = 1;
    expect(swing.step(0.1, "MOVING", 7, true, true, angle)).toBe(0);
    expect(swing.step(grace / 2, "MOVING", 0, false, false, angle)).toBe(0);
    expect(swing.step(grace / 2, "MOVING", 7, false, false, angle)).toBe(0);
    expect(swing.step(1 / 60, "MOVING", 7, false, false, angle)).toBeGreaterThan(0);
  });

  test("slow travel starts follow but stationary motion and threshold noise do not", () => {
    const swing = new FollowSwing(), threshold = CAMERA.follow.movingSpeed;
    for (const speed of [0, threshold / 2, threshold])
      expect(swing.step(1, "MOVING", speed, false, false, 1)).toBe(0);
    expect(swing.step(1 / 60, "MOVING", threshold * 2, false, false, 1)).toBeGreaterThan(0);
  });

  test("a long hold renews grace, while placement clears it without a startup wait", () => {
    const swing = new FollowSwing(), grace = CAMERA.follow.graceSeconds;
    swing.step(grace * 2, "MOVING", 7, true, false, 1);
    expect(swing.step(grace, "MOVING", 7, false, false, 1)).toBe(0);
    expect(swing.step(1 / 60, "MOVING", 7, false, false, 1)).toBeGreaterThan(0);
    swing.step(0.1, "MOVING", 7, false, true, 1);
    swing.reset();
    expect(swing.step(1 / 60, "MOVING", 7, false, false, 1)).toBeGreaterThan(0);
  });

  test("crossing the grace boundary in one frame matches split frames", () => {
    const whole = new FollowSwing(), split = new FollowSwing(), grace = CAMERA.follow.graceSeconds;
    whole.step(0.1, "MOVING", 7, true, false, 1);
    split.step(0.1, "MOVING", 7, true, false, 1);
    const one = whole.step(grace + 0.2, "MOVING", 7, false, false, 1);
    expect(split.step(grace, "MOVING", 7, false, false, 1)).toBe(0);
    expect(split.step(0.2, "MOVING", 7, false, false, 1)).toBeCloseTo(one, 12);
  });
});

describe("the follow camera", () => {
  test("a run, key turns, steps, a zoom, an orbit, a right-drag steer and a run after it draw the same path at 30, 60 and 144 fps", () => {
    // Times are multiples of 1/6 s, so every frame rate sees each change on a frame.
    const script: Script = (t, dt, camera) => {
      if (Math.abs(t - 4) < 1e-9) camera.zoomBy(3);
      const orbit = between(t, 5, 5.5), steer = between(t, 6, 6.5);
      if (orbit) camera.look((1.2 / 0.5) * dt, (-5 / 0.5) * dt, false);
      if (steer) camera.look((-0.8 / 0.5) * dt, 0, true);
      const step = between(t, 1.5, 2.5) ? Math.floor((t - 1.5) * 6 + 1e-9) + 1 : t >= 2.5 ? 6 : 0;
      return {
        ...still,
        moving: between(t, 0.5, 3) || t >= 7,
        turn: (between(t, 1, 1.5) ? -1 : 0) + (between(t, 3.5, 4) ? 1 : 0),
        buttons: orbit ? 1 : steer ? 2 : 0,
        feet: [0, step * 0.25, 0],
      };
    };
    const paths = [30, 60, 144].map((fps) => run(fps, 9, script));
    const reference = paths.at(-1)!;
    for (const path of paths) {
      expect(path.length).toBe(reference.length);
      path.forEach((sample, i) => {
        const at = reference[i]!;
        expect(Math.abs(sample.facing - at.facing)).toBeLessThan(0.1 * DEG);
        expect(Math.abs(sample.yaw - at.yaw)).toBeLessThan(0.1 * DEG);
        expect(Math.abs(sample.boom - at.boom)).toBeLessThan(0.01);
        for (const axis of [0, 1, 2]) expect(Math.abs(sample.eye[axis]! - at.eye[axis]!)).toBeLessThan(0.03);
      });
    }
    // The key turns cancel; the right button turned the character to the orbited camera (1.2) and steered it 0.8 back.
    const end = reference.at(-1)!;
    expect(end.facing).toBeCloseTo(0.4, 3);
    expect(Math.abs(end.behind)).toBeLessThan(1e-9);
    expect(end.boom).toBeCloseTo(CAMERA.boom + 3, 2);
    expect(end.eye[1] - end.feet).toBeGreaterThan(CAMERA.pivotHeight);
  });

  test("a right-drag steers the character as the camera, at once: the facing is the view's heading every frame", () => {
    const path = run(60, 2, (t, dt, camera) => {
      const dragging = between(t, 0.5, 1.5);
      // An uneven hand: the mouse's turn varies frame to frame.
      if (dragging) camera.look(Math.sin(t * 9) * 3 * dt, 0, true);
      return { ...still, buttons: dragging ? 2 : 0 };
    }, (camera) => camera.look(1, 0, false), 1 / 60);
    // The orbit before it held the camera a radian off; the press turned the character to the camera.
    for (const sample of path.filter(({ t }) => t > 0.5 + 1e-9 && t <= 1.5 + 1e-9)) {
      expect(Math.abs(angleTo(sample.facing, sample.view))).toBeLessThan(1e-9);
      expect(Math.abs(sample.behind)).toBeLessThan(1e-9);
    }
    // Each frame's mouse turn lands on the view in that frame, whole.
    let mouse = 0;
    const camera = new FollowCamera();
    camera.place(0);
    for (let frame = 0; frame < 30; frame++) {
      const turn = (frame % 3) * 0.01;
      camera.look(turn, 0, true);
      mouse += turn;
      step(camera, { dt: 1 / 60, ...still, buttons: 2 });
      const { eye, target } = camera.frame([0, 0, 0], open(), 1 / 60);
      expect(Math.abs(angleTo(mouse, Math.atan2(target[0] - eye[0], target[2] - eye[2])))).toBeLessThan(1e-9);
      expect(Math.abs(angleTo(mouse, camera.facing))).toBeLessThan(1e-9);
    }
    // The drag's last turn and the button's release land in one frame: the character still turns with it.
    camera.look(0.05, 0, true);
    step(camera, { dt: 1 / 60, ...still });
    expect(Math.abs(angleTo(mouse + 0.05, camera.facing))).toBeLessThan(1e-9);
  });

  test("the camera swings behind after mouse-release grace, easing in from rest and out without overshoot", () => {
    const off = 1.5;
    const path = run(144, 4, () => ({ ...still, moving: true }), (camera) => camera.look(off, 0, false), 1 / 144);
    // A mouse orbit grants grace even though the character is already moving.
    const start = CAMERA.follow.graceSeconds;
    for (const sample of path.filter(({ t }) => t <= start)) expect(sample.behind).toBeCloseTo(off, 9);
    // It eases in: the first tenth of a second after it starts moves the camera under a degree and a half.
    const early = path.find(({ t }) => t >= start + 0.1)!;
    expect(off - early.behind).toBeGreaterThan(0);
    expect(off - early.behind).toBeLessThan(1.5 * DEG);
    // It arrives behind, never passing it.
    for (const sample of path) expect(sample.behind).toBeGreaterThanOrEqual(-1e-6);
    expect(path.at(-1)!.behind).toBeLessThan(2 * DEG);
  });

  test("a fresh run starts following immediately, including after grace expires while stopped", () => {
    for (const looked of [false, true]) {
      const camera = new FollowCamera(), dt = 1 / 60;
      camera.place(0);
      if (looked) {
        camera.look(1, 0, false);
        step(camera, { ...still, dt });
        step(camera, { ...still, dt: CAMERA.follow.graceSeconds });
      } else camera.yaw += 1;
      const before = camera.yaw;
      step(camera, { ...still, dt, moving: true });
      expect(camera.yaw).toBeLessThan(before);
      expect(before - camera.yaw).toBeLessThan(0.1 * DEG);
    }
  });

  test("no swing while a mouse button holds the camera", () => {
    const holding = run(60, 3, () => ({ ...still, moving: true, buttons: 1 }), (camera) => camera.look(1, 0, false));
    for (const sample of holding) expect(sample.behind).toBeCloseTo(1, 9);
  });

  test("large swings in either direction have bounded speed and acceleration and settle without overshoot", () => {
    const dt = 1 / 144;
    for (const offset of [-170, -90, -30, 30, 90, 170]) {
      const camera = new FollowCamera();
      camera.place(Math.PI);
      camera.yaw = offset * DEG;
      let velocity = 0;
      for (let i = 0; i < 6 / dt; i++) {
        const before = camera.yaw;
        step(camera, { ...still, dt, moving: true });
        const next = (camera.yaw - before) / dt;
        expect(Math.abs(next)).toBeLessThanOrEqual(CAMERA.follow.maxSpeed);
        // The smoothstep ramp bounds acceleration; settling is slower than this bound.
        expect(Math.abs(next - velocity) / dt).toBeLessThanOrEqual(1.5 * CAMERA.follow.maxSpeed / CAMERA.follow.rampSeconds);
        expect(camera.yaw * offset).toBeGreaterThanOrEqual(0);
        expect(Math.abs(camera.yaw)).toBeLessThanOrEqual(Math.abs(before));
        velocity = next;
      }
      expect(Math.abs(camera.yaw)).toBeLessThan(0.1 * DEG);
    }
  });

  test("mouse takeover cancels an active swing, including a drag delivered on release", () => {
    for (const [buttons, yaw, pitch] of [[1, 0, 0], [2, 0, 0], [1, 0.03, 0], [0, 0.03, 0], [0, 0, 1]]) {
      const camera = new FollowCamera(), dt = 1 / 120;
      camera.place(Math.PI);
      camera.yaw = Math.PI / 2;
      for (let i = 0; i < 90; i++) step(camera, { ...still, dt, moving: true });
      const before = camera.yaw;
      step(camera, { ...still, dt, moving: true });
      expect(camera.yaw).toBeLessThan(before);
      const held = camera.yaw;
      camera.look(yaw!, pitch!, buttons === 2);
      step(camera, { ...still, dt, moving: true, buttons: buttons! });
      expect(camera.yaw).toBe(held + yaw!);
      // Even a stationary press grants the full look hold on release.
      for (let i = 0; i < Math.floor(CAMERA.follow.graceSeconds / dt) - 1; i++) {
        step(camera, { ...still, dt, moving: true });
        expect(camera.yaw).toBe(held + yaw!);
      }
    }
  });

  test("a capped swing and its stop/restart draw the same path across frame rates", () => {
    const paths = [30, 60, 144].map(fps => run(fps, 6,
      t => ({ ...still, moving: t < 1 || t >= 1.5 }),
      camera => { camera.yaw += 170 * DEG; }));
    for (const path of paths) path.forEach((sample, i) => {
      expect(sample.yaw).toBeCloseTo(paths[2]![i]!.yaw, 9);
    });
    expect(Math.abs(paths[2]!.at(-1)!.behind)).toBeLessThan(0.2 * DEG);
  });

  test("Never never swings the camera on its own; the turn keys still turn the player's view with them", () => {
    const never = { ...still, follow: "NEVER" as CameraAdjust };
    const path = run(60, 6, (t) => ({ ...never, moving: true, turn: between(t, 2, 2.5) ? 1 : 0 }), (camera) => camera.look(1, 0, false));
    // Running with the camera orbited a radian off: it stays there through the run and through a turn.
    for (const sample of path) expect(sample.behind).toBeCloseTo(1, 9);
    expect(path.at(-1)!.facing).toBeLessThan(-1);
  });

  test("disabling follow cancels an active swing without a residual camera move", () => {
    const camera = new FollowCamera(), dt = 1 / 60;
    camera.place(0);
    camera.look(1, 0, false);
    const warmup = Math.ceil((CAMERA.follow.graceSeconds + 0.3) / dt);
    for (let i = 0; i < warmup; i++) step(camera, { ...still, dt, moving: true });
    const moving = camera.yaw;
    step(camera, { ...still, dt, moving: true });
    expect(camera.yaw).toBeLessThan(moving);
    const held = camera.yaw;
    for (let i = 0; i < 60; i++) {
      step(camera, { ...still, dt, moving: true, follow: "NEVER" });
      expect(camera.yaw).toBe(held);
    }
    for (let i = 0; i < 30; i++) step(camera, { ...still, dt, moving: true });
    expect(camera.yaw).toBeLessThan(held);
  });

  test("Adjust camera on foot: never holds, while moving swings only a moving body, always settles a stopped one", () => {
    const settle = (follow: CameraAdjust, moving: boolean) => run(60, 4, () => ({ ...still, follow, moving }), (camera) => camera.look(1, 0, false)).at(-1)!.behind;
    expect(settle("NEVER", true)).toBeCloseTo(1, 9);
    expect(settle("MOVING", false)).toBeCloseTo(1, 9);
    expect(Math.abs(settle("MOVING", true))).toBeLessThan(0.05);
    expect(settle("NEVER", false)).toBeCloseTo(1, 9);
    expect(Math.abs(settle("ALWAYS", false))).toBeLessThan(0.05);
  });

  test("always still waits out the mouse-release grace before settling a stopped body", () => {
    const swing = new FollowSwing(), grace = CAMERA.follow.graceSeconds;
    swing.step(0.1, "ALWAYS", 0, true, true, 1);
    expect(swing.step(grace / 2, "ALWAYS", 0, false, false, 1)).toBe(0);
    expect(swing.step(grace, "ALWAYS", 0, false, false, 1)).toBeGreaterThan(0);
  });

  test("the turn keys ramp in, stop dead, and carry the camera round with the character, never trailing it", () => {
    const path = run(144, 2, (t) => ({ ...still, turn: t < 0.5 ? -1 : 0 }), undefined, 1 / 144);
    // A short press turns finely: a tenth of a second turns only a few degrees.
    const tap = path.find(({ t }) => t >= 0.1)!;
    expect(tap.facing).toBeLessThan(4 * DEG);
    // Held, it reaches the full rate.
    const a = path.find(({ t }) => t >= 0.4)!, b = path.find(({ t }) => t >= 0.45)!;
    expect((b.facing - a.facing) / (b.t - a.t)).toBeCloseTo(TURN.rate, 1);
    // The camera stays square behind throughout; let go, both stop at once.
    for (const sample of path) {
      expect(Math.abs(sample.behind)).toBeLessThan(1e-9);
      expect(Math.abs(angleTo(sample.facing, sample.view))).toBeLessThan(1e-9);
    }
    const stopped = path.filter(({ t }) => t >= 0.5 + 1 / 144);
    for (const sample of stopped) expect(sample.facing).toBeCloseTo(stopped[0]!.facing, 9);
  });

  test("turning while a left-drag holds the camera turns only the character", () => {
    const path = run(60, 1, () => ({ ...still, buttons: 1, turn: 1 }));
    expect(path.at(-1)!.facing).toBeLessThan(-2);
    expect(path.at(-1)!.yaw).toBeCloseTo(-Math.PI, 9);
  });

  test("an idle camera retains its chosen orbit, heading, facing and position without drift", () => {
    const path = run(60, 4, () => still, (camera) => camera.look(0.7, 0, false), 1 / 60);
    const first = path[0]!;
    for (const sample of path) {
      expect(sample.view).toBe(first.view);
      expect(sample.yaw).toBe(first.yaw);
      expect(sample.facing).toBe(first.facing);
      expect(sample.eye).toEqual(first.eye);
    }
  });
});

describe("collision recovery", () => {
  const feet: Vec3 = [0, 0, 0];

  test("clearing cover recovers at its configured constant speed at 30, 60 and 144 fps, stopping at stored zoom", () => {
    for (const fps of [30, 60, 144]) {
      const camera = new FollowCamera(), dt = 1 / fps;
      camera.place(0);
      camera.zoomBy(5);
      camera.frame(feet, wall(-1), dt);
      const shortened = camera.reach, zoom = camera.zoom, yaw = camera.yaw, pitch = camera.pitch;
      expect(shortened).toBeLessThan(2);
      camera.frame(feet, open(), 0);
      expect(camera.reach).toBe(shortened);
      for (let frame = 1; frame <= fps * 2; frame++) {
        const pose = camera.frame(feet, open(), dt);
        const expected = Math.min(zoom, shortened + CAMERA.recoverySpeed * frame / fps);
        expect(camera.reach).toBeCloseTo(expected, 10);
        const eye = gameplayCamera(feet, yaw + Math.PI, pitch, expected, ASPECT).eye;
        for (const axis of [0, 1, 2]) expect(pose.eye[axis]!).toBeCloseTo(eye[axis]!, 10);
        expect(camera.zoom).toBe(zoom);
        expect(camera.yaw).toBe(yaw);
        expect(camera.pitch).toBe(pitch);
      }
    }
  });

  test("a new or renewed blocker retracts immediately without changing the chosen mouse angles or zoom", () => {
    const camera = new FollowCamera();
    camera.place(0);
    camera.look(0.4, -8, false);
    step(camera, { ...still, dt: 1 / 60 });
    const yaw = camera.yaw, pitch = camera.pitch, zoom = camera.zoom;
    camera.frame(feet, open(), 1 / 60);
    expect(camera.reach).toBe(zoom);
    camera.frame(feet, wall(-1), 0);
    expect(camera.reach).toBeLessThan(2);
    const shortened = camera.reach;
    camera.frame(feet, open(), 0.1);
    expect(camera.reach).toBeCloseTo(shortened + CAMERA.recoverySpeed * 0.1, 10);
    camera.frame(feet, wall(-0.25), 1 / 144);
    expect(camera.reach).toBeLessThan(0.5);
    expect(camera.yaw).toBe(yaw);
    expect(camera.pitch).toBe(pitch);
    expect(camera.zoom).toBe(zoom);
  });

  test("a recovery pose is solved again when an intermediate centre ray hits a patch the full boom misses", () => {
    const camera = new FollowCamera();
    camera.place(0);
    camera.pitch = 0;
    camera.frame(feet, wall(-0.5), 1 / 60);
    const limited = camera.reach + CAMERA.recoverySpeed * 0.1;
    const y = gameplayCamera(feet, 0, 0, limited, ASPECT).eye[1];
    const patch = wall(-0.25, y - 0.01, y + 0.01);
    const full = gameplayCamera(feet, 0, 0, camera.zoom, ASPECT);
    expect(patch.obstruction!.blocked(full.eye, [0, full.eye[1], 0])).toBe(false);
    const pose = camera.frame(feet, patch, 0.1);
    expect(camera.reach).toBeLessThan(limited - 0.05);
    expect(patch.obstruction!.blocked(pose.eye, [0, pose.eye[1], 0])).toBe(false);
    expect(patch.obstruction!.blocked([0, CAMERA.pivotHeight, 0], pose.eye)).toBe(false);
  });

  test("manual wheel zoom is immediate outside collision recovery and never overwrites the stored request", () => {
    const camera = new FollowCamera();
    camera.place(0);
    camera.frame(feet, open(), 1 / 60);
    camera.zoomBy(3);
    camera.frame(feet, open(), 0);
    expect(camera.reach).toBe(8);
    camera.zoomBy(-2);
    camera.frame(feet, open(), 0);
    expect(camera.reach).toBe(6);
    camera.frame(feet, wall(-1), 1 / 60);
    expect(camera.zoom).toBe(6);
    camera.zoomBy(-5.5);
    camera.frame(feet, open(), 0);
    expect(camera.reach).toBe(0.5);
    expect(camera.zoom).toBe(0.5);
  });

  test("placement forgets a shortened or recovering boom and frames the new safe pose immediately", () => {
    const camera = new FollowCamera();
    camera.place(0);
    camera.pitch = -22;
    camera.zoomBy(2);
    camera.frame(feet, wall(-1), 1 / 60);
    camera.frame(feet, open(), 0.1);
    expect(camera.reach).toBeLessThan(camera.zoom);
    camera.place(0.7);
    const pose = camera.frame([12, 3, 9], open(), 0);
    expect(camera.reach).toBe(7);
    expect(pose.eye).toEqual(gameplayCamera([12, 3, 9], camera.yaw + Math.PI, -22, 7, ASPECT).eye);
    expect(camera.pitch).toBe(-22);
    expect(camera.zoom).toBe(7);
    camera.place(0);
    camera.frame(feet, wall(-0.5), 0);
    expect(camera.reach).toBeLessThan(1);
  });

  test("recoil is immediately collision-solved but never accumulates into recovery drift", () => {
    const plain = new FollowCamera(), kicked = new FollowCamera(), dt = 1 / 144;
    for (const camera of [plain, kicked]) {
      camera.place(0);
      camera.frame(feet, wall(-1), dt);
    }
    for (let frame = 0; frame < 12; frame++) {
      plain.frame(feet, wall(-1), dt);
      kicked.frame(feet, { ...wall(-1), kick: 0.1 }, dt);
      expect(kicked.reach).toBeLessThan(1.2);
    }
    kicked.frame(feet, wall(-1), dt);
    expect(kicked.reach).toBe(plain.reach);
    for (let frame = 0; frame < 12; frame++) {
      plain.frame(feet, open(), dt);
      kicked.frame(feet, { ...open(), kick: 0.1 }, dt);
      expect(kicked.reach).toBeCloseTo(plain.reach + 0.1, 10);
      expect(kicked.zoom).toBe(CAMERA.boom);
    }
    plain.frame(feet, open(), dt);
    kicked.frame(feet, open(), dt);
    expect(kicked.reach).toBe(plain.reach);
  });
});

describe("the mouse buttons", () => {
  test("by default the right button steers the character and the left orbits; swapping trades them", () => {
    expect(mouseRoles(2, false)).toBe(2);
    expect(mouseRoles(1, false)).toBe(1);
    expect(mouseRoles(3, false)).toBe(3);
    expect(mouseRoles(2, true)).toBe(1);
    expect(mouseRoles(1, true)).toBe(2);
    expect(mouseRoles(3, true)).toBe(3);
    // The middle button and beyond play no part.
    expect(mouseRoles(4, false)).toBe(0);
    expect(mouseRoles(5, true)).toBe(2);
  });

  test("a right-drag turns the character with the camera and a left-drag orbits the camera alone; swapped, the other way", () => {
    for (const swap of [false, true]) {
      const drag = (button: number) => {
        const camera = new FollowCamera();
        camera.place(0);
        const buttons = mouseRoles(button, swap);
        camera.look(0.6, 0, (buttons & 2) !== 0);
        step(camera, { dt: 1 / 60, ...still, buttons });
        return camera;
      };
      const [steers, orbits] = swap ? [drag(1), drag(2)] : [drag(2), drag(1)];
      expect(Math.abs(angleTo(steers.yaw + Math.PI, steers.facing))).toBeLessThan(1e-12);
      expect(steers.facing).toBeCloseTo(0.6, 12);
      expect(orbits.facing).toBe(0);
      expect(orbits.yaw).toBeCloseTo(0.6 - Math.PI, 12);
    }
  });
});
