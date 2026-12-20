import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { encodePayload } from "../../shared/protocol/envelope";
import { shardKey } from "../../shared/protocol/entities";
import type { PersistenceFence, PersistenceReplica } from "../persistence/types";
import type { DevOpInfo, FromShard, ShardAddress, ToShard } from "./api";
import { ShardChannel, SHARD_CHANNEL_MAX_FRAME_BYTES, SHARD_CHANNEL_MAX_PENDING_BYTES } from "./channel";
import { SHARD_CLOCK_SAMPLES, type ClockReply, type ClockRequest } from "./clock";
import type { ShardHost } from "./host";

export interface ChildConfig {
  address: ShardAddress;
  modulePath: string;
  persistencePath: string;
  dev: boolean;
  socketPath: string;
}

type Receiver = (host: ShardHost, messages: FromShard[]) => void;
type ShardInput = ToShard | PersistenceFence | ClockReply;
type ShardOutput = FromShard | PersistenceFence | ClockRequest;

/** One authority process, reached through an unbuffered, framed Unix stream rather than Bun IPC. */
export class ProcessHost implements ShardHost {
  readonly key: string;
  readonly ready: Promise<DevOpInfo[]>;
  private readonly child: Bun.Subprocess<"ignore", "inherit", "inherit">;
  private readonly listener: Bun.UnixSocketListener<unknown>;
  private readonly directory: string;
  private channel: ShardChannel<ShardOutput, ShardInput> | undefined;
  private stopped: (() => void) | null = null;
  private exiting = false;
  private running = false;
  private failed = false;
  private readonly fail: (error: unknown) => void;
  private readonly gatewayStore: PersistenceReplica;
  private readonly stopTimeoutMs: number;
  private sentRevision = 0;
  private startupTimer: Timer | undefined;
  private controls: Promise<void> = Promise.resolve();
  private deferredControls = 0;
  private deferredCommandBytes = 0;

  constructor(readonly address: ShardAddress, config: Omit<ChildConfig, "address" | "socketPath">, private readonly receive: Receiver,
    onExit: (host: ProcessHost, code: number | null) => void,
    options: { gatewayStore: PersistenceReplica; now(): number; startupTimeoutMs?: number; stopTimeoutMs?: number }) {
    this.key = shardKey(address);
    const ready = Promise.withResolvers<DevOpInfo[]>();
    this.ready = ready.promise;
    this.gatewayStore = options.gatewayStore;
    this.stopTimeoutMs = options.stopTimeoutMs ?? 5000;
    let clockSamples = 0;
    this.fail = error => {
      if (this.failed) return;
      this.failed = true;
      this.running = false;
      clearTimeout(this.startupTimer);
      ready.reject(error);
      if (!this.exiting) console.error(`${this.key} transport:`, error);
      this.channel?.close();
      this.child.kill("SIGKILL");
    };
    const deliver = (messages: FromShard[]) => {
      if (this.failed) return;
      for (const message of messages) {
        if (message.t === "ready") {
          if (clockSamples !== SHARD_CLOCK_SAMPLES) throw new Error(`Shard ${this.key} ready before clock synchronization`);
          clearTimeout(this.startupTimer);
          this.running = true;
          ready.resolve(message.devOps);
        } else if (message.t === "stopped") this.stopped?.();
      }
      receive(this, messages);
    };
    const forward = (messages: ShardOutput[], start = 0): void | Promise<void> => {
      if (this.failed) return;
      for (let index = start; index < messages.length; index++) {
        const message = messages[index]!;
        if (message.t === "clock_request") {
          if (this.running || clockSamples >= SHARD_CLOCK_SAMPLES || !Number.isFinite(message.sentAt))
            throw new Error(`Shard ${this.key} sent an unexpected clock request`);
          if (index > start) deliver(messages.slice(start, index) as FromShard[]);
          const gatewayNow = options.now();
          clockSamples++;
          return this.channel!.send([{ t: "clock_reply", sentAt: message.sentAt, gatewayNow }])
            .then(() => forward(messages, index + 1));
        }
        if (message.t !== "fence") continue;
        if (index > start) deliver(messages.slice(start, index) as FromShard[]);
        start = index + 1;
        if (this.gatewayStore.revision < message.revision) {
          return this.gatewayStore.waitFor(message.revision).then(() => forward(messages, index + 1));
        }
      }
      if (start < messages.length) deliver(start ? messages.slice(start) as FromShard[] : messages as FromShard[]);
    };
    // Darwin limits Unix paths to 104 bytes; its per-user temporary directory can already exceed that.
    // mkdtemp creates a private 0700 directory, so no other user can connect to the authority stream.
    this.directory = mkdtempSync("/tmp/frontier-shard-");
    const socketPath = join(this.directory, "stream");
    this.listener = Bun.listen<unknown>({
      unix: socketPath,
      socket: {
        open: socket => {
          if (this.channel || this.exiting) { socket.terminate(); return; }
          this.channel = new ShardChannel<ShardOutput, ShardInput>(socket, forward, this.fail);
          this.listener.stop(false);
        },
        data: (_socket, data) => this.channel?.accept(data),
        drain: () => this.channel?.drain(),
        close: () => this.channel?.disconnect(),
        end: () => this.channel?.disconnect(),
        error: () => this.channel?.disconnect(),
      },
    });
    this.startupTimer = setTimeout(() => {
      this.fail(new Error(`Shard ${this.key} startup timed out`));
    }, options.startupTimeoutMs ?? 10_000);
    const childConfig: ChildConfig = { address, ...config, socketPath };
    try {
      this.child = Bun.spawn({
        cmd: [process.execPath, new URL("./child.ts", import.meta.url).pathname, JSON.stringify(childConfig)],
        stdio: ["ignore", "inherit", "inherit"],
        onExit: (_process, code) => {
          clearTimeout(this.startupTimer);
          this.running = false;
          this.failed = true;
          ready.reject(new Error(`Shard ${this.key} exited before ready (code ${code ?? "unknown"})`));
          this.channel?.close();
          this.listener.stop(true);
          rmSync(this.directory, { recursive: true, force: true });
          this.stopped?.();
          if (!this.exiting) {
            // A dead child's accepted publications can still be queued at the owner. Fallback and
            // replacement authority must not read or assign its characters before that prefix lands.
            void this.gatewayStore.revokeAuthority(this.key).then(() => {
              if (!this.exiting) onExit(this, code);
            }).catch(error => {
              // Owner loss leaves the mirror stale: remain unavailable rather than taking over.
              console.error(`${this.key} persistence fence:`, error);
            });
          }
        },
      });
    } catch (error) {
      clearTimeout(this.startupTimer);
      this.listener.stop(true);
      rmSync(this.directory, { recursive: true, force: true });
      throw error;
    }
  }

