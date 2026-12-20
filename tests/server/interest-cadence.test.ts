import { describe, expect, test } from "bun:test";
import type { EntityRef } from "../../src/shared/protocol/ids";
import { Interest, MOTION_CADENCE, SCAN, View, type Frame, type Viewer } from "../../src/server/shard/interest";
import { LOCAL_RANGE, MotionDecoder, motionAt, yawQuat, type Entity, type Motion, type ServerEvents } from "../../src/shared/protocol/entities";
import { decodeServerFrame, encodeMessage, encodePayload, frameOp, serverFrame, type Vec3 } from "../../src/shared/protocol/envelope";
import type {} from "../../src/shared/protocol/zone";
import type {} from "../../src/shared/protocol/space";

const entity = (id: string, position: Vec3 = [0, 0, 0], kind = "PLAYER"): Entity => ({
  id, kind, name: id, motion: motionAt(position), asOf: 0,
});
const frame = (overrides: Partial<Frame> = {}): Frame => ({
  id: "MAIN", scene: "ZONE", collision: null, sight: undefined, range: 160, entities: new Map(), ...overrides,
});

/** Only observed clients retain payloads. The thousand-viewer case counts all other deliveries as they happen. */
class Client {
  readonly entities = new Map<string, Entity>();
  readonly decoder = new MotionDecoder();
  readonly enters: ServerEvents["entity_enter"][] = [];
  readonly updates: ServerEvents["entity_update"][] = [];
  readonly leaves: ServerEvents["entity_leave"][] = [];
  readonly batches: ServerEvents["entity_motion"][] = [];
  readonly samples: { id: string; motion: Motion; asOf: number }[] = [];
  constructor(self: Entity) {
    const copy = JSON.parse(encodeMessage(self)) as Entity;
    this.entities.set(copy.id, copy);
    this.decoder.enter(0 as EntityRef, copy);
  }
  receive(op: keyof ServerEvents, payload: unknown) {
    // Match the real transport's precision; never retain a live server entity or motion object.
    const data = decodeServerFrame(serverFrame(1, 0, null, [frameOp(op, encodePayload(op, payload))])).m[0]![1];
    switch (op) {
      case "entity_enter": {
        const entry = data as ServerEvents["entity_enter"];
        this.enters.push(entry);
        this.entities.set(entry.entity.id, entry.entity);
        this.decoder.enter(entry.ref, entry.entity);
        break;
      }
      case "entity_update": {
        const update = data as ServerEvents["entity_update"];
        this.updates.push(update);
        Object.assign(this.entities.get(update.id)!, update);
        if (update.motion) this.decoder.place(update.id, update.motion);
        break;
      }
      case "entity_leave": {
        const leave = data as ServerEvents["entity_leave"];
        this.leaves.push(leave);
        this.entities.delete(leave.id);
        this.decoder.leave(leave.id);
        break;
      }
      case "entity_motion": {
        const batch = data as ServerEvents["entity_motion"];
        this.batches.push(batch);
        for (const sample of this.decoder.decode(batch)) {
          this.samples.push(sample);
          Object.assign(this.entities.get(sample.id)!, { motion: sample.motion, asOf: sample.asOf });
        }
        break;
      }
    }
  }
  clear() {
    this.enters.length = this.updates.length = this.leaves.length = this.batches.length = this.samples.length = 0;
  }
}

