import type { Database } from "bun:sqlite";

/** Authority SQL executes synchronously in memory; only the persistence owner opens the process-mode save file. */
export type SqlDatabase = Pick<Database, "query" | "prepare" | "run" | "exec" | "transaction" | "inTransaction" | "close">;
export type SqlValue = string | number | boolean | null | { bigint: string } | { bytes: string } | { named: Record<string, SqlValue> };
export interface SqlStatement { sql: string; bindings: SqlValue[] }
export type SqlTransaction = readonly SqlStatement[];
export interface SqlJournal {
  db: SqlDatabase;
  /** Reconcile durable log order, then restore remaining optimistic local transactions without recapturing. */
  rebase(committed: readonly SqlTransaction[], pending: readonly SqlTransaction[]): void;
}
export interface PersistenceReplica {
  readonly db: SqlDatabase;
  readonly revision: number;
  readonly hasPending: boolean;
  /** Publish staged transactions and resolve only after the owner commits them to disk. */
  flush(): Promise<number>;
  /** Cross-authority commands cannot read until their prerequisite committed revision is applied. */
  waitFor(revision: number): Promise<void>;
  /** Stop an exited authority's input and apply its complete accepted write prefix before takeover. */
  revokeAuthority(authority: string): Promise<number>;
  close(): void;
}
export interface PersistenceFence { t: "fence"; revision: number }