  post(message: ToShard) {
    const channel = this.channel;
    if (this.exiting || !this.running || !channel || this.child.exitCode !== null || this.child.signalCode !== null) return;
    if (!this.deferredControls && !this.gatewayStore.hasPending) {
      const revision = this.gatewayStore.revision;
      const fenced = revision <= this.sentRevision || channel.trySend({ t: "fence", revision });
      if (fenced) {
        this.sentRevision = revision;
        if (channel.trySend(message)) return;
      }
      if (message.t === "command") { this.rejectCommand(message); return; }
    }
    let bytes = 0;
    if (message.t === "command") {
      // Pending persistence may delay admission, but cannot create an unbounded command backlog.
      // Lifecycle transitions retain their order; excess commands get an explicit busy answer.
      try { bytes = Buffer.byteLength(JSON.stringify(message), "utf8") + 6; }
      catch { this.rejectCommand(message); return; }
      if (bytes > SHARD_CHANNEL_MAX_FRAME_BYTES + 4 || this.deferredCommandBytes + bytes > SHARD_CHANNEL_MAX_PENDING_BYTES) {
        this.rejectCommand(message);
        return;
      }
      this.deferredCommandBytes += bytes;
    }
    this.deferredControls++;
    this.controls = this.controls.then(() => this.send(message)).catch(this.fail).finally(() => {
      this.deferredControls--;
      if (message.t === "command") this.deferredCommandBytes -= bytes;
    });
  }

  private rejectCommand(message: Extract<ToShard, { t: "command" }>) {
    this.receive(this, [{ t: "send", id: message.id, op: "command_result",
      d: encodePayload("command_result", { ack: message.seq, status: "REJECTED", reason: "SERVER_BUSY" }) }]);
  }

  private async send(message: ToShard) {
    if (this.failed || !this.channel) throw new Error(`Shard ${this.key} is unavailable`);
    if (this.gatewayStore.hasPending) await this.gatewayStore.flush();
    if (this.failed) throw new Error(`Shard ${this.key} is unavailable`);
    const revision = this.gatewayStore.revision;
    if (revision > this.sentRevision) {
      await this.channel.send([{ t: "fence", revision }]);
      this.sentRevision = revision;
    }
    await this.channel.send([message]);
  }

  async stop() {
    if (this.exiting) return;
    this.exiting = true;
    clearTimeout(this.startupTimer);
    if (this.child.exitCode === null && this.child.signalCode === null) {
      let stopped = false;
      if (this.running && this.channel) {
        const reply = Promise.withResolvers<void>();
        this.stopped = reply.resolve;
        stopped = await Promise.race([
          this.controls.then(() => this.send({ t: "shutdown" })).then(() => reply.promise).then(() => true),
          Bun.sleep(this.stopTimeoutMs).then(() => false),
        ]).catch(error => {
          if (this.child.exitCode === null && this.child.signalCode === null) console.error(`${this.key} shutdown transport:`, error);
          this.fail(error);
          return false;
        });
      }
      this.channel?.close();
      if (!stopped) this.child.kill("SIGKILL");
      else {
        const kill = setTimeout(() => this.child.kill("SIGKILL"), 1000);
        try { await this.child.exited; } finally { clearTimeout(kill); }
      }
    }
    await this.child.exited;
  }
}
