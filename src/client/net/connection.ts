// The one WebSocket to the gateway: the envelope's sequence numbers and epoch, the clock sync
// over ping/pong, and reconnection with backoff while a session should be up. Each socket message is a frame of ops;
// every op reaches `onMessage` in order, at most once; the gateway relays shard traffic over this same socket, so a
// transfer never reconnects.
import { decodeServerFrame, encodeMessage, mergeShipState, Rows, type ServerFrame, type ShipStateEvent, type ServerEvents } from "../../shared/protocol";
import { ServerClock } from "./clock";
import { cpuTimer } from "../cpu-timing";
import { copyTable, say, template } from "../../shared/copy";
import { REFUSALS } from "../../shared/refusals";
import { localLink } from "./local";

/** One server message, typed by its op. */
export type ServerEvent = { [K in keyof ServerEvents]: { op: K; d: ServerEvents[K]; t: number } }[keyof ServerEvents];

export type ConnectionStatus = "CONNECTING" | "CONNECTED" | "DISCONNECTED";

interface ConnectionHandlers {
  /** Every server message, after the envelope's checks. */
  message(event: ServerEvent): void;
  /** The socket's state changed; CONNECTED comes with the round trip, reported once a pong after the snapshot measures it. */
  status(status: ConnectionStatus, rttMs: number | null): void;
  /** The socket closed while a session was meant to be up; `retrying` is false when the session itself is gone. */
  lost(retrying: boolean): void;
  /** A terminal disconnect; incompatible builds require reloading rather than signing in again. */
  ended(message: string, reloadRequired: boolean): void;
}

/** How often the client pings: each pong is a clock sample, a round trip for the menu title bar, and word that the socket lives. */
const PING_MS = 2000;

const SILENT_SOCKET = { ms: 4000, checkMs: 500, stallMs: 1500 } as const;
/**
 * A four-message burst plus forty per second stays under the sixty per second the gateway allows, so sends that arrive
 * as they left never run down its banked allowance: that is for a stalled link's backlog arriving at once.
 */
const SEND_RATE = 40;
const SEND_BURST = 4;
interface QueuedMessage { op: string; seq: number; t: number; encoded: string; probeId?: string }
// A current, matched probe bounds asymmetry to 125 ms. Only an error beyond two seconds plus that
// uncertainty warrants discarding prediction; delayed/unmatched pongs cannot establish a discontinuity.
const REBASE_RTT_MS = 250;
const REBASE_ERROR_MS = 2000;
/** Reconnection backoff: 0.5 s doubling to 10 s. */
const BACKOFF = { firstMs: 500, maxMs: 10_000 } as const;
/** What the front door says when the session ends. */
const SESSION_ENDED = copyTable("session ended", "chat", {
  REPLACED: "Your account is active in another window.",
  SESSION_EXPIRED: "Your session has expired.",
  SHARD_UNAVAILABLE: template(() => `${REFUSALS.SHARD_UNAVAILABLE}.`, []),
  PROTOCOL_ERROR: "The server closed the connection because of a protocol error.",
  RATE_LIMIT: "The client sent messages too fast. Please reconnect.",
  LOST: "Connection lost.",
});
const DISCONNECT_TEXT: Record<Exclude<ServerEvents["disconnect"]["reason"], "SHUTDOWN">, string> = {
  REPLACED: SESSION_ENDED.REPLACED,
  SESSION_EXPIRED: SESSION_ENDED.SESSION_EXPIRED,
  SHARD_UNAVAILABLE: say(SESSION_ENDED, "SHARD_UNAVAILABLE"),
  PROTOCOL_ERROR: SESSION_ENDED.PROTOCOL_ERROR,
};

/**
 * Runs one piece of the server's news through the client. The shard sends each change once and then diffs against it,
 * so news the client drops leaves it behind the server until the next snapshot (a machine killed standing on alive). A
 * handler that throws is reported as uncaught (the console, a report's log), and what came with it still applies.
 */
export function reported(run: () => void): void {
  try {
    run();
  } catch (error) {
    reportError(error);
  }
}

