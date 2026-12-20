// Floating combat text: outlined numbers rise about 40 px over 900 ms from just above whoever took them's nameplate
// (over their head when they wear none); crits read larger. Server events start them, a shot's number once its
// projectile lands (src/client/shots.ts); the host places them on the plate each frame as the camera moves. Only what
// can strike one target again within `MERGE_MS` stacks (`stackKey`, `GUNS_STACK`): its numbers add into a single
// running float, which holds still on the plate while its run can still grow and rises once it has ended. Every other
// number rises at once.
// A ground hit lands whole on the shard, so its number is what the target's frame lost; a ship's is rounded here. No
// number reads under 1: whatever landed shows as something.
import { hitNumber, xpFloat } from "../../shared/format";
import { CONTENT, SHIP_STOCK } from "../../shared/content";
import { cssZoom, h } from "./dom";
import { PICKUP_XP_GAP_MS, PickupXpBurst } from "./xp-burst";

type FloatKind = "dealt" | "crit" | "taken" | "heal" | "xp" | "interrupt" | "evade" | "miss" | "absorb";
type NumberKind = "dealt" | "crit" | "taken" | "heal";
interface Float {
  node: HTMLElement;
  entityId: string;
  started: number;
  /** When its rise begins: at once, or for a number that can still grow, once its run has ended. */
  rises: number;
  /** How long its rise takes: its kind's own duration. */
  duration: number;
  /** Expiry time; -Infinity means the pooled float is inactive. */
  ends: number;
  lane: number;
  /** What later numbers must match to add into it (kind and source); empty never merges. */
  key: string;
  kind: NumberKind | null;
  total: number;
  crit: boolean;
  /** When the latest number added to it lands. */
  lastAt: number;
  /** Running totals still waiting for their hit to land, in landing order. */
  pending: { at: number; total: number; crit: boolean }[];
}

const POOL = 24, RISE = 40, MERGE_MS = 500;

/** The abilities that strike again within `MERGE_MS`: autos pulsing faster than that, unhasted. Read once from content. */
const STACKING = new Set(Object.values(CONTENT.abilities)
  .filter(ability => ability.kind === "AUTO" && ability.interval !== undefined && ability.interval * 1000 < MERGE_MS)
  .map(ability => ability.id));
/** Whether a ship's guns hit again within `MERGE_MS` (every hull fires the stock guns). */
export const GUNS_STACK = SHIP_STOCK.guns.interval * 1000 < MERGE_MS;
/** The source `number` stacks a hit by: its caster's `abilityId`, or null for one that can't repeat in time. */
export const stackKey = (sourceId: string, abilityId: string): string | null =>
  STACKING.has(abilityId) ? `${sourceId}:${abilityId}` : null;

/**
 * Its baseline's gap above the plate's box, CSS px. With the empty line space above the name's capitals (about 6 px),
 * it puts the digits as far over the name as the name stands over its bar (9–9.5 px on a target's plate, ground and helm).
 */
const GAP = 3.5;
/**
 * Floats on one target at once take lanes, all on the same base: the first centred on the plate, the next to either
 * side, far enough out that two three-digit crits (tabular digits 0.63 em at 28 px, about 53 px wide) don't touch. A
 * lane frees once its float has begun rising and is clear of the plate (`LANE_HOLD_MS` into its rise); a held total
 * keeps its lane. Tried: stepping the side lanes 12 px higher to part them; a side number then sat visibly farther
 * over the name than a centred one.
 */
const LANES = [0, -60, 60] as const;
const LANE_HOLD_MS = 300;

const numberText = (kind: NumberKind, total: number) =>
  `${kind === "taken" ? "−" : kind === "heal" ? "+" : ""}${hitNumber(Math.max(1, total))}`;

export interface Projector {
  /**
   * Where floats over the entity stand this frame, viewport CSS px: the top centre of its nameplate as drawn, or over it
   * when it wears none; false when it is off screen or gone.
   */
  anchor(entityId: string, out: { x: number; y: number }): boolean;
}

export class CombatText {
  readonly root = h("div.combat-text");
  private readonly floats: Float[];
  private next = 0;
  private readonly screen = { x: 0, y: 0 };
  private readonly burst = new PickupXpBurst();
  private pickup: Float | null = null;
  private pickupUntil = -Infinity;

  constructor(private readonly projector: Projector) {
    this.floats = Array.from({ length: POOL }, () => {
      const node = h("span.float", { hidden: true });
      this.root.append(node);
      return { node, entityId: "", started: -Infinity, rises: -Infinity, duration: 900, ends: -Infinity, lane: 0, key: "", kind: null, total: 0, crit: false, lastAt: -Infinity, pending: [] };
    });
  }

  /** Starts a float at `now` (ms, performance.now); a future time holds it unseen until impact. */
  show(entityId: string, text: string, kind: FloatKind, now: number): void {
    this.start(entityId, text, kind, now);
  }

