import { availableParallelism } from "node:os";
import type { SessionIdentity } from "../accounts";
import type { Client, Connection } from "../gateway";
import { PublicPortClaim } from "./ownership";
import {
  asError, FANOUT_LIMITS, FanoutChannel, type ToRoot, type ToWorker, type WorkerControl, type WorkerInit,
} from "./wire";

export interface SocketAuthorization { identity: SessionIdentity; loopback: boolean }
export interface FanoutCallbacks {
  authorize(req: Request, address: string): SocketAuthorization | { status: 401 | 403 | 503; error: string };
  open(connection: Connection, identity: SessionIdentity, loopback: boolean): Client;
  message(client: Client, text: string): void;
  close(client: Client): void;
}
export interface SocketFanout { readonly port: number; stop(): Promise<void> }
export interface SocketFanoutOptions {
  hostname: string;
  port: number;
  upstream: string;
  token: string;
  tls?: { key: string; cert: string };
  callbacks: FanoutCallbacks;
  workers?: number;
  /** Borrowed from the root, which releases it after the full server shutdown. */
  claim?: PublicPortClaim;
}
interface OwnedClient { client?: Client; closing: boolean; closed: boolean }

class SocketWorker {
  readonly ready = Promise.withResolvers<number>();
  private readonly ended = Promise.withResolvers<void>();
  private readonly worker: Worker;
  private readonly channel: FanoutChannel<ToRoot, ToWorker>;
  private readonly authorized = new Map<number, SocketAuthorization>();
  private readonly clients = new Map<number, OwnedClient>();
  private dead = false;
  private stopping = false;
  private startupTimer: Timer;
  private shutdownTimer: Timer | undefined;
  private readonly onMessage = (event: MessageEvent<WorkerControl>) => {
    if (this.dead) return;
    switch (event.data.t) {
      case "ready":
        clearTimeout(this.startupTimer);
        this.ready.resolve(event.data.port);
        break;
      case "stopped": this.finish(new Error("Socket worker stopped")); break;
      case "fatal": this.finish(new Error(event.data.error)); break;
    }
  };
  private readonly onError = (event: ErrorEvent) => {
    event.preventDefault();
    this.finish(new Error(event.message || "Socket worker failed"));
  };
  private readonly onClose = () => this.finish(new Error("Socket worker exited"));
  private readonly onMessageError = () => this.finish(new Error("Socket worker control could not be decoded"));

