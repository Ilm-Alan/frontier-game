// A client on foot against the real zone shard: Prediction (the send cadence and replay), the zone's own movement step and
// the follow camera's turn keys, frame by frame on the Wire's clock. Mirrors the ground scene's `walk` and `sendMotion`.
import { groundPace } from "../../src/client/input/toggles";
import { Prediction, type MoveInput } from "../../src/client/net/prediction";
import { FollowCamera } from "../../src/client/scenes/follow-camera";
import { RUN_SPEED } from "../../src/shared/ground";
import { encodeMessage } from "../../src/shared/protocol";
import type { MotionAck } from "../../src/shared/protocol";
import { quatYaw } from "../../src/shared/protocol/entities";
import { zoneGeometry } from "../../src/shared/world";
import type { Wire } from "./rig";

interface WalkKeys { forward: boolean; back: boolean; strafeLeft: boolean; strafeRight: boolean; turnLeft: boolean; turnRight: boolean }
const NO_KEYS: WalkKeys = { forward: false, back: false, strafeLeft: false, strafeRight: false, turnLeft: false, turnRight: false };
/** A key edge at `at` ms; `jump` presses the jump key (buffered as the scene does). */
type WalkEvent = readonly [at: number, change: Partial<WalkKeys> & { jump?: true }];

/** How long a jump press waits for the ground, s. */
const JUMP_BUFFER_S = 0.15;

export class WalkClient {
  readonly prediction: Prediction;
  readonly sends: number[] = [];
  /** Each key edge and the frame time its motion update went out. */
  readonly edges: { at: number; sent: number | null }[] = [];
  /** Acknowledgements the shard answered with, by outcome. */
  readonly outcomes = { accepted: 0, corrected: 0, resync: 0 };
  keys: WalkKeys = { ...NO_KEYS };
  private readonly camera = new FollowCamera();
  private events: WalkEvent[] = [];
  private lastFrame: number;
  private controls = "";
  private actionPending = false;
  private jumpBuffer = 0;
  constructor(readonly wire: Wire) {
    const movement = wire.client.movement!, geometry = zoneGeometry(movement.frameId).world;
    const step = (...args: Parameters<typeof geometry.stepMovement>) => geometry.stepMovement(...args);
    this.prediction = new Prediction(step, movement.motion);
    this.prediction.reset(movement, step);
    this.camera.place(quatYaw(movement.motion.orientation));
    this.lastFrame = wire.h.clock;
  }

  /**
   * Turns the character to the heading, from where it stands, that this zone's own step runs straight for `seconds` at the
   * run's pace with no wall to slide on or step to climb, so a steady run is steady whatever the map around it becomes.
   */
  faceOpenGround(seconds = 3) {
    const { motion, frameId } = this.wire.client.movement!, world = zoneGeometry(frameId).world;
    for (let k = 0; k < 32; k++) {
      const facing = k * Math.PI / 16, input: MoveInput = { x: Math.sin(facing) * RUN_SPEED, z: Math.cos(facing) * RUN_SPEED, jump: false, yaw: facing };
      let at = motion;
      for (let frame = 0; frame < seconds * 60; frame++) at = world.stepMovement(at, input, 1 / 60, []);
      if (Math.abs(Math.hypot(at.velocity[0], at.velocity[2]) - RUN_SPEED) < 1e-9 && Math.abs(at.position[1] - motion.position[1]) < 1e-9
        && Math.hypot(at.position[0] - motion.position[0], at.position[2] - motion.position[2]) > seconds * RUN_SPEED - 0.01) {
        this.camera.place(facing);
        return;
      }
    }
    throw new Error("no open ground to run on");
  }

  press(...events: WalkEvent[]) {
    this.events = [...this.events, ...events].sort((a, b) => a[0] - b[0]);
  }

  frame(now: number) {
    this.wire.runTo(now);
    const dt = Math.max(0, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    while (this.events.length && this.events[0]![0] <= now) {
      const [at, { jump, ...change }] = this.events.shift()!;
      this.keys = { ...this.keys, ...change };
      if (jump) this.jumpBuffer = JUMP_BUFFER_S;
      this.edges.push({ at, sent: null });
    }
    for (const message of this.wire.arrived(now)) {
      if (message.op !== "motion_ack") continue;
      const ack = message.d as MotionAck, outcome = this.prediction.ack(ack, now);
      if (outcome === "KEPT") this.outcomes.accepted++;
      else if (outcome === "REPLAYED") this.outcomes.corrected++;
      else if (outcome === "RESYNC") this.outcomes.resync++;
    }
    this.walk(dt, now);
  }

  private walk(dt: number, now: number) {
    const { keys } = this, n = (on: boolean) => on ? 1 : 0;
    const forward = n(keys.forward) - n(keys.back), strafe = n(keys.strafeRight) - n(keys.strafeLeft), turn = n(keys.turnRight) - n(keys.turnLeft);
    const jumping = this.jumpBuffer > 0 && this.prediction.motion.locomotion === "GROUNDED";
    const controls = `${forward},${strafe},${turn},false`;
    if (controls !== this.controls || jumping) this.actionPending = true;
    this.controls = controls;
    this.camera.steer({ dt, turn, buttons: 0 });
    const facing = this.camera.facing, length = Math.max(1, Math.hypot(strafe, forward)), speed = groundPace(false, forward < 0, RUN_SPEED);
    const input: MoveInput = {
      x: ((forward * Math.sin(facing) - strafe * Math.cos(facing)) / length) * speed,
      z: ((forward * Math.cos(facing) + strafe * Math.sin(facing)) / length) * speed,
      jump: jumping, yaw: facing,
    };
    this.jumpBuffer = jumping ? 0 : Math.max(0, this.jumpBuffer - dt);
    this.prediction.step(input, dt, now);
    const update = this.prediction.due(now, this.actionPending ? 0 : undefined);
    if (!update) return;
    const seq = this.wire.client.send("motion_update", JSON.parse(encodeMessage(update)));
    this.prediction.sent(seq);
    this.actionPending = false;
    this.sends.push(now);
    for (const edge of this.edges) if (edge.sent === null) edge.sent = now;
  }
}
