import type { Changes, Database, SQLQueryBindings, Statement } from "bun:sqlite";
import type { SqlDatabase, SqlJournal, SqlStatement, SqlTransaction, SqlValue } from "./types";

const namedReplayStatements = new WeakMap<Database, Map<string, Statement<unknown, SQLQueryBindings[]>>>();

/** Take a wire-safe snapshot at binding time, before callers can mutate a blob or named argument object. */
export function encodeSqlValue(binding: SQLQueryBindings): SqlValue {
  if (binding === null || typeof binding === "string" || typeof binding === "number" || typeof binding === "boolean")
    return binding;
  if (typeof binding === "bigint") return Object.freeze({ bigint: binding.toString() });
  if (ArrayBuffer.isView(binding)) {
    return Object.freeze({ bytes: Buffer.from(binding.buffer, binding.byteOffset, binding.byteLength).toString("base64") });
  }
  if (typeof binding !== "object") throw new TypeError("Unsupported SQLite binding");
  const named = Object.fromEntries(Object.entries(binding).map(([key, value]) => [key, encodeSqlValue(value)]));
  return Object.freeze({ named: Object.freeze(named) });
}

export function decodeSqlValue(encoded: SqlValue): SQLQueryBindings {
  if (encoded === null || typeof encoded !== "object") return encoded;
  if ("bigint" in encoded) return BigInt(encoded.bigint);
  if ("bytes" in encoded) {
    const bytes = Buffer.from(encoded.bytes, "base64");
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  return Object.fromEntries(Object.entries(encoded.named).map(([key, value]) => [key, decodeSqlValue(value)])) as SQLQueryBindings;
}

/** Database.run takes positional arrays; named statement bindings require Statement.run's object entrypoint. */
export function executeSql(native: Database, statement: SqlStatement): Changes {
  const bindings = statement.bindings.map(decodeSqlValue);
  const first = bindings[0];
  if (bindings.length === 1 && first !== null && typeof first === "object" && !ArrayBuffer.isView(first)) {
    // Replay must not replace bindings retained by an application's cached query object.
    let cache = namedReplayStatements.get(native);
    if (!cache) namedReplayStatements.set(native, cache = new Map());
    let prepared = cache.get(statement.sql);
    if (!prepared) {
      if (cache.size === 20) {
        const [sql, oldest] = cache.entries().next().value!;
        cache.delete(sql);
        oldest.finalize();
      }
      prepared = native.prepare<unknown, SQLQueryBindings[]>(statement.sql);
      cache.set(statement.sql, prepared);
    }
    return prepared.run(first);
  }
  return native.run(statement.sql, bindings);
}

interface SqlPart { sql: string; keyword: string }

/** Find statement boundaries without splitting quoted text, comments, or a CREATE TRIGGER body. */
function* sqlParts(sql: string): Generator<SqlPart> {
  let start = 0, keyword = "", trigger = false, depth = 0;
  const header: string[] = [];
  for (let i = 0; i < sql.length;) {
    const char = sql[i]!;
    if (char === "-" && sql[i + 1] === "-") {
      const end = sql.indexOf("\n", i + 2);
      i = end < 0 ? sql.length : end + 1;
    } else if (char === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (char === "'" || char === '"' || char === "`" || char === "[") {
      const close = char === "[" ? "]" : char;
      i++;
      while (i < sql.length) {
        if (sql[i++] !== close) continue;
        if (sql[i] !== close) break;
        i++;
      }
    } else if (/[A-Za-z_]/.test(char)) {
      const wordStart = i++;
      while (i < sql.length && /[A-Za-z0-9_$]/.test(sql[i]!)) i++;
      const word = sql.slice(wordStart, i).toUpperCase();
      keyword ||= word;
      if (header.length < 3) {
        header.push(word);
        trigger = header[0] === "CREATE" && header.includes("TRIGGER");
      }
      if (trigger) {
        if (word === "BEGIN" || (depth > 0 && word === "CASE")) depth++;
        else if (word === "END" && depth > 0) depth--;
      }
    } else if (char === ";" && (!trigger || depth === 0)) {
      i++;
      if (keyword) yield { sql: sql.slice(start, i), keyword };
      start = i;
      keyword = "";
      trigger = false;
      depth = 0;
      header.length = 0;
    } else {
      i++;
    }
  }
  if (keyword) yield { sql: sql.slice(start), keyword };
}

const READONLY: Record<string, true | undefined> = { SELECT: true, EXPLAIN: true, PRAGMA: true };
const TRANSACTION_CONTROL: Record<string, true | undefined> = {
  BEGIN: true, COMMIT: true, END: true, ROLLBACK: true, SAVEPOINT: true, RELEASE: true,
};
function checkPart(part: SqlPart): boolean {
  if (TRANSACTION_CONTROL[part.keyword])
    throw new Error("Use db.transaction() for journalled SQLite transactions");
  return !READONLY[part.keyword];
}

function encodeBindings(args: readonly SQLQueryBindings[] | readonly SQLQueryBindings[][]): SqlValue[] {
  const bindings = args.length === 1 && Array.isArray(args[0]) ? args[0] : args;
  const encoded = (bindings as readonly SQLQueryBindings[]).map(encodeSqlValue);
  Object.freeze(encoded);
  return encoded;
}

type NativeStatement = Statement<unknown, SQLQueryBindings[]>;
type StatementMethod = "run" | "get" | "all" | "values" | "raw";
type Runner<A extends unknown[], T> = (this: unknown, ...args: A) => T;

/**
 * The facade, rather than Bun's private preparation hooks, owns every business SQL execution entrypoint.
 * Native transaction wrappers provide the actual commits/savepoints; capture is published only after they return.
 */
export function createSqlJournal(native: Database, committed: (transaction: SqlTransaction) => void): SqlJournal {
  let pending: SqlStatement[] | undefined;
  let checkpoint = false, applicationDepth = 0, invalidated = false;
  let optimistic: SqlTransaction[] = [];
  const statements = new WeakMap<NativeStatement, NativeStatement>();
  const checkpointName = '"\\tfrontier_journal\\t"';

  function startCheckpoint() {
    native.run(`SAVEPOINT ${checkpointName}`);
    checkpoint = true;
  }

  function releaseCheckpoint(rollback: boolean) {
    if (rollback) native.run(`ROLLBACK TO ${checkpointName}`);
    native.run(`RELEASE ${checkpointName}`);
    checkpoint = false;
  }

  function runTransaction<A extends unknown[], T>(runner: Runner<A, T>, self: unknown, args: A): T {
    const outer = pending === undefined;
    const hadCheckpoint = checkpoint;
    if (outer) invalidated = false;
    // Begin outside the application's native wrapper: otherwise releasing that wrapper destroys the checkpoint.
    if (outer && !checkpoint) startCheckpoint();
    const transaction = pending ??= [];
    const mark = transaction.length;
    applicationDepth++;
    let result: T;
    try {
      result = runner.apply(self, args);
      if (invalidated) throw new Error("SQLite rolled back the local transaction");
    } catch (error) {
      transaction.length = mark;
      // RAISE(ROLLBACK) can unwind SQLite's entire transaction, including our private savepoint.
      // Restore earlier successful local transactions, never the failed application's captured writes.
      if (checkpoint && !native.inTransaction) {
        checkpoint = false;
        invalidated = true;
      }
      if (outer && invalidated && checkpoint) releaseCheckpoint(true);
      if (!checkpoint && (optimistic.length || !outer)) {
        startCheckpoint();
        replay(optimistic);
      }
      if (outer && !hadCheckpoint && checkpoint) releaseCheckpoint(false);
      throw error;
    } finally {
      applicationDepth--;
      if (outer) pending = undefined;
    }
    if (outer && transaction.length) {
      const captured = Object.freeze(transaction);
      optimistic.push(captured);
      committed(captured);
    } else if (outer && !hadCheckpoint) {
      releaseCheckpoint(false);
    }
    return result;
  }

  const direct = native.transaction((action: () => unknown) => action());
  function write<T>(sql: string, bindings: SqlValue[], action: () => T): T {
    const statement: SqlStatement = Object.freeze({ sql, bindings });
    const execute = () => {
      const result = action();
      pending!.push(statement);
      return result;
    };
    if (pending) return execute();
    return runTransaction(direct, undefined, [execute]) as T;
  }

  function wrapStatement(statement: NativeStatement, sql: string, initial: SQLQueryBindings[] = []): NativeStatement {
    const existing = statements.get(statement);
    if (existing) return existing;
    const part = sqlParts(sql).next().value as SqlPart | undefined;
    const writes = part ? checkPart(part) : false;
    const capturedSql = part?.sql ?? sql;
    let held = writes ? encodeBindings(statement.paramsCount ? initial : []) : [];

    function invocation(args: SQLQueryBindings[]) {
      if (args.length && statement.paramsCount) held = encodeBindings(args);
      return held;
    }

    function execute(method: StatementMethod, args: SQLQueryBindings[]) {
      // Read methods never need a second copy/encoding of SQLite's native bound values.
      const nativeMethod = statement[method] as (...args: SQLQueryBindings[]) => unknown;
      if (!writes) return nativeMethod.apply(statement, args);
      const bindings = invocation(args);
      return write(capturedSql, bindings, () => nativeMethod.apply(statement, args));
    }

    function iterate(...args: SQLQueryBindings[]): IterableIterator<unknown> {
      if (!writes) return statement.iterate(...args);
      // Do not leave an implicit write transaction open across arbitrary caller code between iterator steps.
      return (function* () {
        const bindings = invocation(args);
        const rows = write(capturedSql, bindings, () => Array.from(statement.iterate(...args)));
        yield* rows;
      })();
    }

    const facade = {
      run: (...args: SQLQueryBindings[]) => execute("run", args),
      get: (...args: SQLQueryBindings[]) => execute("get", args),
      all: (...args: SQLQueryBindings[]) => execute("all", args),
      values: (...args: SQLQueryBindings[]) => execute("values", args),
      raw: (...args: SQLQueryBindings[]) => execute("raw", args),
      iterate,
      [Symbol.iterator]: () => iterate(),
      as(Class: Parameters<NativeStatement["as"]>[0]) {
        statement.as(Class);
        return facade;
      },
      safeIntegers(value?: boolean) {
        const typed = statement as NativeStatement & { safeIntegers(): boolean; safeIntegers(value: boolean): unknown };
        if (value === undefined) return typed.safeIntegers();
        typed.safeIntegers(value);
        return facade;
      },
      finalize: () => statement.finalize(),
      [Symbol.dispose]: () => statement.finalize(),
      toString: () => statement.toString(),
      toJSON: () => ({ sql: statement.toString(), paramsCount: statement.paramsCount, columnNames: statement.columnNames }),
      get paramsCount() { return statement.paramsCount; },
      get columnNames() { return statement.columnNames; },
      get columnTypes() { return statement.columnTypes; },
      get declaredTypes() { return statement.declaredTypes; },
      get native(): never { throw new Error("Native SQLite statements are private to the persistence journal"); },
    };
    const wrapped = facade as unknown as NativeStatement;
    statements.set(statement, wrapped);
    return wrapped;
  }

  function run(sql: string, ...args: SQLQueryBindings[][]): Changes {
    let writes = false;
    for (const part of sqlParts(sql)) writes = checkPart(part) || writes;
    if (!writes) return native.run(sql, ...args);
    return write(sql, encodeBindings(args), () => native.run(sql, ...args));
  }

  const db: SqlDatabase = {
    query: ((sql: string) => wrapStatement(native.query(sql), sql)) as SqlDatabase["query"],
    prepare: ((sql: string, params?: SQLQueryBindings | SQLQueryBindings[]) => {
      const statement = native.prepare(sql, params);
      const initial = params == null ? [] : Array.isArray(params) ? params : [params];
      return wrapStatement(statement, sql, initial);
    }) as SqlDatabase["prepare"],
    run,
    exec: run,
    transaction<A extends unknown[], T>(fn: (...args: A) => T) {
      const transaction = native.transaction(fn);
      const wrap = (runner: (...args: A) => T) => function (this: unknown, ...args: A): T {
        return runTransaction(runner, this, args);
      };
      const variants = {
        deferred: wrap(transaction.deferred),
        immediate: wrap(transaction.immediate),
        exclusive: wrap(transaction.exclusive),
      };
      const wrapped = Object.assign(wrap(transaction), variants);
      for (const variant of Object.values(variants)) Object.assign(variant, variants);
      return wrapped;
    },
    get inTransaction() { return applicationDepth > 0; },
    close: (throwOnError?: boolean) => native.close(throwOnError),
  };

  const replay = native.transaction((transactions: readonly SqlTransaction[]) => {
    for (const transaction of transactions) {
      for (const statement of transaction) executeSql(native, statement);
    }
  });
  return {
    db,
    rebase(transactions, remaining) {
      if (applicationDepth) throw new Error("Cannot rebase SQL during a local transaction");
      if (checkpoint) releaseCheckpoint(true);
      optimistic = [];
      if (transactions.length) replay(transactions);
      if (remaining.length) {
        startCheckpoint();
        try {
          replay(remaining);
        } catch (error) {
          if (native.inTransaction) releaseCheckpoint(true);
          else checkpoint = false;
          throw error;
        }
        optimistic = remaining.slice();
      }
    },
  };
}
