// Accounts, characters and sessions (the gateway's tables in the store core): argon2id passwords, 30-day sessions
// stored as SHA-256 digests of a random bearer secret, and the per-IP / per-username failure limits.
import type { SqlDatabase } from "../persistence/types";
import { createHash, randomBytes } from "node:crypto";
import { PASSWORD, validUsername } from "../../shared/auth";
import { captainName, captainNameKey } from "../../shared/captain-name";
import { isRecord } from "../../shared/protocol/envelope";
import { createCaptain } from "../character/create";
import { DEFAULT_COLOURS, isSuitColours } from "../../shared/suit";

export const sessionDigest = (secret: string) => createHash("sha256").update(secret).digest("hex");
const SESSION_MS = 30 * 86_400_000;
/** A refusal the HTTP layer answers with `{ error: code }` and `status`. */
export class AuthError extends Error {
  constructor(readonly code: string, readonly status = 400) {
    super(code);
  }
}
/** Who a valid session is, and when it expires (ms since 1970): the gateway checks expiry from memory. */
export interface SessionIdentity { accountId: string; characterId: string; name: string; digest: string; expiresAt: number }
interface Registration { username: string; password: string; name: string; colours: unknown }
/** argon2id cost: production defaults; the harness lowers them so a test registers in milliseconds. */
export interface HashCost { memoryCost: number; timeCost: number }
const HASH_COST: HashCost = { memoryCost: 65536, timeCost: 3 };
interface AuthWaiter {
  resolve: () => void;
  reject: (reason: unknown) => void;
  signal?: AbortSignal;
  abort?: () => void;
}

