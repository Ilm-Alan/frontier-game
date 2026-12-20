// The chat's emote commands (/wave, /dance, /sit, /cheer, /bow, /point, /salute, /laugh): each asks the server to play
// that emote on the captain, aimed at whoever is selected. The press is judged here by the rules the server uses
// (shared/emote-rules.ts) and shows its pose at once; it ends at the command's result, when the server's published emote
// has already taken over (or, refused, the refusal is said). The server still decides and posts the third-person line;
// only the helm, where there is no body to move, is turned away here. Sitting on a cabin's placed seat (the interact
// key or a click on it, shared/seating.ts) is the same sit, asked with its cushion.
import { EMOTES, isEmoteKind, type Emote, type EmoteKind } from "../../shared/emotes";
import { EMOTE_COOLDOWN_MS, cabinEmoteRefusal, emoteMotionRefusal } from "../../shared/emote-rules";
import type { Motion } from "../../shared/protocol";
import { seatedEmote, type SeatSpot } from "../../shared/seating";

/** How the captain stands as an emote is asked of them. */
interface EmoteStand {
  /** The scene's own refusal of an emote (not in a fight, not busy or held), or null. */
  refusal: string | null;
  motion: Pick<Motion, "locomotion" | "velocity">;
  /** The emote the server has running on them, if any. */
  emote: Emote | null;
}

interface EmotesHost {
  /** Asks the server to start `kind`, at the selected `targetId` or none, a sit on cushion `seat`; the command's sequence number, 0 when not sent. */
  send(kind: EmoteKind, targetId: string | null, seat?: string): number;
  /** The selected target, or null. */
  target(): string | null;
  /** At the helm: a ship, not a captain, is on screen. */
  helm(): boolean;
  /** How the captain stands now, or null with no body to judge. */
  stand(): EmoteStand | null;
  /** The server's clock, ms. */
  now(): number;
  /** Shows `emote` on the captain until it is replaced; null ends it. */
  show(emote: Emote | null): void;
  /** A refusal, said in the shared refusal words. */
  refuse(reason: string): void;
}

export function createEmotes(host: EmotesHost) {
  /** The earliest the next emote may start, as the server counts it from the last one it accepted. */
  let readyAt = -Infinity;
  /** Each emote asked and not yet answered, with the cooldown it replaced. */
  const pending = new Map<number, number>();
  let shown: Emote | null = null;
  function clear() {
    pending.clear();
    if (shown) host.show(null);
    shown = null;
  }
  /** Why the captain may not start an emote now, by the rules the server uses, or null. */
  function refusal(): string | null {
    const stand = host.stand();
    return stand && (stand.refusal ?? emoteMotionRefusal(stand.motion, host.now(), readyAt));
  }
  /** Asks the server for `emote` and shows it at once, its cooldown spent. */
  function ask(emote: Emote) {
    const seq = host.send(emote.kind, emote.targetId ?? null, emote.seat);
    if (!seq) return;
    pending.set(seq, readyAt);
    readyAt = emote.startAt + EMOTE_COOLDOWN_MS;
    shown = emote;
    host.show(shown);
  }
  return {
    /** A chat slash command: true when it is an emote's. */
    command(verb: string): boolean {
      const kind = verb.toLowerCase();
      if (!isEmoteKind(kind)) return false;
      // Only a cabin has a body to move: at the helm the cabin rule's own refusal is said.
      const refused = host.helm() ? cabinEmoteRefusal(false, false)! : refusal();
      if (refused) {
        host.refuse(refused);
        return true;
      }
      const targetId = host.target();
      // A loop or a held pose already under way is not started again, nor does it spend the cooldown: a sit on the deck
      // is, from a seat.
      const running = shown ?? host.stand()?.emote;
      if (EMOTES[kind].mode !== "once" && running?.kind === kind && !running.seat) host.send(kind, targetId);
      else ask({ kind, startAt: host.now(), ...(targetId ? { targetId } : {}) });
      return true;
    },
    /** Sits the captain on a cabin seat's cushion, drawn there at once. */
    sit(spot: SeatSpot): void {
      const refused = refusal();
      if (refused) host.refuse(refused);
      else ask(seatedEmote(spot, host.now()));
    },
    /** A command's result: the pose ends with the last answer, and a refused emote hands back its cooldown. */
    result(ack: number, refused: boolean): void {
      const before = pending.get(ack);
      if (before === undefined) return;
      pending.delete(ack);
      if (refused && !pending.size) readyAt = before;
      if (!pending.size) clear();
    },
    /** The session or shard changed, or the link dropped: nothing asked is answered. */
    reset(): void {
      clear();
      readyAt = -Infinity;
    },
  };
}
