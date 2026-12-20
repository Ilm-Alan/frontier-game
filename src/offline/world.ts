import initSqlJs from "sql.js";
import { assetUrl, loadManifest } from "../engine/assets";
import { CONTENT } from "../shared/content";
import { provideGroundWalks, readGroundWalks } from "../shared/navigation";
import { provideTerrain, readTerrain } from "../shared/terrain";
import { openGround, terrainPackId } from "../shared/world";
import { serverFrame } from "../shared/protocol/envelope";
import { captainName } from "../shared/captain-name";
import { isSuitColours } from "../shared/suit";
import { createCaptain } from "../server/character/create";
import { Gateway } from "../server/gateway/gateway";
import { shardsFor } from "../server/shard/addresses";
import { InProcessHost } from "../server/shard/host";
import { shard as system } from "../server/system";
import { ZoneShard } from "../server/zone/shard";
import { ZONE_SCHEMA } from "../server/zone/persist";
import { exportCaptain, importCaptain, localShape } from "../server/save/portable";
import { browserDatabase } from "./sql";
import { localSave, type StartLocal } from "./storage";

async function loadGround() {
  await Promise.all(Object.values(CONTENT.zones).filter(openGround).map(async zone => {
    const pack = terrainPackId(zone.id);
    const [grid, walks] = await Promise.all([`${pack}.bin`, `${pack}-walks.bin`].map(async file => {
      const response = await fetch(assetUrl(file));
      if (!response.ok) throw new Error(file);
      return response;
    }));
    provideTerrain(zone.id, readTerrain(await grid!.arrayBuffer()));
    const bytes = await new Response(walks!.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    provideGroundWalks(zone.id, readGroundWalks(new Uint8Array(bytes)));
  }));
}

async function play(start: StartLocal, port: MessagePort) {
  const existing = await localSave();
  if (start.kind === "new" && existing !== undefined) throw new Error("Save already exists");
  await loadManifest();
  const [SQL] = await Promise.all([initSqlJs({ locateFile: () => assetUrl("sqlite.wasm") }), loadGround()]);
  const native = new SQL.Database();
  native.run("PRAGMA foreign_keys = ON");
  for (const sql of localShape.statements) native.run(sql);
  const db = browserDatabase(native);
  const accountId = "local";
  const characterId = db.transaction(() => {
    db.query("INSERT INTO accounts VALUES (?, 'local', '')").run(accountId);
    if (start.kind !== "new") return importCaptain(db, start.kind === "resume" ? existing : start.save, accountId);
    const name = captainName(start.name);
    if (!name || !isSuitColours(start.colours)) throw new Error("Invalid character");
    return createCaptain(db, accountId, name, start.colours);
  })();
  const now = () => performance.now();
  const gateway = new Gateway({ db, now, dev: false, shards: shardsFor(),
    createHost: (address, receive) => new InProcessHost(address, address.kind === "SYSTEM" ? system : {
      schema: ZONE_SCHEMA, create: env => new ZoneShard(env),
    }, { db, now, dev: false, autoTick: true }, receive),
  });
  await gateway.ready();
  const name = db.query<{ name: string }, [string]>("SELECT name FROM characters WHERE id = ?").get(characterId)!.name;
  const end = Promise.withResolvers<void>();
  const client = gateway.open({
    send: f => {
      const wire = serverFrame(f.sseq, f.t, f.epoch, f.ops);
      if (typeof wire === "string") port.postMessage(wire);
      else port.postMessage(wire.buffer, [wire.buffer]);
    },
    close: () => end.resolve(),
  }, { accountId, characterId, name, digest: "", expiresAt: Infinity });
  // Import only replaces the old save once this build has actually placed the character.
  if (client.closed || gateway.who()[0]?.state !== "IN") throw new Error("Could not enter world");
  let dirty = false;
  native.updateHook(() => { dirty = true; });
  async function save() {
    dirty = false;
    await localSave(exportCaptain(db, characterId));
  }
  await save();
  postMessage({ ready: characterId });
  const revoked = new Set<string>();
  const tick = setInterval(() => gateway.tick(now(), () => revoked), 1000);
  const autosave = setInterval(() => { if (dirty) void save().catch(end.reject); }, 250);
  port.onmessage = ({ data }) => {
    if (data === null) end.resolve();
    else gateway.message(client, data);
  };
  try { await end.promise; }
  finally {
    clearInterval(tick);
    clearInterval(autosave);
    gateway.close(client);
    await gateway.stop();
    await save();
    native.close();
  }
}

self.onmessage = ({ data, ports }) => {
  void navigator.locks.request("frontier-captain", { ifAvailable: true }, async lock => {
    if (!lock) return postMessage({ busy: true });
    await play(data, ports[0]!);
    postMessage({ stopped: true });
  }).catch(error => {
    console.error("Offline world:", error);
    postMessage({ failed: true });
  });
};
