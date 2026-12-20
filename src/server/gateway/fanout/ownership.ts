import { Database } from "bun:sqlite";
import type { Server } from "bun";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Independent of the checkout and bind address: one root owns each public TCP port.
// Never unlink these files: another root may already have the same inode open.
// SQLite's OS locks, unlike PID files, disappear automatically even after SIGKILL.
const DIRECTORY = join(tmpdir(), "frontier-public-ports-v1");

/**
 * Who holds `port`, as `pid N (its command)`: whoever has its ownership lock open (a holder keeps it for as long as it
 * owns the port) or listens on it without one. Null where lsof is missing or names nobody.
 */
function holderOf(port: number): string | null {
  const pids = new Set<number>();
  for (const query of [[join(DIRECTORY, `${port}.sqlite`)], ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN"]]) {
    try {
      for (const pid of Bun.spawnSync(["lsof", "-t", ...query], { stdout: "pipe", stderr: "ignore" }).stdout.toString().split("\n"))
        if (Number(pid) > 0 && Number(pid) !== process.pid) pids.add(Number(pid));
    } catch { /* no lsof here */ }
  }
  const holders = [...pids].map(pid => {
    const command = Bun.spawnSync(["ps", "-o", "command=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim();
    return `pid ${pid}${command ? ` (${command.length > 160 ? `${command.slice(0, 160)}…` : command})` : ""}`;
  });
  return holders.length ? holders.join("; ") : null;
}

export class PublicPortClaim {
  private closing: Promise<void> | undefined;
  private activated = false;
  private constructor(readonly hostname: string, readonly port: number,
    private readonly lock: Database, private probe: Server<undefined> | undefined) {}

  static async acquire(hostname: string, port: number): Promise<PublicPortClaim> {
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid public port: ${port}`);
    mkdirSync(DIRECTORY, { recursive: true });
    let lock: Database | undefined;
    let probe: Server<undefined> | undefined;
    const reserve = () => {
      lock = new Database(join(DIRECTORY, `${port}.sqlite`), { create: true });
      lock.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE;");
    };
    try {
      if (port !== 0) reserve();
      // An old/unmanaged server has no claim. An exclusive TCP bind must reject it,
      // including a listener that opted into SO_REUSEPORT. Keep it until activation.
      probe = Bun.serve({ hostname, port, reusePort: false,
        fetch: () => new Response("Server is starting", { status: 503 }) });
      port = probe.port!;
      if (!lock) reserve();
      return new PublicPortClaim(hostname, port, lock!, probe);
    } catch (cause) {
      const holder = port === 0 ? null : holderOf(port);
      try { await probe?.stop(true); } finally { lock?.close(); }
      throw new Error(`Cannot own public port ${hostname}:${port}: it is occupied or its ownership lock is unavailable${holder ? `, held by ${holder}` : ""}. No existing server was stopped.`, { cause });
    }
  }

  /** Only this root's listener group may replace the exclusive startup listener. */
  async activate(hostname: string, port: number): Promise<void> {
    if (this.closing || this.activated || hostname !== this.hostname || port !== this.port)
      throw new Error(`Invalid public port claim for ${hostname}:${port}`);
    this.activated = true;
    await this.probe!.stop(true);
    this.probe = undefined;
  }

  /** Call only after every listener in the group has stopped. */
  stop(): Promise<void> {
    return this.closing ??= (async () => {
      try { await this.probe?.stop(true); }
      finally { this.probe = undefined; this.lock.close(); }
    })();
  }
}

export interface PublicPorts {
  http: PublicPortClaim;
  https?: PublicPortClaim;
  stop(): Promise<void>;
}

/** Claim both endpoints before building assets, opening a save, or spawning workers. */
export async function claimPublicPorts(hostname: string, port: number, lanPort?: number): Promise<PublicPorts> {
  const http = await PublicPortClaim.acquire(hostname, port);
  let https: PublicPortClaim | undefined;
  try { if (lanPort !== undefined) https = await PublicPortClaim.acquire("0.0.0.0", lanPort); }
  catch (error) { await http.stop(); throw error; }
  return { http, https, async stop() { await Promise.all([http.stop(), https?.stop()]); } };
}
