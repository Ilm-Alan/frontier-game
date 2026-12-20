// A shot request: the CLI's arguments parsed into what the daemon renders, where it writes it, which queue lane it
// waits in and which requests are the same shot. Pure: no files, no Chrome.
import { parseArgs } from "node:util";
import { parseCamera, parseViewportCamera } from "./camera";
import { CAPTAIN_NAME, captainName } from "../../src/shared/captain-name";

import { DEFAULT_SHADOW_SETTINGS, isShadowDetail, SHADOW_DETAILS, type ShadowSettings } from "../../src/engine/quality";

export type SubjectSpec =
  | { kind: "asset"; pack: string; root: string | null }
  | { kind: "room"; room: string }
  | { kind: "space"; name: string };

/** What a subject page draws: a shot's subject, or (for the review's Materials tab, never a shot target) a paint recipe (src/shared/recipes.ts) on a sphere, a cube, a wall panel and a floor tile, painted as `family`. */
export type PageSubject = SubjectSpec | { kind: "recipe"; recipe: string; family: string | null };

export type Target =
  | SubjectSpec
  /** A TypeScript entry bundled into a blank page, with its query string. */
  | { kind: "page"; entry: string; query: string }
  /** A path on a running server (`--port`). */
  | { kind: "url"; path: string }
  /**
   * A staged game state on the play server, or on `--port`: a scenario of the registry,
   * or of a one-off file under .generated/scratch/ (`file`, as given: repo-relative or absolute), whose `SCENARIOS` export
   * holds it; null names the file's only one.
   */
  | { kind: "game"; file: null; scenario: string }
  | { kind: "game"; file: string; scenario: string | null };

export interface ShotRequest extends ShadowSettings {
  target: Target;
  /** A view index or name, or "all". */
  view: string;
  width: number;
  height: number;
  dpr: number;
  /** Milliseconds to settle a changed view, or to wait after a page: target says it is ready; null: the daemon's default (none). */
  settleMs: number | null;
  /**
   * Subjects only: draw exactly this many frames after a fresh cut, on a fixed 60 Hz clock, each frame waited for, so a
   * still is the same pixels every run (the diffs that prove a change kept the look).
   */
  frames: number | null;
  /** Absolute output directory or path relative to SCRATCH_DIR; null: SCRATCH_DIR/shots/<slug>. */
  out: string | null;
  /** The server's port, for url: and game: targets; null: a game: draws on the play server (tools/lib/config.ts PLAY_PORT). */
  port: number | null;
  /** Subject options (colours, pose, look, room) and page options (eval). */
  options: Record<string, string>;
  /** CLI image-space framing against a reference; never stretches the subject. */
  fit?: string;
  /**
   * Wait for a build that includes the edits made before the request. Without it a rebuild that takes
   * longer than a few seconds goes on behind the shot, which shows the last good result and says so (STALE).
   */
  fresh: boolean;
}

/**
 * Options that change what a subject draws: part of its page's identity. `light` is an exact comma list of diagnostic
 * space-light ingredients, or `off`; omission uses the player default (src/engine/space-light.ts). `backend` is set only
 * to `webgl2` (`BACKENDS`): the renderer the public runtime falls back to; omitted, the page draws on WebGPU.
 */
const SUBJECT_OPTIONS = ["colours", "creation", "pose", "act", "look", "room", "weapon", "aim", "turn", "distance", "at", "resolution", "light", "debug", "camera", "eye", "target", "fov", "silhouette", "gpu", "backend", "unlit"] as const;
/** The game's renderers, by `--backend` name; WebGPU is every shot's default. */
const BACKENDS = ["webgpu", "webgl2"] as const;

export interface PageSpec { subject: PageSubject; options: Record<string, string> }

export interface ShowRequest extends ShadowSettings { view: number; settleMs: number | null; frames: number | null }
/** Options run in the page before its still (init, login, throttle and settings are game-only). */
const PAGE_OPTIONS = ["eval", "settings", "init", "login", "throttle"] as const;

