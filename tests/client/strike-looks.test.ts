import { expect, test } from "bun:test";
import { TELEGRAPH_VERBS, telegraphVerb, type StrikeLook } from "../../src/shared/enemy-verbs";
import type { TelegraphShape } from "../../src/shared/content";
import { effectsBrowser, loadedEffects } from "../harness/effects";

// What a telegraphed strike shows comes from the verb's registry look and the shape's kind: every verb (and one the
// registry does not hold: a player's area ability) crossed with every shape kind.
const SHAPES: readonly TelegraphShape[] = [
  { kind: "LINE", length: 12, width: 2 }, { kind: "CONE", radius: 6, arcDegrees: 90 }, { kind: "CIRCLE", radius: 5 },
];

/** The effects a strike plays, by look and shape kind, written out beside the code that picks them. */
function expected(look: StrikeLook | undefined, shape: TelegraphShape): string[] {
  if (look === "flare") return ["impactCrit"];
  if (look === "lash" && shape.kind === "LINE") return ["lightning"];
  if (look === "shot") return ["muzzle", ...Array<string>(shape.kind === "CONE" ? 5 : 1).fill("tracer")];
  if (look === "blast") return ["rocket", "explosion", ...Array<string>(shape.kind === "CIRCLE" ? 4 : 0).fill("explosion")];
  if (look === "lunge" && shape.kind === "LINE") return ["lungeDust"];
  if (look === "slam") return ["lungeDust"];
  if (shape.kind === "CIRCLE") return Array<string>(7).fill("lungeDust");
  if (shape.kind === "LINE") return ["waterJet"];
  return ["sawArc"];
}

test("every verb and shape kind plays the strike its registry look names", async () => {
  const restore = await effectsBrowser();
  try {
    const fx = await loadedEffects({
      target: [5, 1, 0],
      actors: {
        anchor(_id, _name, out) { out[0] = 0; out[1] = 1; out[2] = 0; return true; },
        yaw: () => 0, size: () => false, entity: () => ({ id: "machine" } as never), form() {},
      },
    });
    const verbs = [...TELEGRAPH_VERBS, "PLAYER_AREA"];
    let n = 0;
    for (const verb of verbs) for (const shape of SHAPES) {
      const before = fx.trace().length;
      fx.attack("machine", { actionId: `${verb}:${n++}`, abilityId: verb, shape: { ...shape, origin: [0, 0, 0], yaw: 0 } } as never);
      const played: string[] = fx.trace().slice(before).map(trace => trace.id);
      expect(played, `${verb} on a ${shape.kind}`).toEqual(expected(telegraphVerb(verb)?.look, shape));
    }
  } finally {
    restore();
  }
});
