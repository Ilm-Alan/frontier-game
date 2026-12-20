// A feedback report's diagnostics: what they carry, and that no password, session secret or token gets into them.
import { describe, expect, test } from "bun:test";
import { ClientLog, diagnostics, type DiagnosticsSources } from "../../src/client/diagnostics";
import { defaultSettings } from "../../src/client/input/settings";
import { scrubSecrets } from "../../src/shared/feedback";

/** A session secret as the gateway makes them: 32 random bytes, base64url. */
const SECRET = Buffer.from(Uint8Array.from({ length: 32 }, (_, i) => i)).toString("base64url");

function sources(log: readonly string[]): DiagnosticsSources {
  return {
    now: new Date("2026-10-09T12:00:00Z"), bundle: "http://localhost:3000/main.850f16e3.js", userAgent: "Chrome/141",
    renderer: { shadowSettings: { shadowDetail: "HIGH" } }, adapter: "apple metal-3 Apple M3", window: [1440, 900], canvas: [1800, 1125],
    devicePixelRatio: 2, density: 2, uiScale: 1, settings: defaultSettings(), frames: { fps: 60, frameMs: 16.7, worstMs: 22 },
    session: {
      characterId: "c1", name: "Ada", level: 3, shard: "ZONE:FARADAY_STATION", scene: "ZONE", frameId: "FARADAY", room: "ARRIVALS",
      position: [1, 0, 2], facing: 0.5, camera: { eye: [1, 4, -5], forward: [0, -0.3, 0.95], yaw: 3.6, pitch: -21, fovY: 1.1 },
      target: null, partySize: 1,
    },
    connection: { status: "CONNECTED", rttMs: 12 }, log,
  };
}

describe("feedback diagnostics", () => {
  test("secrets are blanked from a line, the rest left readable", () => {
    expect(scrubSecrets("login failed password=hunter2 for ada")).toBe("login failed password=[redacted] for ada");
    expect(scrubSecrets('{"token":"abc.def","name":"Ada"}')).toBe('{"token":"[redacted]","name":"Ada"}');
    expect(scrubSecrets(`Cookie: frontier_local_session=${SECRET}`)).not.toContain(SECRET);
    expect(scrubSecrets(`resumed ${SECRET}`)).toBe("resumed [redacted]");
    expect(scrubSecrets("[engine] GPU device lost: session expired at 12:00")).toBe("[engine] GPU device lost: session expired at 12:00");
  });

  test("a report carries the client's log with no secret in it, names its build and leaves out the key bindings", () => {
    const log = new ClientLog();
    log.push("warn", [`retry with session=${SECRET}`]);
    log.push("error", ["password: hunter2"]);
    const sent = diagnostics(sources(log.recent()));
    expect(sent.log).toHaveLength(2);
    const text = JSON.stringify(sent);
    for (const secret of [SECRET, "hunter2"]) expect(text).not.toContain(secret);
    // The key bindings are settings too, but not what a report needs.
    expect(Object.keys(sent.settings)).not.toContain("bindings");
    expect(sent.build).toBe("850f16e3");
    expect(diagnostics({ ...sources([]), bundle: "http://localhost:3000/main.js" }).build).toBe("dev");
  });
});