const USAGE = `Usage: bun run shot <target> [--view N|name|all] [--size WxH] [--dpr N] [--settle ms] [--frames N] [--shadow-detail LOW|HIGH]
                     [--out dir] [--json] [--fresh] [--port N] [--colours P,T|14 slots] [--creation] [--pose clip@s] [--look ROOM|SPACE|CABIN]
                     [--room ROOM_ID] [--at x,z] [--weapon WEAPON_TYPE] [--aim yaw,pitch] [--act ACTION] [--turn degrees@seconds] [--distance metres] [--light SWITCH,..] [--debug 0..8] [--eval js] [--resolution percent|native] [--settings JSON] [--unlit]
                     [--camera yaw,pitch[,fovDeg][,distance] | --eye x,y,z --target x,y,z [--fov deg]] [--silhouette] [--fit reference.png] [--gpu full|decoded|baseline|baseline-timed] [--backend webgpu|webgl2]
                     [--init pre-navigationJS] [--login captainName] [--throttle positiveMbit/s] (game: only)
       bun run shot --list | --status | --stop
Targets: asset:<packId>[:<root>]  room:<ROOM_ID>  space:<name>  page:<entry.ts>[?query]  url:<path>  game:<scenario>  game:<.generated/scratch/file.ts>[:<scenario>]
Viewport: --eye/--target are exact model-frame metres, --fov is vertical degrees; supports --look/--room, no fitting.
Unlit: --unlit draws a room's pack alone in the studio without its bake (room:<ROOM_ID> or asset:<room pack>): built on its own in seconds, its geometry current while its bake is out of date.`;

export function parseTarget(raw: string): Target {
  const colon = raw.indexOf(":");
  const kind = colon < 0 ? raw : raw.slice(0, colon), rest = colon < 0 ? "" : raw.slice(colon + 1);
  if (!rest) throw new Error(`Target "${raw}" names no ${kind || "kind"}.\n${USAGE}`);
  switch (kind) {
    case "asset": {
      // A root may itself hold colons (contact:MARA_ELLIS, gear:VEST): only the first separates pack from root.
      const split = rest.indexOf(":");
      return split < 0 ? { kind, pack: rest, root: null } : { kind, pack: rest.slice(0, split), root: rest.slice(split + 1) };
    }
    case "room": return { kind, room: rest };
    case "space": return { kind, name: rest };
    case "page": {
      const query = rest.indexOf("?");
      return query < 0 ? { kind, entry: rest, query: "" } : { kind, entry: rest.slice(0, query), query: rest.slice(query + 1) };
    }
    case "url": return { kind, path: rest.startsWith("/") ? rest : `/${rest}` };
    case "game": {
      // A scratch file's scenarios: the path ends at its `.ts`, the scenario after the colon that follows.
      const file = /^(.+\.ts)(?::(.+))?$/.exec(rest);
      return file ? { kind, file: file[1]!, scenario: file[2] ?? null } : { kind, file: null, scenario: rest };
    }
    default: throw new Error(`Unknown target kind "${kind}".\n${USAGE}`);
  }
}

export type CliCommand =
  | { kind: "shot"; request: ShotRequest; json: boolean }
  | { kind: "list"; json: boolean } | { kind: "status"; json: boolean } | { kind: "stop"; json: boolean };