export class Accounts {
  private readonly dummyHash: Promise<string>;
  private activeAuth = 0;
  private readonly waitingAuth = new Set<AuthWaiter>();
  private authClosed = false;
  private draining?: Promise<void>;
  private resolveDrained?: () => void;
  private readonly failures = new Map<string, number[]>();
  /** Session digests revoked since the gateway's last sweep (`takeRevoked`). */
  private revoked = new Set<string>();
  constructor(
    private readonly db: SqlDatabase,
    private readonly cost: HashCost = HASH_COST,
    private readonly commit?: () => Promise<unknown>,
  ) {
    // Reserve the first permit before any login can wait on this hash while holding another.
    this.dummyHash = this.admitted(() => this.hash(crypto.randomUUID()));
  }
  /** Throws TRY_LATER when any key has failed 5 times in the last minute. */
  checkRate(keys: readonly string[]) {
    for (const key of keys) {
      const recent = (this.failures.get(key) ?? []).filter((t) => Date.now() - t < 60_000);
      this.failures.set(key, recent);
      if (recent.length >= 5) throw new AuthError("TRY_LATER", 429);
    }
  }
  recordFailure(keys: readonly string[]) {
    for (const key of keys) (this.failures.get(key) ?? this.failures.set(key, []).get(key)!).push(Date.now());
  }
  /** Drops failure windows that have aged out. */
  sweep() {
    for (const [key, times] of this.failures) if (!times.some((t) => Date.now() - t < 60_000)) this.failures.delete(key);
  }
  /** Registration's case-insensitive username lookup, without creating an account or session. */
  usernameAvailable(value: unknown): boolean {
    if (typeof value !== "string" || !validUsername(value)) throw new AuthError("INVALID_USERNAME");
    return !this.db.query("SELECT 1 FROM accounts WHERE username_key = ?").get(value.toLowerCase());
  }
  /** A new account and its character in its chosen suit colours; preserves the trimmed NFC display name. */
  async register(body: unknown, replacedSecret?: string, signal?: AbortSignal): Promise<{ secret: string; characterId: string }> {
    return this.runAuth(() => this.registerAccount(body, replacedSecret, signal), signal);
  }
  /** Returns a new session secret for valid credentials. */
  async login(body: unknown, replacedSecret?: string, signal?: AbortSignal): Promise<string> {
    return this.runAuth(async () => {
      const { username, password } = this.credentials(body, false);
      const account = this.db.query<{ id: string; password_hash: string }, [string]>(
        "SELECT id, password_hash FROM accounts WHERE username_key = ?").get(username.toLowerCase());
      const stored = account?.password_hash ?? await this.dummyHash;
      signal?.throwIfAborted();
      const valid = await Bun.password.verify(password, stored);
      signal?.throwIfAborted();
      if (!account || !valid) throw new AuthError("INVALID_CREDENTIALS", 401);
      return this.session(account.id, replacedSecret);
    }, signal);
  }
  /** `--dev` only: find or create the named character using the same naming rule as registration. */
  async devLogin(requestedName: unknown, replacedSecret?: string, signal?: AbortSignal): Promise<{ secret: string; created: boolean }> {
    return this.runAuth(async () => {
      const name = captainName(requestedName);
      if (name === null) throw new AuthError("INVALID_NAME");
      const key = captainNameKey(name);
      const row = this.db.query<{ account_id: string }, [string]>("SELECT account_id FROM characters WHERE name_key = ?")
        .get(key);
      if (row) return { secret: this.session(row.account_id, replacedSecret), created: false };
      // This is already admitted: acquiring another permit here could deadlock four new dev logins.
      const { secret } = await this.registerAccount({
        username: `dev_${createHash("sha256").update(key).digest("hex").slice(0, 16)}`,
        password: randomBytes(24).toString("hex"), name, colours: DEFAULT_COLOURS,
      }, replacedSecret, signal);
      return { secret, created: true };
    }, signal);
  }
  session(accountId: string, replacedSecret?: string): string {
    const secret = randomBytes(32).toString("base64url");
    this.db.transaction(() => {
      if (replacedSecret) this.revoke(replacedSecret);
      this.db.query("INSERT INTO sessions VALUES (?, ?, ?)").run(sessionDigest(secret), accountId, Date.now() + SESSION_MS);
    })();
    return secret;
  }
  revoke(secret: string) {
    const digest = sessionDigest(secret);
    this.db.query("DELETE FROM sessions WHERE secret_hash = ?").run(digest);
    this.revoked.add(digest);
  }
  /**
   * The session digests revoked since the last call: the gateway's sweep closes any socket still on one. Each is
   * confirmed gone from the table, so a revocation whose transaction rolled back closes nothing.
   */
  takeRevoked(): ReadonlySet<string> {
    const candidates = [...this.revoked];
    this.revoked = new Set();
    if (!candidates.length) return new Set();
    const live = new Set(this.db.query<{ secret_hash: string }, string[]>(
      `SELECT secret_hash FROM sessions WHERE secret_hash IN (${candidates.map(() => "?").join(",")})`,
    ).all(...candidates).map(({ secret_hash }) => secret_hash));
    return new Set(candidates.filter((digest) => !live.has(digest)));
  }
  authenticate(secret: string | undefined): SessionIdentity | null {
    if (!secret || secret.length > 128) return null;
    const digest = sessionDigest(secret);
    const row = this.db.query<{ account_id: string; id: string; name: string; expires_at: number }, [string, number]>(
      `SELECT c.account_id, c.id, c.name, s.expires_at FROM sessions s JOIN characters c ON c.account_id = s.account_id
       WHERE s.secret_hash = ? AND s.expires_at > ?`).get(digest, Date.now());
    return row && { accountId: row.account_id, characterId: row.id, name: row.name, digest, expiresAt: row.expires_at };
  }
  /** Closes admission and waits for active auth, including its durable commit, before the database closes. */
  drain(): Promise<void> {
    this.authClosed = true;
    for (const waiter of this.waitingAuth) {
      this.removeWaiter(waiter);
      waiter.reject(new AuthError("TRY_LATER", 503));
    }
    if (this.activeAuth === 0) return Promise.resolve();
    if (!this.draining) {
      const { promise, resolve } = Promise.withResolvers<void>();
      this.draining = promise;
      this.resolveDrained = resolve;
    }
    return this.draining;
  }
  private async registerAccount(body: unknown, replacedSecret?: string, signal?: AbortSignal): Promise<{ secret: string; characterId: string }> {
    const { username, password, name: requestedName, colours } = this.credentials(body, true);
    const name = captainName(requestedName);
    if (name === null) throw new AuthError("INVALID_NAME");
    const nameKey = captainNameKey(name);
    if (!isSuitColours(colours)) throw new AuthError("INVALID_COLOURS");
    const hash = await this.hash(password);
    signal?.throwIfAborted();
    return this.db.transaction(() => {
      if (!this.usernameAvailable(username))
        throw new AuthError("USERNAME_UNAVAILABLE", 409);
      if (this.db.query("SELECT 1 FROM characters WHERE name_key = ?").get(nameKey))
        throw new AuthError("NAME_TAKEN", 409);
      const accountId = crypto.randomUUID();
      this.db.query("INSERT INTO accounts (id, username_key, password_hash) VALUES (?, ?, ?)").run(accountId, username.toLowerCase(), hash);
      const characterId = createCaptain(this.db, accountId, name, colours);
      return { secret: this.session(accountId, replacedSecret), characterId };
    })();
  }
  private credentials(body: unknown, registering: boolean): Registration {
    if (!isRecord(body)) throw new AuthError("INVALID_INPUT");
    const { username, password } = body;
    if (typeof username !== "string" || !username || username.length > 64 || typeof password !== "string")
      throw new AuthError("INVALID_INPUT");
    if (registering) {
      if (!validUsername(username)) throw new AuthError("INVALID_INPUT");
      const length = [...password].length;
      if (length < PASSWORD.min || length > PASSWORD.max) throw new AuthError("INVALID_INPUT");
    }
    return registering
      ? { username, password, name: body.name as string, colours: body.colours }
      : { username, password, name: "", colours: null };
  }
  private hash(password: string) {
    return Bun.password.hash(password, { algorithm: "argon2id", ...this.cost });
  }
  private runAuth<T>(run: () => T | Promise<T>, signal?: AbortSignal): Promise<T> {
    return this.admitted(async () => {
      const result = await run();
      await this.commit?.();
      return result;
    }, signal);
  }
  /** Four whole workflows, with at most 4096 FIFO waiters; capacity refusal is not a credential throttle. */
  private async admitted<T>(run: () => T | Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.admit(signal);
    try {
      signal?.throwIfAborted();
      return await run();
    } finally {
      const next = this.waitingAuth.values().next().value;
      if (next) {
        this.removeWaiter(next);
        next.resolve();
      } else if (--this.activeAuth === 0) this.resolveDrained?.();
    }
  }
  private admit(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    if (this.authClosed) throw new AuthError("TRY_LATER", 503);
    if (this.activeAuth < 4) {
      this.activeAuth++;
      return Promise.resolve();
    }
    if (this.waitingAuth.size >= 4096) throw new AuthError("TRY_LATER", 503);
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const waiter: AuthWaiter = { resolve, reject, signal };
    if (signal) {
      waiter.abort = () => {
        this.removeWaiter(waiter);
        reject(signal.reason);
      };
      signal.addEventListener("abort", waiter.abort, { once: true });
    }
    this.waitingAuth.add(waiter);
    return promise;
  }
  private removeWaiter(waiter: AuthWaiter) {
    this.waitingAuth.delete(waiter);
    if (waiter.abort) waiter.signal!.removeEventListener("abort", waiter.abort);
  }
}
