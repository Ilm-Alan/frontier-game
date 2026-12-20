import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { ShardChannel } from "../shard/channel";
import { PERSISTENCE_READY, type FromPersistence, type PersistenceWorkerConfig, type ToPersistence } from "./wire";

export interface PersistenceOwner {
  readonly socketPath: string;
  /** Drain accepted publications, checkpoint and close the sole file-backed connection, then remove private paths. */
  stop(): Promise<void>;
}

async function readReady(stream: ReadableStream<Uint8Array>): Promise<void> {
  const reader = stream.getReader(), decoder = new TextDecoder();
  let banner = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Persistence owner exited before ready");
      banner += decoder.decode(value, { stream: true });
      if (banner.length > 1024) throw new Error("Invalid persistence startup banner");
      const newline = banner.indexOf("\n");
      if (newline >= 0) {
        if (banner.slice(0, newline) !== PERSISTENCE_READY) throw new Error("Invalid persistence startup banner");
        return;
      }
    }
  } finally { reader.releaseLock(); }
}

/** Start one disk authority. Its readiness and shutdown use stdout/Unix sockets, never Bun IPC. */
export async function startPersistenceOwner(database: string): Promise<PersistenceOwner> {
  // The OS's per-user temp path can exceed Darwin's Unix socket limit; mkdtemp also guarantees private permissions.
  const directory = mkdtempSync("/tmp/frontier-persistence-");
  const socketPath = join(directory, "stream"), token = randomUUID();
  const config: PersistenceWorkerConfig = { database: resolve(database), socketPath, directory, token };
  let supervisor: ShardChannel<FromPersistence, ToPersistence> | undefined;
  let child: Bun.Subprocess<"ignore", "pipe", "inherit">;
  try {
    child = Bun.spawn({
      cmd: [process.execPath, new URL("./worker.ts", import.meta.url).pathname, JSON.stringify(config)],
      stdio: ["ignore", "pipe", "inherit"],
      onExit: () => {
        supervisor?.close();
        rmSync(directory, { recursive: true, force: true });
      },
    });
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
  const startup = Promise.withResolvers<never>();
  const supervised = Promise.withResolvers<void>();
  void supervised.promise.catch(() => {});
  const startupTimer = setTimeout(() => startup.reject(new Error("Persistence owner startup timed out")), 10_000);
  try {
    await Promise.race([
      (async () => {
        await readReady(child.stdout);
        await Bun.connect<unknown>({
          unix: socketPath,
          socket: {
            open: socket => {
              supervisor = new ShardChannel(socket, messages => {
                for (const message of messages) {
                  if (message.t === "supervised") supervised.resolve();
                  else if (message.t === "error") throw new Error(`Persistence owner: ${message.message}`);
                  else if (message.t !== "stopped") throw new Error("Unexpected persistence supervisor message");
                }
              }, error => supervised.reject(error));
            },
            data: (_socket, data) => supervisor!.accept(data),
            drain: () => supervisor!.drain(),
            close: () => supervisor?.disconnect(),
            end: () => supervisor?.disconnect(),
            error: () => supervisor?.disconnect(),
          },
        });
        if (!supervisor) throw new Error("Persistence supervisor connection did not open");
        await supervisor.send([{ t: "supervise", token }]);
        await supervised.promise;
      })(),
      startup.promise,
      child.exited.then(code => { throw new Error(`Persistence owner exited before ready (code ${code})`); }),
    ]);
  } catch (error) {
    child.kill("SIGKILL");
    await child.exited;
    supervisor?.close();
    rmSync(directory, { recursive: true, force: true });
    throw error;
  } finally { clearTimeout(startupTimer); }

  let stopped: Promise<void> | undefined;
  async function stop(): Promise<void> {
    const deadline = Promise.withResolvers<never>();
    const timer = setTimeout(() => deadline.reject(new Error("Persistence owner shutdown timed out")), 30_000);
    try {
      await Promise.race([deadline.promise, (async () => {
        if (child.exitCode === null && child.signalCode === null) {
          if (!supervisor) throw new Error("Persistence supervisor is unavailable");
          await supervisor.send([{ t: "shutdown", token }]);
          await supervisor.drained();
        }
        const code = await child.exited;
        if (code !== 0) throw new Error(`Persistence owner exited with code ${code}`);
      })()]);
    } catch (error) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await child.exited;
      throw error;
    } finally {
      clearTimeout(timer);
      supervisor?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  }
  return { socketPath, stop: () => stopped ??= stop() };
}