export function parseCommand(argv: readonly string[]): CliCommand {
  const args = [...argv];
  for (let i = 0; i < args.length - 1; i++) if (["--camera", "--eye", "--target", "--fov"].includes(args[i]!) && /^-(?:\d|\.)/.test(args[i + 1]!))
    args.splice(i, 2, `${args[i]}=${args[i + 1]}`);
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, strict: true,
    options: {
      view: { type: "string" }, size: { type: "string" }, dpr: { type: "string" }, settle: { type: "string" }, frames: { type: "string" },
      "shadow-detail": { type: "string" }, out: { type: "string" }, json: { type: "boolean" }, fresh: { type: "boolean" }, port: { type: "string" },
      list: { type: "boolean" }, status: { type: "boolean" }, stop: { type: "boolean" },
      colours: { type: "string" }, pose: { type: "string" }, look: { type: "string" }, at: { type: "string" },
      creation: { type: "boolean" },
      room: { type: "string" }, weapon: { type: "string" }, aim: { type: "string" }, act: { type: "string" }, turn: { type: "string" }, distance: { type: "string" }, eval: { type: "string" },
      light: { type: "string" }, gpu: { type: "string" }, backend: { type: "string" },
      debug: { type: "string" },
      camera: { type: "string" }, eye: { type: "string" }, target: { type: "string" }, fov: { type: "string" }, silhouette: { type: "boolean" }, fit: { type: "string" }, unlit: { type: "boolean" },
      resolution: { type: "string" }, settings: { type: "string" },
      init: { type: "string" }, login: { type: "string" }, throttle: { type: "string" },
    },
  });
  const json = values.json ?? false;
  if (values.list) return { kind: "list", json };
  if (values.status) return { kind: "status", json };
  if (values.stop) return { kind: "stop", json };
  if (positionals.length !== 1) throw new Error(USAGE);
  const target = parseTarget(positionals[0]!);
  const [width, height] = (values.size ?? "1920x1080").split("x").map(Number);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width! < 16 || height! < 16 || width! > 7680 || height! > 4320)
    throw new Error(`--size ${values.size}: expected WxH, e.g. 1920x1080`);
  const dpr = Number(values.dpr ?? 1);
  if (!(dpr > 0 && dpr <= 4)) throw new Error(`--dpr ${values.dpr}: expected a number in (0, 4]`);
  const settleMs = values.settle === undefined ? null : Number(values.settle);
  if (settleMs !== null && !(settleMs >= 0 && settleMs <= 120_000)) throw new Error(`--settle ${values.settle}: expected milliseconds, 0..120000`);
  const frames = values.frames === undefined ? null : Number(values.frames);
  if (frames !== null && !(Number.isInteger(frames) && frames >= 1 && frames <= 2000)) throw new Error(`--frames ${values.frames}: expected 1..2000`);
  if (frames !== null && !isSubject(target)) throw new Error("--frames: only subject targets (asset:, room:, space:) draw on a fixed clock");
  const shadowDetail = (values["shadow-detail"] ?? DEFAULT_SHADOW_SETTINGS.shadowDetail).toUpperCase();
  if (!isShadowDetail(shadowDetail)) throw new Error(`--shadow-detail ${values["shadow-detail"]}: expected ${SHADOW_DETAILS.join(", ")}`);
  if (values.gpu !== undefined && !["full", "decoded", "baseline", "baseline-timed"].includes(values.gpu))
    throw new Error("--gpu expects full, decoded, baseline or baseline-timed");
  if (values.backend !== undefined) {
    if (!(BACKENDS as readonly string[]).includes(values.backend)) throw new Error(`--backend ${values.backend}: expected ${BACKENDS.join(" or ")}`);
    if (values.backend === "webgpu") delete values.backend;
    else {
      if (!isSubject(target) && target.kind !== "game")
        throw new Error(`--backend webgl2: ${target.kind}: targets choose their own renderer; game:, asset:, room: and space: targets take it`);
      const webgpuOnly = (["gpu", "light", "debug", "silhouette", "fit"] as const).filter(name => values[name] !== undefined);
      if (webgpuOnly.length) throw new Error(`--backend webgl2: ${webgpuOnly.map(name => `--${name}`).join(", ")} ${webgpuOnly.length > 1 ? "are" : "is"} WebGPU's alone`);
    }
  }
  const port = values.port === undefined ? null : Number(values.port);
  if (port !== null && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error(`--port ${values.port}: expected a port number`);
  if (target.kind === "url" && port === null) throw new Error("url: targets need --port <the running server's port>");
  if (values.resolution !== undefined && ((!isSubject(target) && target.kind !== "game") || (values.resolution !== "native" &&
    !(Number(values.resolution) >= Math.min(50, dpr * 100) && Number(values.resolution) <= dpr * 100))))
    throw new Error(`--resolution ${values.resolution}: subjects and game: targets take a percent from 50 to ${dpr * 100}, or native`);
  if (values.settings !== undefined) {
    if (target.kind !== "game") throw new Error("--settings: only game: targets take stored settings");
    // Stored settings carry the captured tree's own resolution, in its own meaning.
    if (values.resolution !== undefined) throw new Error("--settings: carries its own resolution; drop --resolution");
    const settings: unknown = JSON.parse(values.settings);
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("--settings: expected a JSON object");
  }
  for (const name of ["init", "login", "throttle"] as const)
    if (values[name] !== undefined && target.kind !== "game") throw new Error(`--${name}: only game: targets take it`);
  if (values.login !== undefined) {
    const name = captainName(values.login);
    if (name === null) throw new Error(`--login: expected a valid captain name, one word of ${CAPTAIN_NAME.min}–${CAPTAIN_NAME.max} letters`);
    values.login = name;
  }
  if (values.throttle !== undefined) {
    const throughput = Number(values.throttle) * 125_000;
    if (!(Number.isFinite(throughput) && throughput > 0))
      throw new Error(`--throttle ${values.throttle}: expected positive finite Mbit/s`);
  }
  if (values.light !== undefined && !isSubject(target))
    throw new Error(`--light: only subject targets take it; a game: page sets its switches with --eval "Object.assign(frontierEngine.spaceLight, { bounce: true })"`);
  if (values.debug !== undefined && (!isSubject(target) || !/^[0-8]$/.test(values.debug)))
    throw new Error("--debug: subjects take a lighting view 0..8; game: pages set frontierEngine.debugView with --eval");
  if (values.eye !== undefined || values.target !== undefined || values.fov !== undefined) {
    if (values.camera !== undefined) throw new Error("--camera and --eye/--target/--fov are mutually exclusive");
    if (target.kind !== "asset") throw new Error("--eye/--target/--fov require an asset: target");
    parseViewportCamera({ eye: values.eye, target: values.target, fov: values.fov });
    if (values.room !== undefined && target.kind === "asset" &&
      (target.pack.startsWith("room-") || target.pack === "ship" && (target.root?.startsWith("home:") || target.root?.startsWith("interior:"))))
      throw new Error("--room cannot relocate a room or an aboard interior: its geometry and baked lighting already use their authored world frame; use --look to override its look");
  }
  if (values.camera !== undefined || values.silhouette || values.fit !== undefined) {
    if (!isStudioTarget(target, values)) throw new Error("--camera, --silhouette and --fit require a studio asset: target without --room/--look");
    if (values.camera !== undefined) parseCamera(values.camera);
  }
  if (values.unlit) {
    if (!(target.kind === "room" || target.kind === "asset" && target.pack.startsWith("room-") && target.root === null))
      throw new Error("--unlit: draws a room alone; give room:<ROOM_ID> or asset:<room pack>");
    if (values.look !== undefined || values.room !== undefined) throw new Error("--unlit: stands the room in the studio; drop --look/--room");
  }
  const options: Record<string, string> = {};
  for (const name of [...SUBJECT_OPTIONS, ...PAGE_OPTIONS]) if (values[name] !== undefined) options[name] = String(values[name]);
  return {
    kind: "shot", json,
    request: {
      target, view: values.view ?? "0", width: width!, height: height!, dpr, settleMs, frames, shadowDetail, out: values.out ?? null, port, options,
      fresh: values.fresh ?? false, ...(values.fit ? { fit: values.fit } : {}),
    },
  };
}