function harness(count: number, options: { colocated?: boolean; frame?: Frame } = {}) {
  const main = options.frame ?? frame();
  const viewers: Viewer[] = [];
  const clients = new Map<string, Client>();
  const deliveries = new Map<string, { enters: number; leaves: number; batches: number }>();
  const visibility = new Map<string, Set<string>>();
  const shown = { value: (body: Entity, _viewerId: string): Entity => body };
  // How many viewer-entity pairs have been asked after: once for each one a viewer looks at and may hold.
  let asked = 0;
  // The shard's refs: one per entity, never repeated.
  const refs = new Map<string, EntityRef>();
  const interest = new Interest({
    viewers: () => viewers,
    seenBy: (body, viewerId) => shown.value(body, viewerId),
    sees: (body, viewerId) => (asked++, !visibility.get(body.id)?.has(viewerId)),
    ref: id => refs.get(id) ?? refs.set(id, refs.size + 1 as EntityRef).get(id)!,
    send(viewer, op, payload) {
      const counts = deliveries.get(viewer.entity.id)!;
      if (op === "entity_enter") counts.enters++;
      if (op === "entity_leave") counts.leaves++;
      if (op === "entity_motion") counts.batches++;
      clients.get(viewer.entity.id)?.receive(op, payload);
    },
  });
  for (let i = 0; i < count; i++) {
    // Density is the frame's viewer count, not how many payloads the test elects to retain.
    const self = entity(`VIEWER_${i}`, options.colocated || i === 0 ? [0, 0, 0] : [i * 1_000_000, 0, 0]);
    const viewer = { entity: self, view: new View(), frame: main };
    viewers.push(viewer);
    main.entities.set(self.id, self);
    deliveries.set(self.id, { enters: 0, leaves: 0, batches: 0 });
    interest.reset(viewer);
  }
  return {
    main, viewers, interest, deliveries, visibility, shown, asked: () => asked,
    watch(index = 0) {
      const viewer = viewers[index]!;
      const client = new Client(viewer.entity);
      clients.set(viewer.entity.id, client);
      return client;
    },
    add(body: Entity) { main.entities.set(body.id, body); return body; },
  };
}
const move = (body: Entity, at: number, patch: Partial<Motion>) => {
  body.motion = { ...body.motion, ...patch };
  body.asOf = at;
};

