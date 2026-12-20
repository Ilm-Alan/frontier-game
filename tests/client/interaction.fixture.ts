import { mountHud } from "../../src/client/hud";
import { createGroundScene } from "../../src/client/scenes/ground";
import { Replica } from "../../src/client/net/replica";
import { defaultSettings } from "../../src/client/input/settings";
import { Mouselook } from "../../src/client/input/mouselook";
import { CONTENT } from "../../src/shared/content";
import { motionAt, yawQuat } from "../../src/shared/protocol";
import { cabinOf } from "../../src/shared/space";

/** Mouselook with the pointer lock answered at once (or never asked): what a scene is handed. */
const mouselook = (locked = false) => {
  const look = new Mouselook({ request() {}, exit() {} }, { now: () => 0, activation: () => true, refused() {} });
  if (locked) { look.toggle(); look.locked(); }
  return look;
};
const interactionFixture = { mountHud, createGroundScene, Replica, CONTENT, motionAt, yawQuat, defaultSettings, cabinOf, mouselook };
declare global { interface Window { interactionFixture: typeof interactionFixture } }
window.interactionFixture = interactionFixture;