/** Sets the device mode before navigation starts any application code, preserving queries and fragments. */
export function gpuUrl(url: string, options: Readonly<Record<string, string>>): string {
  if (options.gpu === undefined) return url;
  const target = new URL(url);
  target.searchParams.set("gpu", options.gpu);
  return target.href;
}

export function isStudioTarget(target: Target, options: Readonly<Record<string, unknown>>): boolean {
  return target.kind === "asset" &&
    !target.pack.startsWith("room-") && !target.root?.startsWith("home:") && !target.root?.startsWith("interior:") &&
    options.room === undefined && options.look === undefined;
}

export function targetText(target: Target): string {
  switch (target.kind) {
    case "asset": return `asset:${target.pack}${target.root === null ? "" : `:${target.root}`}`;
    case "room": return `room:${target.room}`;
    case "space": return `space:${target.name}`;
    case "page": return `page:${target.entry}${target.query ? `?${target.query}` : ""}`;
    case "url": return `url:${target.path}`;
    case "game": return `game:${target.file === null ? target.scenario : `${target.file}${target.scenario === null ? "" : `:${target.scenario}`}`}`;
  }
}

export const isSubject = (target: Target): target is SubjectSpec =>
  target.kind === "asset" || target.kind === "room" || target.kind === "space";

/** Sorted `k=v` pairs of the options that change the drawing. */
function optionText(options: Readonly<Record<string, string>>, names: readonly string[]): string {
  return names.filter(name => options[name] !== undefined).map(name => `${name}=${options[name]}`).join("&");
}