describe("interest motion cadence", () => {
  test("shared ship and captain samples retain both identities, isolate visibility and separate cleanly", () => {
    const h = harness(2, { colocated: true, frame: frame({ scene: "HELM", range: 10_000 }) });
    const both = h.watch(), shipOnly = h.watch(1);
    const captain = h.add(entity("CAPTAIN", [1, 0, 0]));
    const ship = h.add(entity("SHIP", [1, 0, 0], "SHIP"));
    h.visibility.set(captain.id, new Set(["VIEWER_1"]));
    h.interest.pass(0);
    both.clear(); shipOnly.clear();
    ship.motion = captain.motion = motionAt([2, 0, 0], [0.2, 0.1, 0.3, 0.9]);
    ship.asOf = captain.asOf = 100;
    h.interest.pass(100);
    expect(both.samples.map(sample => sample.id)).toEqual([captain.id, ship.id]);
    expect(both.entities.get(captain.id)!.kind).toBe("PLAYER");
    expect(both.entities.get(ship.id)!.kind).toBe("SHIP");
    expect(both.entities.get(captain.id)!.motion).toEqual(both.entities.get(ship.id)!.motion);
    expect(shipOnly.samples.map(sample => sample.id)).toEqual([ship.id]);
    expect(shipOnly.entities.has(captain.id)).toBe(false);
    expect(shipOnly.entities.get(ship.id)!.motion).toEqual(both.entities.get(ship.id)!.motion);
    both.clear(); shipOnly.clear();
    move(captain, 200, { position: [3, 0, 0], orientation: yawQuat(0.4) });
    move(ship, 200, { position: [4, 0, 0] });
    h.interest.pass(200);
    expect(both.entities.get(captain.id)!.motion.position).toEqual([3, 0, 0]);
    expect(both.entities.get(captain.id)!.motion.orientation).toEqual(yawQuat(0.4));
    expect(both.entities.get(ship.id)!.motion.position).toEqual([4, 0, 0]);
    expect(shipOnly.entities.get(ship.id)!.motion).toEqual(both.entities.get(ship.id)!.motion);
  });

  test("players beyond the dense cadence threshold remain visible while their motion is throttled", () => {
    const count = MOTION_CADENCE.denseViewers + 1, h = harness(count, { colocated: true });
    const first = h.watch(), last = h.watch(count - 1);
    h.interest.pass(0);
    for (const viewer of h.viewers) {
      expect(h.deliveries.get(viewer.entity.id)!.enters).toBe(count - 1);
      expect(viewer.view.known.size).toBe(count);
    }
    expect(first.entities.size).toBe(count);
    expect(last.entities.size).toBe(count);
    first.clear(); last.clear();
    for (let at = 100; at <= 500; at += 100) {
      for (const viewer of h.viewers) move(viewer.entity, at, { position: [at / 1000, 0, 0], velocity: [1, 0, 0] });
      h.interest.pass(at);
      for (const viewer of h.viewers) {
        const delivered = h.deliveries.get(viewer.entity.id)!;
        expect(delivered.enters).toBe(count - 1);
        expect(delivered.leaves).toBe(0);
        expect(delivered.batches).toBe(at < 500 ? 0 : 1);
        expect(viewer.view.known.size).toBe(count);
      }
      expect(first.entities.size).toBe(count);
      expect(last.entities.size).toBe(count);
    }
    for (const [client, ownId] of [[first, "VIEWER_0"], [last, `VIEWER_${count - 1}`]] as const) {
      expect(client.samples).toHaveLength(count - 1);
      expect(new Set(client.samples.map(sample => sample.id)).size).toBe(count - 1);
      expect(client.samples.some(sample => sample.id === ownId)).toBe(false);
      for (const sample of client.samples) {
        expect(sample.motion.position).toEqual([0.5, 0, 0]);
        expect(sample.motion.velocity).toEqual([1, 0, 0]);
        expect(sample.asOf).toBe(500);
      }
    }
  });

  test("throttled deltas accumulate every motion group against the last sent sample, then can return to the original state", () => {
    const h = harness(128);
    const client = h.watch();
    const player = h.add(entity("REMOTE_PLAYER", [100, 0, 0]));
    const ship = h.add(entity("REMOTE_SHIP", [100, 0, 0], "SHIP"));
    h.interest.pass(0);
    client.clear();
    for (const body of [player, ship]) move(body, 100, { position: [101.234, 2.345, 3.456] });
    h.interest.pass(100);
    for (const body of [player, ship]) move(body, 200, { velocity: [1.234, 2.345, 3.456] });
    h.interest.pass(200);
    move(player, 300, { orientation: yawQuat(0.12345), locomotion: "AIRBORNE" });
    move(ship, 300, { orientation: [Math.sin(0.1), 0, 0, Math.cos(0.1)], locomotion: "AIRBORNE" });
    h.interest.pass(300);
    for (const body of [player, ship]) move(body, 400, { acceleration: [2, 3, 4], angularVelocity: [1, 2, 3] });
    h.interest.pass(400);
    expect(client.batches).toHaveLength(0);
    h.interest.pass(500); // No new source object at the due tick: the previously deferred source must still be sent.
    expect(client.samples).toHaveLength(2);
    for (const sample of client.samples) {
      expect(sample.motion.position).toEqual([101.23, 2.35, 3.46]);
      expect(sample.motion.velocity).toEqual([1.23, 2.35, 3.46]);
      expect(sample.motion.locomotion).toBe("AIRBORNE");
      expect(sample.motion.acceleration).toEqual([0, 0, 0]);
      expect(sample.motion.angularVelocity).toEqual([0, 0, 0]);
      expect(sample.asOf).toBe(400);
    }
    expect(client.entities.get(player.id)!.motion.orientation).toEqual(yawQuat(0.123));
    const norm = Math.hypot(0.0998, 0.995);
    const rotation = client.entities.get(ship.id)!.motion.orientation;
    expect(rotation[0]).toBeCloseTo(0.0998 / norm, 10);
    expect(rotation[3]).toBeCloseTo(0.995 / norm, 10);
    client.clear();
    for (const body of [player, ship]) move(body, 600, { position: [100, 0, 0] });
    h.interest.pass(600);
    for (const body of [player, ship]) move(body, 700, { velocity: [0, 0, 0] });
    h.interest.pass(700);
    for (const body of [player, ship]) move(body, 800, { orientation: [0, 0, 0, 1], locomotion: "GROUNDED" });
    h.interest.pass(800);
    h.interest.pass(900);
    expect(client.samples).toHaveLength(0);
    h.interest.pass(1000);
    expect(client.samples).toHaveLength(2);
    for (const sample of client.samples) {
      expect(sample.motion).toEqual(motionAt([100, 0, 0]));
      expect(sample.asOf).toBe(800);
    }
    client.clear();
    h.interest.pass(1100);
    h.interest.pass(1500);
    expect(client.batches).toHaveLength(0);
  });

  test("peers entering during a bank retain independent yaw through an upright transition", () => {
    const h = harness(2, { colocated: true });
    const clients = [h.watch(0), h.watch(1)];
    const ship = h.add(entity("BANKING", [5, 0, 0], "SHIP"));
    h.interest.pass(0);
    h.visibility.set(ship.id, new Set([h.viewers[1]!.entity.id]));
    h.interest.pass(100);
    move(ship, 200, { orientation: yawQuat(0.4) });
    h.interest.pass(200);
    const norm = Math.hypot(0.2, 0.3, 0.9);
    move(ship, 300, { orientation: [0.2 / norm, 0.3 / norm, 0, 0.9 / norm] });
    h.interest.pass(300);
    h.visibility.delete(ship.id);
    h.interest.pass(400);
    move(ship, 500, { position: [6, 0, 0] });
    h.interest.pass(500);
    for (const client of clients) expect(client.entities.get(ship.id)!.motion.position).toEqual([6, 0, 0]);
    move(ship, 600, { orientation: yawQuat(-0.7) });
    h.interest.pass(600);
    for (const client of clients) expect(client.entities.get(ship.id)!.motion.orientation).toEqual(yawQuat(-0.7));
  });

  test("public fields and teleports publish immediately during a far-motion window and placement restarts that window", () => {
    const h = harness(128);
    const client = h.watch();
    const remote = h.add(entity("REMOTE", [100, 0, 0]));
    h.interest.pass(0);
    client.clear();
    move(remote, 100, { position: [101, 0, 0] });
    h.interest.pass(100);
    remote.name = "Changed immediately";
    remote.level = 2;
    h.interest.publish(remote, h.main, 100);
    expect(client.updates).toEqual([{ id: remote.id, name: remote.name, level: 2 }]);
    expect(client.entities.get(remote.id)!.motion.position).toEqual([100, 0, 0]);
    expect(client.batches).toHaveLength(0);
    move(remote, 150, { position: [110.1234567, 0, 0], velocity: [2.345, 0, 0] });
    h.interest.publish(remote, h.main, 150, true);
    expect(client.updates.at(-1)).toMatchObject({ id: remote.id, asOf: 150, motion: { position: [110.123457, 0, 0], velocity: [2.35, 0, 0] } });
    client.clear();
    move(remote, 200, { position: [111.234, 0, 0] });
    h.interest.pass(200);
    remote.name = "Another field-only update";
    h.interest.publish(remote, h.main, 300);
    for (const at of [300, 400, 500, 600]) h.interest.pass(at);
    expect(client.updates).toEqual([{ id: remote.id, name: remote.name }]);
    expect(client.batches).toHaveLength(0);
    h.interest.pass(700);
    expect(client.samples).toHaveLength(1);
    expect(client.samples[0]).toMatchObject({ id: remote.id, asOf: 200, motion: { position: [111.23, 0, 0], velocity: [2.35, 0, 0] } });
  });
});

