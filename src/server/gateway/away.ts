// Away from the keyboard, per character in the world. Going away is the captain's word (`afk`) or five quiet minutes;
// any movement or action ends it, as does `present`, the client's word that the captain is working its UI. Quiet means
// no command beyond the connection's own upkeep: a client's idle heartbeats (a motion sample that repeats the last pose,
// a flight sample with every control released) and the HUD's own repeated asks are not activity. A captain away for
// half an hour is logged out through the normal path (`io.idleLogout`), which a fight refuses.
import { isRecord } from "../../shared/protocol/envelope";
import { AWAY_AFTER_MS, IDLE_LOGOUT_AFTER_MS } from "../../shared/protocol/entities";

/** How often a refused or unfinished idle logout is asked for again. */
export const IDLE_LOGOUT_RETRY_MS = 5000;
/** What a whisper to an away captain is answered with when they gave no message. */
export const DEFAULT_AWAY_REPLY = "I am away from the keyboard.";

/**
 * Ops a connection sends on its own, which say nothing of the captain at the keyboard. `navigation` is the HUD asking
 * every second for a pad's destinations while the captain stands on it; the pad key and picking a destination are
 * commands of their own.
 */
const ROUTINE: Record<string, true> = { ping: true, clock_ack: true, state_request: true, music_heard: true, afk: true, navigation: true };

interface Away {
  since: number;
  message: string;
  /** Who has been answered this time away. */
  replied: Set<string>;
  /** When an idle logout may next be asked for. */
  logoutAt: number;
}
interface Presence {
  activeAt: number;
  away: Away | null;
  /** The movement context and pose of the last motion sample: a repeat of it is a heartbeat. */
  context: string;
  pose: string;
}
export interface AwayIO {
  /** The character's away state changed: `away` is the new one, null once it ended (`quietMs`: idle already when it began). */
  changed(id: string, away: { message: string; quietMs: number } | null): void;
  /** Asks for the character's logout; the shard refuses in combat. */
  idleLogout(id: string): void;
  /** The character is back while an idle logout may be counting down: it stops. */
  cancelLogout(id: string): void;
}

export class AwayTracker {
  private readonly people = new Map<string, Presence>();
  constructor(private readonly io: AwayIO) {}

  /** The character came into the world: active now. */
  join(id: string, now: number) {
    this.people.set(id, { activeAt: now, away: null, context: "", pose: "" });
  }
  leave(id: string) {
    this.people.delete(id);
  }
  isAway(id: string): boolean {
    return !!this.people.get(id)?.away;
  }
  /** The captain is at the keyboard again for certain (a new connection took the character over). */
  wake(id: string, now: number) {
    const person = this.people.get(id);
    if (!person) return;
    person.activeAt = now;
    if (person.away) this.end(id, person);
  }
  /** A command from the captain: movement or action ends being away; upkeep and idle samples do not. */
  activity(id: string, op: string, d: Record<string, unknown>, now: number) {
    const person = this.people.get(id);
    if (!person || !this.acts(person, op, d)) return;
    person.activeAt = now;
    if (person.away) this.end(id, person);
  }
  /** `afk`: away with `message` when present, back when away already. */
  toggle(id: string, message: string, now: number) {
    const person = this.people.get(id);
    if (!person) return;
    if (person.away) {
      person.activeAt = now;
      this.end(id, person);
    } else this.begin(id, person, now, message);
  }
  /**
   * `fromId` whispered `id`: what to answer with, once per sender per time away, or null (not away, or answered already).
   */
  whispered(id: string, fromId: string): string | null {
    const away = this.people.get(id)?.away;
    if (!away || away.replied.has(fromId)) return null;
    away.replied.add(fromId);
    return away.message || DEFAULT_AWAY_REPLY;
  }
  tick(now: number) {
    for (const [id, person] of this.people) {
      const away = person.away;
      if (!away) {
        if (now - person.activeAt >= AWAY_AFTER_MS) this.begin(id, person, now, "");
      } else if (now - away.since >= IDLE_LOGOUT_AFTER_MS && now >= away.logoutAt) {
        away.logoutAt = now + IDLE_LOGOUT_RETRY_MS;
        this.io.idleLogout(id);
      }
    }
  }

  private begin(id: string, person: Presence, now: number, message: string) {
    person.away = { since: now, message, replied: new Set(), logoutAt: 0 };
    this.io.changed(id, { message, quietMs: now - person.activeAt });
  }
  private end(id: string, person: Presence) {
    const asked = person.away!.logoutAt > 0;
    person.away = null;
    this.io.changed(id, null);
    if (asked) this.io.cancelLogout(id);
  }
  private acts(person: Presence, op: string, d: Record<string, unknown>): boolean {
    if (Object.hasOwn(ROUTINE, op)) return false;
    if (op === "flight_update") {
      const input = isRecord(d.input) ? d.input : null;
      return !input || !!input.pitch || !!input.yaw || !!input.roll || !!input.throttleUp || !!input.throttleDown;
    }
    if (op !== "motion_update") return true;
    const motion = isRecord(d.motion) ? d.motion : null;
    if (!motion || typeof d.contextId !== "string") return true;
    const pose = `${Array.isArray(motion.position) ? motion.position.join() : ""}|${typeof motion.yaw === "number" ? motion.yaw : ""}`;
    const first = d.contextId !== person.context;
    const moved = !first && pose !== person.pose;
    // The first sample of a context follows a placement the server made (arrival, respawn): the captain did nothing.
    person.context = d.contextId;
    person.pose = pose;
    const velocity = Array.isArray(motion.velocity) ? motion.velocity : [];
    return moved || velocity.some((v) => v !== 0) || motion.locomotion !== "GROUNDED";
  }
}