  /**
   * A damage or heal number landing at `now`. With a `source` (`stackKey`), it adds into that source's float on the same
   * target when the previous number landed under `MERGE_MS` before; a crit in the run makes the total read as one.
   */
  number(entityId: string, amount: number, kind: NumberKind, source: string | null, now: number): void {
    const key = source ? `${kind === "crit" ? "dealt" : kind}:${source}` : "";
    const crit = kind === "crit";
    if (key) {
      for (const float of this.floats) {
        if (float.ends === -Infinity || float.key !== key || float.entityId !== entityId) continue;
        if (now < float.lastAt || now - float.lastAt >= MERGE_MS) continue;
        float.total += amount;
        float.crit ||= crit;
        float.lastAt = now;
        float.rises = now + MERGE_MS;
        float.ends = float.rises + float.duration;
        float.pending.push({ at: now, total: float.total, crit: float.crit });
        return;
      }
    }
    const float = this.start(entityId, numberText(kind, amount), kind, now);
    float.key = key;
    float.kind = kind;
    float.total = amount;
    float.crit = crit;
    float.lastAt = now;
    if (key) {
      float.rises = now + MERGE_MS;
      float.ends = float.rises + float.duration;
    }
  }

  /** One moving world float per scooping pass; award and presentation clocks expire it independently. */
  pickupXp(entityId: string, amount: number, at: number, now: number): void {
    this.expirePickup(now);
    const { total, started } = this.burst.add(amount, at);
    if (started) this.pickup = null;
    this.pickup ??= this.start(entityId, xpFloat(total), "xp", now);
    this.pickup.node.textContent = xpFloat(total);
    this.pickupUntil = now + PICKUP_XP_GAP_MS;
    this.pickup.ends = this.pickupUntil + 800;
  }

  private expirePickup(now: number) {
    if (this.pickup && (now >= this.pickupUntil || now >= this.pickup.ends)) {
      this.pickup = null;
      this.burst.reset();
    }
  }

  /** The first lane no float on `entityId` still holds at `now`; when all are held, the oldest's turn comes round. */
  private laneFor(entityId: string, now: number): number {
    let held = 0;
    for (const float of this.floats) {
      if (float.ends !== -Infinity && float.entityId === entityId && now < float.rises + LANE_HOLD_MS) held |= 1 << float.lane;
    }
    for (let lane = 0; lane < LANES.length; lane++) if (!(held & 1 << lane)) return lane;
    return this.next % LANES.length;
  }

  private start(entityId: string, text: string, kind: FloatKind, now: number): Float {
    const float = this.floats[this.next % POOL]!;
    if (float === this.pickup) {
      this.pickup = null;
      this.burst.reset();
    }
    float.ends = -Infinity;
    float.lane = this.laneFor(entityId, now);
    this.next++;
    float.entityId = entityId;
    float.started = float.rises = now;
    float.duration = kind === "xp" ? 1300 : 900;
    float.ends = now + float.duration;
    float.node.textContent = text;
    float.node.className = `float float-${kind}`;
    float.key = "";
    float.kind = null;
    float.pending.length = 0;
    float.node.style.opacity = "0";
    float.node.hidden = true;
    return float;
  }

  clear() {
    this.pickup = null;
    this.pickupUntil = -Infinity;
    this.burst.reset();
    for (const float of this.floats) {
      float.ends = -Infinity;
      float.node.hidden = true;
    }
  }

  update(now: number) {
    this.expirePickup(now);
    const zoom = cssZoom(this.root);
    for (const float of this.floats) {
      if (float.ends === -Infinity) continue;
      const elapsed = now - float.started;
      if (now >= float.ends) {
        float.ends = -Infinity;
        float.node.hidden = true;
        continue;
      }
      if (elapsed < 0) continue;
      this.applyPending(float, now);
      if (!this.projector.anchor(float.entityId, this.screen)) {
        float.node.hidden = true;
        continue;
      }
      float.node.hidden = false;
      const phase = Math.max(0, Math.min(1, (now - float.rises) / float.duration));
      const rise = RISE * (1 - (1 - phase) * (1 - phase));
      float.node.style.transform = `translate(${(this.screen.x / zoom + LANES[float.lane]!).toFixed(1)}px, ${(this.screen.y / zoom - GAP - rise).toFixed(1)}px) translate(-50%, -100%)`;
      // Fade over the last third of the rise.
      float.node.style.opacity = String(Math.min(1, ((float.ends - now) * 3) / float.duration));
    }
  }

  /** Shows the running totals whose hits have landed. */
  private applyPending(float: Float, now: number) {
    while (float.pending.length && float.pending[0]!.at <= now) {
      const next = float.pending.shift()!;
      float.node.textContent = numberText(float.kind!, next.total);
      if (next.crit) float.node.className = "float float-crit";
    }
  }
}