describe("interest field baseline isolation", () => {
  test("viewer-private tags and fields never leak into peers or mutate their public baselines", () => {
    const h = harness(3, { colocated: true });
    const clients = [h.watch(0), h.watch(1), h.watch(2)];
    const remote = h.add({ ...entity("TAGGED", [5, 0, 0], "ENEMY"), level: 1 });
    let owner = h.viewers[0]!.entity.id;
    h.shown.value = (body, viewerId) => body === remote ? {
      ...body, tag: { loot: viewerId === owner, xp: viewerId === owner, quest: viewerId === owner },
      hostile: viewerId !== owner, opened: viewerId === owner,
    } : body;
    h.interest.pass(0);
    const assertRights = () => {
      for (let i = 0; i < clients.length; i++) {
        const owns = h.viewers[i]!.entity.id === owner;
        expect(clients[i]!.entities.get(remote.id)).toMatchObject({
          tag: { loot: owns, xp: owns, quest: owns }, hostile: !owns, opened: owns,
        });
      }
      expect(remote.tag).toBeUndefined();
      expect(remote.hostile).toBeUndefined();
      expect(remote.opened).toBeUndefined();
    };
    assertRights();
    for (const client of clients) client.clear();
    remote.name = "Public name";
    h.interest.publish(remote, h.main, 100);
    for (const client of clients) expect(client.updates).toEqual([{ id: remote.id, name: "Public name" }]);
    assertRights();
    for (const client of clients) client.clear();
    owner = h.viewers[1]!.entity.id;
    h.interest.publish(remote, h.main, 200);
    expect(clients[0]!.updates).toEqual([{ id: remote.id, tag: { loot: false, xp: false, quest: false }, hostile: true, opened: false }]);
    expect(clients[1]!.updates).toEqual([{ id: remote.id, tag: { loot: true, xp: true, quest: true }, hostile: false, opened: true }]);
    expect(clients[2]!.updates).toHaveLength(0);
    assertRights();
    for (const client of clients) client.clear();
    h.interest.publish(remote, h.main, 300);
    for (const client of clients) expect(client.updates).toHaveLength(0);
    remote.level = 2;
    h.interest.publish(remote, h.main, 400);
    for (const client of clients) expect(client.updates).toEqual([{ id: remote.id, level: 2 }]);
    assertRights();
  });

  test("public field baselines compare encoded precision, including in-place nested changes", () => {
    const h = harness(3, { colocated: true });
    const clients = [h.watch(0), h.watch(1), h.watch(2)];
    const remote = h.add({
      ...entity("METERED", [5, 0, 0]),
      shields: { value: 1.231, max: 100, regenPerSecond: 0, asOf: 0 },
    });
    h.interest.pass(0);
    for (const client of clients) {
      expect(client.entities.get(remote.id)!.shields!.value).toBe(1.23);
      client.clear();
    }
    remote.shields!.value = 1.234;
    h.interest.publish(remote, h.main, 100);
    for (const client of clients) expect(client.updates).toHaveLength(0);
    remote.shields!.value = 1.236;
    h.interest.publish(remote, h.main, 200);
    for (const client of clients) {
      expect(client.updates).toEqual([{
        id: remote.id, shields: { value: 1.24, max: 100, regenPerSecond: 0, asOf: 0 },
      }]);
      client.clear();
    }
    h.interest.publish(remote, h.main, 300);
    for (const client of clients) expect(client.updates).toHaveLength(0);
  });

  test("received acknowledges only one viewer and cannot suppress peer updates", () => {
    const h = harness(3, { colocated: true });
    const clients = [h.watch(0), h.watch(1), h.watch(2)];
    const remote = h.add({ ...entity("SYNCED", [5, 0, 0]), level: 1 });
    h.interest.pass(0);
    for (const client of clients) client.clear();
    // A real combat sync already conveyed this field to only the first viewer.
    clients[0]!.receive("entity_update", { id: remote.id, level: 2 });
    h.interest.received(h.viewers[0]!, remote.id, "level", encodeMessage(2));
    clients[0]!.clear();
    remote.level = 2;
    h.interest.publish(remote, h.main, 100);
    expect(clients[0]!.updates).toHaveLength(0);
    for (const client of clients.slice(1)) expect(client.updates).toEqual([{ id: remote.id, level: 2 }]);
    for (const client of clients) {
      expect(client.entities.get(remote.id)!.level).toBe(2);
      client.clear();
    }
    remote.level = 3;
    h.interest.publish(remote, h.main, 200);
    for (const client of clients) expect(client.updates).toEqual([{ id: remote.id, level: 3 }]);
    for (const client of clients) client.clear();
    h.interest.publish(remote, h.main, 300);
    for (const client of clients) expect(client.updates).toHaveLength(0);
  });
});

