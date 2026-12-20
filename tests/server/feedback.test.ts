// Feedback reports: validation and limits, the per-account rate limit, the stored round trip, and over the real HTTP
// server, that nothing secret is kept.
import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_COLOURS } from "../../src/shared/suit";
import { boundedHelm } from "../../src/client/diagnostics";
import { FEEDBACK } from "../../src/shared/feedback";
import { startServer, type RunningServer } from "../../src/server/gateway/http";
import { FeedbackError, FeedbackStore, feedbackDatabase, type ServerVersion } from "../../src/server/gateway/feedback";
import { shard as plain } from "../harness/plain-shard";
import { IncompatibleDatabase } from "../../src/server/save/database";
import { backupNames } from "../harness/backups";

const ADA = { accountId: "account-ada", characterId: "character-ada", name: "Ada" };
const BO = { accountId: "account-bo", characterId: "character-bo", name: "Bo" };
/** The smallest bytes that read as a JPEG: its start-of-image marker. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const report = (text: unknown = "The door in Arrivals flickers.", screenshot: Uint8Array | null = null) =>
  ({ text, diagnostics: { build: "1234abcd", session: null }, screenshot });
const refusal = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof FeedbackError) return { code: error.code, status: error.status, retryAfterS: error.retryAfterS };
    throw error;
  }
  throw new Error("expected a refusal");
};

let clock = 1_000_000;
const stores: FeedbackStore[] = [];
const store = (path = ":memory:", version: ServerVersion | null = null) => {
  const opened = new FeedbackStore(path, () => clock, version);
  stores.push(opened);
  return opened;
};
const files: string[] = [];
const directories: string[] = [];
let app: RunningServer | null = null;
afterEach(async () => {
  await app?.stop();
  app = null;
  for (const opened of stores.splice(0)) opened.close();
  for (const file of files.splice(0)) for (const suffix of ["", "-wal", "-shm"]) rmSync(file + suffix, { force: true });
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("feedback reports", () => {
  test("a server that takes no reports never makes the reports file", () => {
    const path = join(tmpdir(), `frontier-feedback-lazy-${process.pid}.sqlite`);
    files.push(path);
    store(path);
    expect(existsSync(path)).toBe(false);
  });

  test("a helm trace within its cap round-trips; past it the report is refused", () => {
    const reports = store();
    const helm = Array.from({ length: 2400 }, (_, i) => ({ t: i * 4.1667, yaw: 0.12345 + i, cmd: [0.5, -0.25, 0], held: i % 2 === 0, mode: "AIM" }));
    const sized = boundedHelm(helm);
    expect(JSON.stringify(sized).length).toBeLessThanOrEqual(FEEDBACK.helmTraceMax);
    expect(sized[0]!.yaw).toBe(0.12345);
    const id = reports.submit(ADA, { ...report(), diagnostics: { build: "x", session: null, helm: sized } });
    expect(reports.list().find((r) => r.id === id)!.diagnostics.helm).toEqual(sized);
    expect(boundedHelm([{ v: 1.23456789, a: [9.87654321] }])).toEqual([{ v: 1.2346, a: [9.8765] }]);
    clock += FEEDBACK.intervalMs;
    const over = [{ s: "x".repeat(FEEDBACK.helmTraceMax) }];
    expect(refusal(() => reports.submit(ADA, { ...report(), diagnostics: { helm: over } })).code).toBe("TOO_LARGE");
  });

  test("one report per account in each interval; refused reports don't count", () => {
    const reports = store();
    reports.submit(ADA, report());
    clock += 10_000;
    expect(refusal(() => reports.submit(ADA, report()))).toEqual({ code: "TRY_LATER", status: 429, retryAfterS: 20 });
    // Another account isn't held by Ada's.
    expect(reports.submit(BO, report())).toBe(2);
    clock += FEEDBACK.intervalMs - 10_000;
    expect(reports.submit(ADA, report())).toBe(3);
    expect(reports.list().map((r) => r.accountId)).toEqual(["account-ada", "account-bo", "account-ada"]);
  });

  test("a report comes back as it was stored, stamped with the server's code, newest first, and survives the file being reopened", () => {
    const path = join(tmpdir(), `frontier-feedback-store-${process.pid}.sqlite`);
    files.push(path);
    const server = { commit: "98a830cc210de473819d08fcfa54a82de059630f", dirty: true };
    let reports = store(path, server);
    const diagnostics = { build: "1234abcd", session: { room: "ARRIVALS", position: [1.5, 0, -2] }, log: ["12:00:00.000 warn a"] };
    reports.submit(ADA, { text: "  First\r\nline two\u0007  ", diagnostics, screenshot: JPEG });
    clock += FEEDBACK.intervalMs;
    reports.submit(BO, report("Second"));
    reports.close();
    reports = store(path);
    const [second, first] = reports.list();
    expect(first).toEqual({
      id: 1, createdAt: clock - FEEDBACK.intervalMs, accountId: ADA.accountId, characterId: ADA.characterId, characterName: "Ada",
      text: "First\nline two", diagnostics, server, shotBytes: JPEG.length,
    });
    expect(second!.text).toBe("Second");
    expect(second!.shotBytes).toBe(0);
    expect([...reports.screenshot(1)!]).toEqual([...JPEG]);
    expect(reports.screenshot(2)).toBeNull();
    expect(reports.list(clock).map((r) => r.id)).toEqual([2]);
  });

  test("a reports file a newer build wrote is refused at once, every report kept", () => {
    const directory = mkdtempSync(join(tmpdir(), "frontier-feedback-refused-"));
    directories.push(directory);
    const path = join(directory, "reports.sqlite");
    const reports = store(path);
    const id = reports.submit(ADA, report("Do not erase", JPEG));
    reports.close();
    const db = new Database(path);
    db.exec("PRAGMA user_version = 99");
    db.close();
    expect(() => store(path)).toThrow(IncompatibleDatabase);
    const preserved = new Database(path, { readonly: true });
    try {
      expect(preserved.query("SELECT id, text, screenshot FROM feedback").get()).toEqual({ id, text: "Do not erase", screenshot: JPEG });
    } finally { preserved.close(); }
    expect(backupNames(path)).toEqual([]);
  });

  test("read-only feedback inspection never resets incompatible storage or allows writes", () => {
    const directory = mkdtempSync(join(tmpdir(), "frontier-feedback-read-"));
    directories.push(directory);
    const path = join(directory, "reports.sqlite");
    const writer = store(path);
    const id = writer.submit(ADA, report("Keep this report", JPEG));
    writer.close();
    const db = new Database(path);
    db.exec("ALTER TABLE feedback ADD COLUMN obsolete TEXT");
    db.close();
    const reader = new FeedbackStore(path, Date.now, null, true);
    stores.push(reader);
    expect(reader.list()).toMatchObject([{ id, text: "Keep this report" }]);
    expect(reader.screenshot(id)).toEqual(JPEG);
    expect(() => reader.submit(BO, report("Cannot write"))).toThrow();
    reader.close();
    expect(reader.list()).toMatchObject([{ id, text: "Keep this report" }]);
    const preserved = new Database(path, { readonly: true });
    try { expect(preserved.query("SELECT name FROM pragma_table_info('feedback') WHERE name = 'obsolete'").get()).toEqual({ name: "obsolete" }); }
    finally { preserved.close(); }
    expect(backupNames(path)).toEqual([]);
  });

  test("over HTTP: a signed-in player's report is stored as theirs, with no password or session secret", async () => {
    const database = join(tmpdir(), `frontier-feedback-http-${process.pid}.sqlite`);
    files.push(database, feedbackDatabase(database));
    const SOURCE = { module: plain, path: new URL("../harness/plain-shard.ts", import.meta.url).pathname };
    app = await startServer({
      port: 0, database, shards: [{ kind: "ZONE", id: "FARADAY_STATION" }, { kind: "SYSTEM", id: "SOL", region: "EARTH" }], sources: { ZONE: SOURCE, SYSTEM: SOURCE }, hosts: "inproc",
      hashCost: { memoryCost: 64, timeCost: 1 },
    });
    const origin = app.origin, password = "hunter2-password";
    const registered = await fetch(`${origin}/api/register`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ username: "user_ada", password, name: "Ada", colours: DEFAULT_COLOURS }),
    });
    expect(registered.status).toBe(201);
    const cookie = registered.headers.get("set-cookie")!.split(";")[0]!, secret = cookie.split("=")[1]!;
    const send = (headers: Record<string, string>, text = "The lift hums.") => {
      const body = new FormData();
      body.append("report", JSON.stringify({ text, diagnostics: { build: "1234abcd", session: null, log: [] } }));
      body.append("screenshot", new Blob([JPEG], { type: "image/jpeg" }), "screenshot.jpg");
      return fetch(`${origin}/api/feedback`, { method: "POST", headers, body });
    };

    expect((await send({ Origin: origin })).status).toBe(401);
    expect((await send({ Origin: "https://elsewhere.example", Cookie: cookie })).status).toBe(403);
    const sent = await send({ Origin: origin, Cookie: cookie, "User-Agent": "FeedbackTest/1" });
    expect(sent.status).toBe(201);
    expect(await sent.json()).toEqual({ ok: true, id: 1 });
    const again = await send({ Origin: origin, Cookie: cookie });
    expect(again.status).toBe(429);
    expect(Number(again.headers.get("Retry-After"))).toBeGreaterThan(0);

    const [stored] = app.feedback.list();
    expect(stored).toMatchObject({ characterName: "Ada", text: "The lift hums.", shotBytes: JPEG.length });
    const kept = JSON.stringify(stored);
    for (const leaked of [secret, password, "frontier_local_session", "FeedbackTest"]) expect(kept).not.toContain(leaked);
    // An auth route still refuses a body past its own limit.
    const big = await fetch(`${origin}/api/login`, {
      method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify({ username: "x".repeat(9000) }),
    });
    expect(big.status).toBe(413);
  });
});
