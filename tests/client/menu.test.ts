import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createMenu } from "../../src/client/view/menu";
import type { SceneRenderer } from "../../src/engine/scene";
import type { Actors } from "../../src/client/view/actors";
import { SOL_SKY } from "../../src/shared/space";
import type { ViewContext } from "../../src/client/view/context";

describe("front door sky maps", () => {
  const saved = { innerWidth: globalThis.innerWidth, innerHeight: globalThis.innerHeight };
  beforeEach(() => Object.assign(globalThis, { innerWidth: 1280, innerHeight: 720 }));
  afterEach(() => Object.assign(globalThis, saved));

  function frontDoor() {
    const drawn = Promise.withResolvers<void>(), refined = Promise.withResolvers<void>();
    const events: string[] = [];
    const renderer = {
      world: {
        addPack: () => ({ roots: new Map<string, unknown[]>([["pad", []], ["PORTRAIT_KEY", [{}]], ["PORTRAIT_FILL", [{}]]]) }),
        addInstance: () => ({ world: new Float32Array(16) }), setVisible() {}, touch() {},
      },
      render: () => events.push("render"),
      finished: () => { events.push("finished"); return drawn.promise; },
      texturesReady: (scope?: string) => { events.push(`textures:${scope}`); return refined.promise; },
    } as unknown as SceneRenderer;
    // Sign-in draws without waiting for either the creation actor or the full Earth maps.
    const menu = createMenu({ renderer } as ViewContext, {
      size: () => ({ width: 1280, height: 720, scale: 1 }),
      setCamera() {},
    }, new Promise<Actors>(() => {}));
    return { menu, events, drawn, refined };
  }

  test("requests Earth's refinement once, after its first frame, without holding later frames", async () => {
    const { menu, events, drawn, refined } = frontDoor();
    expect(events).toEqual([]);
    menu.render(0);
    menu.render(16);
    expect(events).toEqual(["render", "finished", "render"]);
    drawn.resolve();
    await drawn.promise;
    expect(events).toEqual(["render", "finished", "render", "textures:refine"]);
    menu.render(32);
    menu.render(48);
    expect(events.slice(-2)).toEqual(["render", "render"]);
    refined.resolve();
    await refined.promise;
    menu.render(64);
    expect(events.filter(event => event.startsWith("textures:"))).toEqual(["textures:refine"]);
  });
});

test("the front door's sky has the Earth it frames", () => {
  expect(SOL_SKY.bodies.filter(body => body.kind === "EARTH")).toHaveLength(1);
});