/**
 * The queue lane a request waits in. A subject's page draws one subject at one size (its views are framed for its
 * aspect), so both name the lane; shadows change live. A url: page and a game: are one per server (a game shot logs in
 * a character of its own, but two pages on one server see each other's characters and whatever staging changed).
 */
export function laneOf(request: ShotRequest): string {
  const { target } = request;
  if (isSubject(target))
    return `${targetText(target)}|${request.width}x${request.height}@${request.dpr}|${optionText(request.options, SUBJECT_OPTIONS)}`;
  if (target.kind === "page") return `page:${target.entry}|${request.width}x${request.height}@${request.dpr}`;
  return `server:${request.port ?? "play"}`;
}

/** Device and cold-load options need separate pages; games on one server still share their queue lane. */
export function pageLaneOf(request: ShotRequest): string {
  const cold = ["init", "login", "throttle"].filter(name => request.options[name] !== undefined).map(name => [name, request.options[name]]);
  return `${laneOf(request)}|gpu=${request.options.gpu ?? "full"}${cold.length ? `|${JSON.stringify(cold)}` : ""}`;
}

/**
 * Whether a shot's page draws the station or a game, most of the GPU (the daemon admits only a few at once): a room, a
 * space still, anything stood in a room (a room's own pack, `--room`, a sheet under `--look`), and every page:, url:
 * and game: target. A pack or a sheet in the studio draws little.
 */
export function stationSized({ target, options }: Pick<ShotRequest, "target" | "options">): boolean {
  if (target.kind === "asset") return target.pack.startsWith("room-") || options.room !== undefined;
  return true;
}

export function standsStation(target: SubjectSpec, options: Readonly<Record<string, string>>): boolean {
  if (options.unlit !== undefined) return false;
  if (target.kind === "room" || options.room !== undefined) return true;
  return target.kind === "asset" && target.pack.startsWith("room-") && target.root === null;
}

/** Requests with the same key are the same shot: one queued render answers them all. */
export function shotKey(request: ShotRequest): string {
  const { out: _out, ...rest } = request;
  return JSON.stringify(rest);
}

/** A file-name-safe slug of a target and the settings that differ from the defaults. */
export function slugOf(request: ShotRequest): string {
  const base = targetText(request.target).replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "");
  const extras: string[] = [];
  if (request.width !== 1920 || request.height !== 1080) extras.push(`${request.width}x${request.height}`);
  if (request.dpr !== 1) extras.push(`dpr${request.dpr}`);
  if (request.shadowDetail !== DEFAULT_SHADOW_SETTINGS.shadowDetail) extras.push(request.shadowDetail);
  const options = optionText(request.options, [...SUBJECT_OPTIONS, ...PAGE_OPTIONS]);
  if (options) extras.push(Bun.hash(options).toString(36).slice(0, 8));
  return [base, ...extras].join("@");
}

/** Which of `views` a request takes: every one for "all", else one by index or name. */
export function pickViews(request: Pick<ShotRequest, "view">, views: readonly string[]): number[] {
  if (views.length === 0) throw new Error("The subject has no views");
  if (request.view === "all") return views.map((_, i) => i);
  const index = /^\d+$/.test(request.view) ? Number(request.view) : views.indexOf(request.view);
  if (index < 0 || index >= views.length) throw new Error(`No view "${request.view}"; views: ${views.map((name, i) => `${i} ${name}`).join(", ")}`);
  return [index];
}
