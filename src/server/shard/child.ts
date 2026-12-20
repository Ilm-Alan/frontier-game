// One authority process. Simulation operations serialize with output backpressure; ticks never queue catch-up work.
import { shardKey, TICK_MS } from "../../shared/protocol/entities";
import { connectPersistence } from "../persistence/replica";
import type { PersistenceFence } from "../persistence/types";
import type { FromShard, ShardModule, ToShard } from "./api";
import { ShardChannel } from "./channel";
import { synchronizeShardClock, type ClockReply, type ClockRequest } from "./clock";
import { ShardRunner } from "./host";
import type { ChildConfig } from "./process-host";

const config = JSON.parse(process.argv[2]!) as ChildConfig;
// The gateway selects an authored shard kind or a test module at runtime.
const { shard } = (await import(config.modulePath)) as { shard: ShardModule };
const store = await connectPersistence(config.persistencePath, shardKey(config.address));
type ShardInput = ToShard | PersistenceFence | ClockReply;
type ShardOutput = FromShard | PersistenceFence | ClockRequest;
let clockReply: { sentAt: number; resolve(sample: { gatewayNow: number; receivedAt: number }): void } | undefined;
let channel: ShardChannel<ShardInput, ShardOutput>;
let output = Promise.resolve(), operations = Promise.resolve();
let interval: Timer | undefined;
let stopping = false, tickPending = false;
let sentRevision = 0;
function failed(error: unknown) {
  if (stopping) return;
  stopping = true;
  console.error(`Shard ${config.address.kind}:${config.address.id} stream:`, error);
  clearInterval(interval);
  channel?.close();
  store.close();
  process.exit(1);
}
await Bun.connect<unknown>({
  unix: config.socketPath,
  socket: {
    open: socket => {
      channel = new ShardChannel(socket, (messages: ShardInput[]) => {
        const task = operations.then(async () => {
          for (const message of messages) {
            if (stopping) return;
            if (message.t === "clock_reply") {
              if (!clockReply || message.sentAt !== clockReply.sentAt) throw new Error("Unexpected shard clock reply");
              clockReply.resolve({ gatewayNow: message.gatewayNow, receivedAt: performance.now() });
              clockReply = undefined;
              continue;
            }
            if (message.t === "fence") {
              if (store.revision < message.revision) await store.waitFor(message.revision);
              continue;
            }
            const previous = output;
            runner.handle(message);
            if (output === previous) await store.flush();
            else await output;
            await channel.drained();
            if (message.t === "shutdown") {
              stopping = true;
              clearInterval(interval);
              store.close();
              // Give the gateway a turn to consume the final stopped reply before closing the stream.
              setTimeout(() => { socket.end(); process.exit(0); }, 20);
              return;
            }
          }
        });
        operations = task.catch(failed);
        return task;
      }, failed);
    },
    data: (_socket, data) => channel.accept(data),
    drain: () => channel.drain(),
    close: () => { if (!stopping) channel.disconnect(); },
    end: () => { if (!stopping) channel.disconnect(); },
    error: (_socket, error) => failed(error),
  },
});
// Imports and the database snapshot are complete before measuring any round trip. No simulation or saved
// runtime deadline is constructed until the local monotonic clock has joined the gateway's timeline.
const now = await synchronizeShardClock(async sentAt => {
  const sample = Promise.withResolvers<{ gatewayNow: number; receivedAt: number }>();
  clockReply = { sentAt, resolve: sample.resolve };
  await channel!.send([{ t: "clock_request", sentAt }]);
  return sample.promise;
});
const runner = new ShardRunner(config.address, shard, { db: store.db, dev: config.dev, now, wallNow: Date.now }, messages => {
  // At most one simulation operation produces output at a time. A blocked consumer cannot accumulate future ticks.
  output = output.then(async () => {
    // No successful output, including ready/left/stopped, precedes its durable SQL commit.
    await store.flush();
    const revision = store.revision;
    if (revision > sentRevision) {
      await channel.send([{ t: "fence", revision }]);
      sentRevision = revision;
    }
    await channel.send(messages);
  });
  void output.catch(failed);
});
await output;
await channel!.drained();
interval = setInterval(() => {
  if (stopping || tickPending) return;
  tickPending = true;
  const task = operations.then(async () => {
    if (stopping) return;
    const previous = output;
    runner.tick(now());
    if (output === previous) await store.flush();
    else await output;
    await channel.drained();
  });
  operations = task.catch(failed).finally(() => { tickPending = false; });
}, TICK_MS);
// The gateway owns persistence/shutdown; a process-group signal waits for its ordered shutdown message.
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {});