  constructor(options: SocketFanoutOptions, port: number, index: number) {
    void this.ready.promise.catch(() => {});
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { name: `frontier-socket-${index}` });
    const ports = new MessageChannel();
    this.channel = new FanoutChannel(ports.port1, items => this.receive(items), error => this.finish(error));
    this.callbacks = options.callbacks;
    this.worker.addEventListener("message", this.onMessage);
    this.worker.addEventListener("error", this.onError);
    this.worker.addEventListener("close", this.onClose);
    this.worker.addEventListener("messageerror", this.onMessageError);
    this.startupTimer = setTimeout(() => this.finish(new Error("Socket worker startup timed out")), FANOUT_LIMITS.startupMs);
    try {
      this.worker.postMessage({
        t: "init", hostname: options.hostname, port, upstream: options.upstream, token: options.token,
        tls: options.tls, portChannel: ports.port2,
      } satisfies WorkerInit, [ports.port2]);
    } catch (error) { ports.port2.close(); this.finish(asError(error)); }
  }
  private readonly callbacks: FanoutCallbacks;

  stop(): Promise<void> {
    if (this.dead || this.stopping) return this.ended.promise;
    this.stopping = true;
    this.shutdownTimer = setTimeout(() => this.finish(new Error("Socket worker shutdown timed out")), FANOUT_LIMITS.shutdownMs);
    try { this.worker.postMessage({ t: "stop" }); }
    catch (error) { this.finish(asError(error)); }
    return this.ended.promise;
  }
  private send(item: ToWorker): void {
    if (this.dead || this.stopping) return;
    if (!this.channel.send(item))
      this.finish(new Error(`Socket worker input capacity exceeded (${this.clients.size} clients, ${this.channel.retainedBytes} retained bytes)`));
  }
  private receive(items: ToRoot[]): void {
    for (const item of items) {
      if (this.dead || this.stopping) return;
      switch (item.t) {
        case "authorize": {
          if (this.authorized.size >= FANOUT_LIMITS.pendingUpgrades) {
            this.send({ t: "authorization", id: item.id, status: 503, error: "TRY_LATER" });
            break;
          }
          const request = new Request(item.url, { method: item.method, headers: item.headers });
          const result = this.callbacks.authorize(request, item.address);
          if ("status" in result) this.send({ t: "authorization", id: item.id, ...result });
          else {
            this.authorized.set(item.id, result);
            this.send({ t: "authorization", id: item.id, status: 200 });
          }
          break;
        }
        case "cancel": this.authorized.delete(item.id); break;
        case "open": {
          const authorization = this.authorized.get(item.id);
          this.authorized.delete(item.id);
          if (!authorization || this.clients.has(item.id)) throw new Error("Socket opened without root authorization");
          const owned: OwnedClient = { closing: false, closed: false };
          this.clients.set(item.id, owned);
          const connection: Connection = {
            send: frame => {
              if (!owned.closed && !owned.closing) this.send({ t: "frame", id: item.id, frame });
            },
            close: (code, reason) => {
              if (owned.closed || owned.closing) return;
              owned.closing = true;
              this.send({ t: "close", id: item.id, code, reason });
            },
          };
          owned.client = this.callbacks.open(connection, authorization.identity, authorization.loopback);
          // open() may itself send beyond capacity and synchronously fail this worker.
          if (owned.closed) this.callbacks.close(owned.client);
          break;
        }
        case "message": {
          const owned = this.clients.get(item.id);
          if (owned?.client && !owned.closed && !owned.closing) this.callbacks.message(owned.client, item.text);
          break;
        }
        case "close": {
          const owned = this.clients.get(item.id);
          this.clients.delete(item.id);
          if (owned && !owned.closed) {
            owned.closed = true;
            if (owned.client) this.callbacks.close(owned.client);
          }
          break;
        }
      }
    }
  }
  private finish(error: Error): void {
    if (this.dead) return;
    if (!this.stopping) console.error("Socket worker failed:", error);
    this.dead = true;
    clearTimeout(this.startupTimer);
    clearTimeout(this.shutdownTimer);
    this.ready.reject(error);
    this.channel.close();
    this.authorized.clear();
    for (const owned of this.clients.values()) {
      if (owned.closed) continue;
      owned.closed = true;
      if (owned.client) {
        try { this.callbacks.close(owned.client); }
        catch (closeError) { console.error("Socket client cleanup failed:", closeError); }
      }
    }
    this.clients.clear();
    this.worker.removeEventListener("message", this.onMessage);
    this.worker.removeEventListener("error", this.onError);
    this.worker.removeEventListener("close", this.onClose);
    this.worker.removeEventListener("messageerror", this.onMessageError);
    this.worker.terminate();
    this.ended.resolve();
  }
}

/** A single logical Gateway with native encoding/delivery listeners sharing the same public port. */
export async function startSocketFanout(options: SocketFanoutOptions): Promise<SocketFanout> {
  const count = options.workers ?? Math.min(4, availableParallelism());
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("Socket fanout needs a positive worker count");
  const claim = options.claim ?? await PublicPortClaim.acquire(options.hostname, options.port);
  const workers: SocketWorker[] = [];
  const port = claim.port;
  try {
    await claim.activate(options.hostname, port);
    for (let index = 0; index < count; index++) {
      const worker = new SocketWorker(options, port, index);
      workers.push(worker);
      const bound = await worker.ready.promise;
      if (bound !== port) throw new Error(`Socket worker bound unexpected public port ${bound}, expected ${port}`);
    }
  } catch (error) {
    try { await Promise.all(workers.map(worker => worker.stop())); }
    finally { if (!options.claim) await claim.stop(); }
    throw error;
  }
  let stopped: Promise<void> | undefined;
  return {
    port,
    stop() {
      return stopped ??= (async () => {
        try { await Promise.all(workers.map(worker => worker.stop())); }
        finally { if (!options.claim) await claim.stop(); }
      })();
    },
  };
}