describe("interest boundaries are independent of motion cadence", () => {
  test("sight, exact near/range boundaries, and linger still decide visibility every pass", () => {
    const h = harness(128, { frame: frame({
      range: 160,
      sight: { place: at => at[2] < 0 ? 1 : 0, sees: (from, to) => from === to },
    }) });
    const client = h.watch(), near = LOCAL_RANGE.ground;
    const inner = h.add(entity("NEAR_THROUGH_WALL", [0, 0, -near]));
    const blocked = h.add(entity("BLOCKED", [0, 0, -near - 0.01]));
    const edge = h.add(entity("RANGE_EDGE", [160, 0, 0]));
    const outside = h.add(entity("OUTSIDE", [160.01, 0, 0]));
    h.interest.pass(0);
    expect(new Set(client.enters.map(entry => entry.entity.id))).toEqual(new Set([inner.id, edge.id]));
    expect(client.entities.has(blocked.id)).toBe(false);
    expect(client.entities.has(outside.id)).toBe(false);
    client.clear();
    move(blocked, 100, { position: [0, 0, -near] });
    move(outside, 100, { position: [160, 0, 0] });
    move(inner, 100, { position: [0, 0, -near - 1] });
    move(edge, 100, { position: [1000, 0, 0] }); // Beyond the grid: the held-entity linger path must still run.
    h.interest.pass(100);
    expect(new Set(client.enters.map(entry => entry.entity.id))).toEqual(new Set([blocked.id, outside.id]));
    expect(client.leaves).toHaveLength(0);
    for (let at = 200; at <= 1000; at += 100) h.interest.pass(at);
    expect(client.leaves).toHaveLength(0); // Last relevant at zero; exactly 1000 ms still lingers.
    expect(client.entities.has(inner.id)).toBe(true);
    expect(client.entities.has(edge.id)).toBe(true);
    h.interest.pass(1100);
    expect(new Set(client.leaves.map(leave => leave.id))).toEqual(new Set([inner.id, edge.id]));
    expect(client.leaves.every(leave => leave.reason === "OUT_OF_RANGE")).toBe(true);
    client.clear();
    move(inner, 1200, { position: [0, 0, -near] });
    move(edge, 1200, { position: [160, 0, 0] });
    h.interest.pass(1200);
    expect(new Set(client.enters.map(entry => entry.entity.id))).toEqual(new Set([inner.id, edge.id]));
  });

  test("frame transfers and loss of private visibility leave immediately, without a cadence or linger delay", () => {
    const h = harness(128);
    const client = h.watch();
    const transferred = h.add(entity("TRANSFERRED", [100, 0, 0]));
    const hidden = h.add(entity("HIDDEN", [110, 0, 0]));
    const other = frame({ id: "OTHER" });
    const foreign = entity("FOREIGN", [0, 0, 0]);
    other.entities.set(foreign.id, foreign);
    h.interest.pass(0);
    expect(client.entities.has(foreign.id)).toBe(false);
    client.clear();
    h.main.entities.delete(transferred.id);
    other.entities.set(transferred.id, transferred);
    h.visibility.set(hidden.id, new Set([h.viewers[0]!.entity.id]));
    h.interest.pass(100);
    expect(new Set(client.leaves.map(leave => leave.id))).toEqual(new Set([transferred.id, hidden.id]));
    expect(client.entities.has(transferred.id)).toBe(false);
    expect(client.entities.has(hidden.id)).toBe(false);
    expect(client.batches).toHaveLength(0);
    client.clear();
    h.visibility.clear();
    h.interest.pass(200);
    expect(client.enters.map(entry => entry.entity.id)).toEqual([hidden.id]);
    expect(client.entities.has(transferred.id)).toBe(false);
  });
});

