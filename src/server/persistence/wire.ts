import type { ShardChannel } from "../shard/channel";
import type { SqlStatement, SqlTransaction, SqlValue } from "./types";

export interface PersistenceWorkerConfig { database: string; socketPath: string; directory: string; token: string }
export interface TransactionBegin { t: "begin"; sequence: number; transactions: number }
export interface TransactionEntries { t: "entries"; transaction: number; text: string; end: boolean }
export interface TransactionEnd { t: "end" }
export type ToPersistence =
  | { t: "hello"; origin: string; authority: string }
  | { t: "supervise"; token: string }
  | { t: "snapshot-read" }
  | { t: "revoke-authority"; authority: string; request: number }
  | TransactionBegin | TransactionEntries | TransactionEnd
  | { t: "shutdown"; token: string };
export type FromPersistence =
  | { t: "snapshot"; path: string; revision: number }
  | { t: "supervised" }
  | { t: "authority-revoked"; request: number; revision: number }
  | { t: "begin"; origin: string; sequence: number; revision: number; transactions: number }
  | TransactionEntries | TransactionEnd
  | { t: "error"; message: string }
  | { t: "stopped" };

export const PERSISTENCE_READY = "FRONTIER_PERSISTENCE_READY";
// Even worst-case JSON escaping of this fragment fits the channel's 256 KiB packet target.
const FRAGMENT_CHARACTERS = 16 * 1024;

function* stringTokens(value: string): Generator<string> {
  yield '"';
  for (let offset = 0; offset < value.length; offset += FRAGMENT_CHARACTERS) {
    yield JSON.stringify(value.slice(offset, offset + FRAGMENT_CHARACTERS)).slice(1, -1);
  }
  yield '"';
}
function* valueTokens(value: SqlValue): Generator<string> {
  if (typeof value === "string") yield* stringTokens(value);
  else if (value === null || typeof value !== "object") yield JSON.stringify(value);
  else if ("bigint" in value) {
    yield '{"bigint":'; yield* stringTokens(value.bigint); yield "}";
  } else if ("bytes" in value) {
    yield '{"bytes":'; yield* stringTokens(value.bytes); yield "}";
  } else {
    yield '{"named":{';
    let first = true;
    for (const key of Object.keys(value.named)) {
      if (!first) yield ",";
      first = false;
      yield* stringTokens(key); yield ":"; yield* valueTokens(value.named[key]!);
    }
    yield "}}";
  }
}
function* statementTokens(statement: SqlStatement): Generator<string> {
  yield '{"sql":'; yield* stringTokens(statement.sql); yield ',"bindings":[';
  for (let index = 0; index < statement.bindings.length; index++) {
    if (index) yield ",";
    yield* valueTokens(statement.bindings[index]!);
  }
  yield "]}";
}

/** No whole-transaction JSON allocation, including for a single binding larger than the frame limit. */
export async function sendTransactions(
  channel: Pick<ShardChannel<unknown, TransactionEntries | TransactionEnd>, "send">, transactions: readonly SqlTransaction[],
): Promise<void> {
  for (let transaction = 0; transaction < transactions.length; transaction++) {
    for (const statement of transactions[transaction]!) {
      let fragment = "";
      for (const token of statementTokens(statement)) {
        let offset = 0;
        while (offset < token.length) {
          const length = Math.min(FRAGMENT_CHARACTERS - fragment.length, token.length - offset);
          fragment += token.slice(offset, offset + length);
          offset += length;
          if (fragment.length === FRAGMENT_CHARACTERS) {
            await channel.send([{ t: "entries", transaction, text: fragment, end: false }]);
            fragment = "";
          }
        }
      }
      await channel.send([{ t: "entries", transaction, text: fragment, end: true }]);
    }
  }
  await channel.send([{ t: "end" }]);
}

/** Only the statement being decoded retains encoded fragments; completed entries become replayable SQL. */
export class TransactionReader {
  private readonly transactions: SqlStatement[][] = [];
  private fragments: string[] = [];
  private transaction = 0;
  constructor(private readonly count: number) {
    if (!Number.isSafeInteger(count) || count < 1) throw new Error("Invalid persistence transaction count");
  }
  accept(entry: TransactionEntries): void {
    if (!Number.isSafeInteger(entry.transaction) || entry.transaction < this.transaction || entry.transaction >= this.count
      || typeof entry.text !== "string" || typeof entry.end !== "boolean") throw new Error("Invalid persistence entries");
    if (entry.transaction !== this.transaction && this.fragments.length) throw new Error("Incomplete persistence statement");
    this.transaction = entry.transaction;
    this.fragments.push(entry.text);
    if (entry.end) {
      const statement = JSON.parse(this.fragments.join("")) as SqlStatement;
      if (typeof statement.sql !== "string" || !Array.isArray(statement.bindings)) throw new Error("Invalid persistence statement");
      (this.transactions[this.transaction] ??= []).push(statement);
      this.fragments = [];
    }
  }
  finish(): readonly SqlTransaction[] {
    if (this.fragments.length) throw new Error("Incomplete persistence statement");
    for (let index = 0; index < this.count; index++) this.transactions[index] ??= [];
    return this.transactions;
  }
}

export function persistenceError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
