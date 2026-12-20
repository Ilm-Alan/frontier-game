import "../../src/client/style.css";
import "../../src/client/hud/hud.css";
import { applyUiScale } from "../../src/client/input/settings";
applyUiScale();
addEventListener("resize", applyUiScale);
export { createFlightHud } from "../../src/client/space/hud";
export { defaultBindings, rebind, refreshKeyHints, setBindings } from "../../src/client/input/bindings";
export { TransporterPanel } from "../../src/client/hud/transporter";
