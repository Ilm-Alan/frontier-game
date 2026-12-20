import type { Database, SqlValue } from "sql.js";
import type { SqlDatabase } from "../server/persistence/types";

interface Query {
  get(...args: SqlValue[]): Record<string, SqlValue> | null;
  all(...args: SqlValue[]): Record<string, SqlValue>[];
  values(...args: SqlValue[]): SqlValue[][];
  run(...args: SqlValue[]): void;
}

/** The shards use synchronous, positional statements. Keep the prepared statements alive
 * between ticks and always reset a partial read before another user of that query runs. */
export function browserDatabase(native: Database): SqlDatabase {
  function prepare(sql: string) {
    const statement = native.prepare(sql);
    return {
      get(...args: SqlValue[]) {
        statement.bind(args);
        try { return statement.step() ? statement.getAsObject() : null; }
        finally { statement.reset(); }
      },
      all(...args: SqlValue[]) {
        const rows = [];
        statement.bind(args);
        try { while (statement.step()) rows.push(statement.getAsObject()); }
        finally { statement.reset(); }
        return rows;
      },
      values(...args: SqlValue[]) {
        const rows = [];
        statement.bind(args);
        try { while (statement.step()) rows.push(statement.get()); }
        finally { statement.reset(); }
        return rows;
      },
      run(...args: SqlValue[]) { statement.run(args); },
    };
  }
  const queries = new Map<string, Query>();
  let depth = 0;
  function transaction<T>(body: () => T) {
    function run() {
      const name = `nested${depth++}`;
      native.run(`SAVEPOINT ${name}`);
      try {
        const result = body();
        native.run(`RELEASE ${name}`);
        return result;
      } catch (error) {
        native.run(`ROLLBACK TO ${name}; RELEASE ${name}`);
        throw error;
      } finally { depth--; }
    }
    return Object.assign(run, { immediate: run });
  }
  return {
    query(sql: string) {
      let query = queries.get(sql);
      if (!query) queries.set(sql, query = prepare(sql));
      return query;
    },
    prepare, transaction,
    run: (sql: string, args: SqlValue[]) => native.run(sql, args),
    exec: (sql: string) => native.exec(sql),
    close: () => native.close(),
    get inTransaction() { return depth !== 0; },
  } as unknown as SqlDatabase;
}