describe("a crowded frame's viewers take turns to look", () => {
  test("a pass looks at no more pairs than its budget, every mover still reaches every viewer each pass, and what comes into range is found within a turn", () => {
    // Under the crowd cadence's own threshold, so every motion goes out each pass, among a thousand pieces at rest.
    const count = 120, h = harness(count, { colocated: true, frame: frame({ scene: "HELM", range: 10_000 }) });
    const first = h.watch(), last = h.watch(count - 1);
    const pieces = Array.from({ length: 1000 }, (_, i) => h.add(entity(`PIECE_${i}`, [10 + i, 0, 0], "SALVAGE")));
    const far = h.add(entity("FAR", [20_000, 0, 0], "SHIP"));
    expect(count * h.main.entities.size).toBeGreaterThan(SCAN.pairs);
    h.interest.pass(0);
    // New to the frame, every viewer looks at once.
    for (const viewer of h.viewers) expect(viewer.view.known.size).toBe(count + pieces.length);
    for (let at = 100; at <= 400; at += 100) {
      const before = h.asked(), piece = pieces[at / 100]!;
      move(piece, at, { position: [5, at, 0] });
      if (at === 100) move(far, at, { position: [50, 0, 0] });
      h.interest.pass(at);
      expect(h.asked() - before).toBeLessThanOrEqual(SCAN.pairs);
      for (const client of [first, last]) expect(client.samples.filter(sample => sample.asOf === at).map(sample => sample.id)).toContain(piece.id);
    }
    // It came into range three passes ago, and a turn here comes every other pass.
    for (const viewer of h.viewers) expect(viewer.view.known.has(far.id), viewer.entity.id).toBe(true);
  });
});
