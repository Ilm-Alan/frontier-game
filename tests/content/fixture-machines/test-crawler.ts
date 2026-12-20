// A fixture machine model: what a new ground enemy adds beside its content record, a small wheeled body on the CART rig with one
// attack verb (LUNGE) and one auto (JAB). It lives in tests, not build/machines/, so the game never discovers it.
import type { Frame } from "../../../src/client/anim/clip";
import type { MachineClipsOf, MachineGeometryOf } from "../../../build/machines/kit/model";

const RIG = "CART";
const P = "test-crawler";
const REST: Frame = { Chassis: [0, 0, 0], BotTorso: [0, 0, 0], BotHead: [0, 0, 0], $root: [0, 0, 0] };

export const rig = RIG;
export const scale = 1;
export const contacts = [] as const;
export const geometry: MachineGeometryOf = ({ drum, eye, roundedBox }) => ({
    parts: () => [
      { name: "base", bone: "Chassis", paint: "graphite", solid: roundedBox([0.56, 0.2, 0.74], 0.07, [0, 0.3, 0]) },
      { name: "barrel", bone: "BotTorso", paint: "chalk", on: "base", solid: drum(0.27, 0.4, 0.1, [0, 0.55, 0], "y", 12) },
      { name: "head", bone: "BotHead", paint: "chalk", on: "barrel", solid: drum(0.23, 0.26, 0.06, [0, 0.85, 0], "y", 12) },
      ...eye("eye", "BotHead", "head", [0, 0.85, 0.218], 0.08, "z"),
    ],
    anchors: { muzzle: { bone: "ToolFore.R", at: [0.45, 0.6, 0.78] }, head: { bone: "BotHead", at: [0, 1, 0] } },
});
export const clips: MachineClipsOf = ({ defineClip, deaths, ENEMY_SPEED, flinches, kick, loop, plus, ready, release, spin, stagger, swing, TAU, windup }) => {
    const idle = defineClip({ id: `${P}/idle`, rig: RIG, duration: 4, loop: true, ...loop(8, u => plus(REST, { BotTorso: [Math.sin(TAU * u) * 0.01, 0, 0] })) });
    const walk = defineClip({
      id: `${P}/walk`, rig: RIG, duration: 2.7 / ENEMY_SPEED.walk, loop: true, speed: ENEMY_SPEED.walk,
      ...loop(12, u => plus(REST, { Chassis: [0.02, 0, Math.sin(TAU * u) * 0.01] })),
    });
    const WIND: Frame = { BotTorso: [-0.1, 0, 0], $root: [0, 0, -0.05] }, STRIKE: Frame = { BotTorso: [0.12, 0, 0], $root: [0, 0, 0.2] };
    const jab = swing(`${P}/jab`, RIG, "JAB", "ToolFore.R", {
      cock: { BotTorso: [-0.2, 0.2, 0], "ToolFore.R": [-0.6, 0, 0] },
      contact: { BotTorso: [0.2, -0.2, 0], "ToolFore.R": [0.4, 0, 0] },
      through: { BotTorso: [0.3, -0.3, 0], "ToolFore.R": [0.4, 0, 0] },
    });
    return {
      idle,
      forward: [walk],
      ready: ready(`${P}/ready`, RIG, 1.2, { BotTorso: [0.05, 0, 0] }, { BotTorso: [0.04, 0, 0] }),
      windups: { LUNGE: windup(`${P}/lunge`, RIG, REST, WIND, STRIKE) },
      releases: { LUNGE: release(`${P}/lunge-release`, RIG, REST, STRIKE) },
      swings: { JAB: [jab] },
      stagger: stagger(`${P}/stagger`, RIG, { BotTorso: [0, 0, 0.08] }),
      hits: flinches(P, RIG, { front: { BotTorso: [-0.3, 0, 0] }, back: { BotTorso: [0.2, 0, 0] }, left: { BotTorso: [0, 0, 0.3] } }),
      recoil: kick(`${P}/recoil`, RIG, 1 / 6, { BotTorso: [-0.035, 0, 0] }),
      death: deaths(P, RIG, REST, {
        blow: { BotTorso: [-0.06, 0, 0] },
        slump: { root: [0.08, 0, -0.12], BotTorso: [0.28, 0.1, -0.15] },
        impact: { BotHead: [-0.04, 0, 0] },
      }),
      spins: [{ clip: spin(`${P}/wheels`, RIG, { "WheelFront.L": [1, 0, 0], "WheelRear.L": [1, 0, 0], "WheelFront.R": [1, 0, 0], "WheelRear.R": [1, 0, 0] }, 1, 1.3), per: "metre" }],
      aim: { yaw: { BotHead: 1 }, limits: [1.2, 0] },
    };
};
