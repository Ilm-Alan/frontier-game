import "./auto-attack.fixture";
import { defaultBindings, onBindingsChange, rebind, refreshKeyHints, setBindings } from "../../src/client/input/bindings";

// The game shell re-reads every static hint on a change; this page has no shell.
onBindingsChange(() => refreshKeyHints());
Object.assign(window, { rebindInteract: (code: string) => setBindings(rebind(defaultBindings(), "interact", 0, code).bindings) });
