// The running worker holds the exclusive Web Lock through its last committed write.
let connection: Promise<IDBDatabase> | undefined;
export async function localSave(value?: unknown): Promise<unknown> {
  if (!connection) {
    const ready = Promise.withResolvers<IDBDatabase>();
    const open = indexedDB.open("frontier-captains", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("saves");
    open.onsuccess = () => ready.resolve(open.result);
    open.onerror = () => ready.reject(open.error);
    connection = ready.promise;
  }
  const db = await connection;
  const done = Promise.withResolvers<unknown>();
  const tx = db.transaction("saves", value === undefined ? "readonly" : "readwrite");
  const store = tx.objectStore("saves");
  const request = value === undefined ? store.get("captain") : store.put(value, "captain");
  tx.oncomplete = () => done.resolve(request.result);
  tx.onabort = () => done.reject(tx.error);
  return done.promise;
}

export type StartLocal = { kind: "new"; name: string; colours: unknown } | { kind: "resume" } | { kind: "import"; save: unknown };