export class Connection {
  readonly clock = new ServerClock();
  private socket: WebSocket | typeof localLink = null;
  private seq = 0;
  private lastSseq = 0;
  private epoch = "";
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pinger: ReturnType<typeof setInterval> | undefined;
  private outgoing: QueuedMessage[] = [];
  private outgoingHead = 0;
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  private tokens = SEND_BURST;
  private tokenAt = performance.now();
  /** Closed on purpose (logout, a replaced session): no reconnection. */
  private closing = true;
  /** Invalidates an in-flight session probe when a connection is closed or a new login starts. */
  private generation = 0;
  private pendingPing: number | null = null;
  /** When the socket began waiting for any word from the server (performance.now ms), or null while it has had one since. */
  private awaiting: number | null = null;
  private watchdog: ReturnType<typeof setInterval> | undefined;
  /** Kept through failed reconnects; consumed only by a fresh authoritative snapshot. */
  private rebaseOnReady = false;

  constructor(private readonly handlers: ConnectionHandlers, private readonly build: string) {}

  /** Open (or re-open) the socket; reconnects on loss until `close`. */
  open() {
    this.generation++;
    this.closing = false;
    this.attempt = 0;
    this.connect();
  }

  /** Close for good: logout, or the session ended elsewhere. */
  close() {
    this.generation++;
    this.closing = true;
    clearTimeout(this.timer);
    clearInterval(this.pinger);
    clearInterval(this.watchdog);
    this.clearOutgoing();
    this.pendingPing = null;
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
      this.socket = null;
    }
    this.handlers.status("DISCONNECTED", null);
  }

  /** Sends a command; its sequence number (a `command_result.ack`), or 0 when the socket is not open. */
  send(op: string, d: unknown): number {
    if (this.socket?.readyState !== WebSocket.OPEN) return 0;
    // Visibility return already requests fresh state. Probe immediately as well, without a second wake contract.
    if (op === "state_request") this.ping();
    const seq = ++this.seq;
    const t = performance.now();
    this.outgoing.push({ op, seq, t, encoded: encodeMessage({ op, seq, t, d }),
      ...(op === "clock_ack" && d && typeof d === "object" && "probeId" in d && typeof d.probeId === "string"
        ? { probeId: d.probeId } : {}) });
    this.flushOutgoing();
    return seq;
  }

  private clearOutgoing() {
    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    // A new socket has a new sequence/context: never replay commands from a lost session.
    this.outgoing = [];
    this.outgoingHead = 0;
    this.tokens = SEND_BURST;
    this.tokenAt = performance.now();
  }

  private flushOutgoing() {
    clearTimeout(this.sendTimer);
    this.sendTimer = undefined;
    const socket = this.socket;
    if (socket?.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    this.tokens = Math.min(SEND_BURST, this.tokens + Math.max(0, now - this.tokenAt) * SEND_RATE / 1000);
    this.tokenAt = now;
    while (this.outgoingHead < this.outgoing.length && this.tokens >= 1) {
      const message = this.outgoing[this.outgoingHead++]!;
      this.tokens--;
      if (message.op === "ping") {
        // Probe RTT starts at delivery, unlike the action timestamp in the envelope.
        const clientTime = Math.floor(now * 100) / 100;
        this.pendingPing = clientTime;
        this.awaiting ??= now;
        socket.send(encodeMessage({ op: message.op, seq: message.seq, t: message.t, d: { clientTime } }));
      } else if (message.op === "clock_ack") {
        socket.send(encodeMessage({ op: message.op, seq: message.seq, t: message.t,
          d: { probeId: message.probeId, queuedMs: Math.max(0, now - message.t) } }));
      } else socket.send(message.encoded);
    }
    if (this.outgoingHead < this.outgoing.length) {
      this.sendTimer = setTimeout(() => this.flushOutgoing(), Math.ceil((1 - this.tokens) * 1000 / SEND_RATE));
    } else {
      this.outgoing = [];
      this.outgoingHead = 0;
    }
  }

  private connect() {
    clearTimeout(this.timer);
    clearInterval(this.pinger);
    clearInterval(this.watchdog);
    this.clearOutgoing();
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
    }
    this.handlers.status("CONNECTING", null);
    this.seq = 0;
    this.lastSseq = 0;
    this.clock.reset();
    this.pendingPing = null;
    const ws = localLink ?? new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
    if ("binaryType" in ws) ws.binaryType = "arraybuffer";
    this.socket = ws;
    this.awaiting = performance.now();
    let checkedAt = this.awaiting;
    this.watchdog = setInterval(() => {
      const now = performance.now(), stalled = now - checkedAt > SILENT_SOCKET.stallMs;
      checkedAt = now;
      if (stalled || this.socket !== ws || this.awaiting === null || now - this.awaiting <= SILENT_SOCKET.ms) return;
      ws.close();
      this.disconnected(ws);
    }, SILENT_SOCKET.checkMs);
    /** This socket's epoch: its first frame carries it. */
    let epoch = "";
    /** This socket's names for the shard's refs, and its combat rows read with them. */
    const rows = new Rows();
    let shipState: ShipStateEvent | null = null;
    let arrival: ServerEvent | null = null;
    let ready = false;
    ws.onopen = () => {
      if (this.socket !== ws) return;
      this.attempt = 0;
      this.ping();
      this.pinger = setInterval(() => this.ping(), PING_MS);
    };
    ws.onmessage = (event: MessageEvent) => {
      if (this.socket !== ws) return;
      this.awaiting = null;
      const previousPhase = cpuTimer.set("networkSimulation");
      try {
        let frame: ServerFrame;
        try {
          frame = decodeServerFrame(event.data as string | ArrayBuffer);
        } catch {
          this.close();
          this.handlers.ended(SESSION_ENDED.LOST, false);
          return;
        }
        epoch = frame.epoch ?? epoch;
        for (const [i, [op, d]] of frame.m.entries()) {
          // A handler may have closed the socket (a disconnect, a logout): the rest of the frame is dropped with it.
          if (this.socket !== ws) return;
          const sseq = frame.sseq + i;
          if (sseq <= this.lastSseq) continue;
          this.lastSseq = sseq;
          // Refusals can be the new gateway's very first message. They must not adopt its epoch:
          // a later login still needs the restarted gateway's fresh clock origin.
          if (op === "disconnect") {
            shipState = null;
            const { reason, detail } = d as ServerEvents["disconnect"];
            if (reason !== "SHUTDOWN") {
              this.close();
              this.handlers.ended(reason === "PROTOCOL_ERROR" && detail === "RATE_LIMIT"
                ? SESSION_ENDED.RATE_LIMIT : DISCONNECT_TEXT[reason], false);
            } else this.deliver({ op, d, t: frame.t } as ServerEvent);
            return;
          }
          // A new epoch is a restarted gateway: only a fresh session from it counts.
          const restarted = !!this.epoch && this.epoch !== epoch;
          if (restarted && op !== "session_ready") continue;
          this.epoch = epoch;
          if (op === "pong") {
            const pong = d as ServerEvents["pong"];
            if (pong.probeId) this.send("clock_ack", { probeId: pong.probeId });
            const now = performance.now(), rtt = now - pong.clientTime;
            if (this.pendingPing !== pong.clientTime) continue;
            this.pendingPing = null;
            if (!ready || !Number.isFinite(pong.serverTime) || !Number.isFinite(rtt) || rtt < 0) continue;
            if (rtt <= REBASE_RTT_MS &&
              Math.abs(pong.serverTime + rtt / 2 - this.clock.now(now)) > REBASE_ERROR_MS + rtt / 2) {
              this.rebaseOnReady = true;
              // Lose the old prediction before touching its clock, and discard the rest of this frame.
              ws.close();
              this.disconnected(ws);
              return;
            }
            this.clock.sample(pong.clientTime, pong.serverTime, now);
            this.handlers.status("CONNECTED", this.clock.rtt);
            continue;
          }
          // The gateway can announce a shard before its snapshot; no state is safe until the build matches.
          if (!ready && op !== "session_ready") {
            if (op === "shard_changed") arrival = { op, d, t: frame.t } as ServerEvent;
            continue;
          }
          if (op === "session_ready") {
            if (!this.build || (d as ServerEvents["session_ready"])?.build !== this.build) {
              this.close();
              this.handlers.ended("", true);
              return;
            }
            if (restarted || this.rebaseOnReady) this.clock.reset(true);
            this.rebaseOnReady = false;
            ready = true;
            this.clock.seed(frame.t, performance.now());
            // The opening ping's pong came before the snapshot and was not sampled: measure now rather than show a
            // connection without its round trip until the next scheduled ping. An outstanding ping will measure it.
            if (this.clock.rtt === null && this.pendingPing === null) this.ping();
            shipState = (d as ServerEvents["session_ready"]).space?.state ?? null;
            if (arrival) {
              this.deliver(arrival);
              arrival = null;
              if (this.socket !== ws) return;
            }
          }
          if (op === "shard_changed") shipState = null;
          if (op === "ship_state") shipState = d as ShipStateEvent;
          if (op === "ship_state_delta") {
            if (!shipState) {
              this.close();
              this.handlers.ended(SESSION_ENDED.LOST, false);
              return;
            }
            shipState = mergeShipState(shipState, d as ServerEvents["ship_state_delta"]);
            this.deliver({ op: "ship_state", d: shipState, t: frame.t });
            continue;
          }
          let payload: unknown;
          try {
            payload = rows.read(op, d);
          } catch {
            this.close();
            this.handlers.ended(SESSION_ENDED.LOST, false);
            return;
          }
          if (op !== "entity_ref") this.deliver({ op, d: payload, t: frame.t } as ServerEvent);
        }
      } finally {
        cpuTimer.set(previousPhase);
      }
    };
    ws.onclose = () => this.disconnected(ws);
    if ("connect" in ws) ws.connect();
  }

  /** One message to its handler; one that throws is reported and the frame goes on (`reported`). */
  private deliver(event: ServerEvent) {
    reported(() => this.handlers.message(event));
  }

  private disconnected(ws: WebSocket | NonNullable<typeof localLink>) {
    if (this.socket !== ws) return;
    clearInterval(this.pinger);
    clearInterval(this.watchdog);
    this.clearOutgoing();
    this.pendingPing = null;
    this.socket = null;
    this.handlers.status("DISCONNECTED", null);
    if (this.closing) return;
    if ("connect" in ws) {
      this.handlers.ended("The offline game stopped. Check your browser storage.", false);
      return;
    }
    this.handlers.lost(true);
    if (this.closing) return;
    this.timer = setTimeout(() => void this.retry(), Math.min(BACKOFF.maxMs, BACKOFF.firstMs * 2 ** this.attempt++));
  }

  /** Before reconnecting, asks whether the session survived; a dead one goes back to sign-in instead. */
  private async retry() {
    const generation = this.generation;
    try {
      const response = await fetch("/api/session");
      const body = response.ok || response.status === 503 ? await response.json() : null;
      if (generation !== this.generation || this.closing) return;
      if (response.status === 503 && (body?.error === "FULL" || body?.error === "CLOSED")) {
        this.close();
        this.handlers.ended(body.error === "FULL" ? "Server full" : "Multiplayer has ended.", false);
        return;
      }
      if (response.ok && sessionName(body) === null) {
        this.closing = true;
        this.handlers.lost(false);
        return;
      }
    } catch {
      // The socket attempt below keeps the backoff.
    }
    if (generation === this.generation && !this.closing) this.connect();
  }

  private ping() {
    // Echo matching uses the protocol's two-decimal wire precision, never a rounded future send time.
    const clientTime = Math.floor(performance.now() * 100) / 100;
    this.send("ping", { clientTime });
  }
}

/** The signed-in character's name from `/api/session` (`{ name: string | null }`); null when signed out. */
export function sessionName(body: unknown): string | null {
  return body && typeof body === "object" && "name" in body && typeof body.name === "string" ? body.name : null;
}
