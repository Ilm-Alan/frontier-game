// The flight sandbox's tuning panel (the Flight panel mounts it): a slider per flight stat (FLIGHT_TUNING),
// applied live to every ship in the system shard through `system.tuning`, which pushes the new numbers to the pilots'
// clients (`flight_tuning`) so prediction flies the same ship.
import { FLIGHT_KEYS, FLIGHT_TUNING, type FlightStats } from "../../shared/flight";
import type { FlightKey } from "../../shared/content/types";
import { MOUSELOOK } from "../space/mouselook";
import type { CollisionOverlayOptions, CollisionOverlayState } from "../space/collision-overlay";
import "../space/space.css";

type Dev = (op: string, args: unknown) => Promise<unknown>;
interface TuningResult { tuning: FlightStats | null; overrides: Partial<FlightStats> }

/** Mounts the panel into `host`; returns its dispose. */
export function mountFlightTuning(host: HTMLElement, dev: Dev, collisions: (options?: CollisionOverlayOptions) => CollisionOverlayState | undefined): () => void {
  const root = document.createElement("div");
  root.className = "flight-tuning";
  root.innerHTML = "<h4>FLIGHT TUNING</h4>";
  host.append(root);
  const collisionControls = document.createElement("fieldset");
  const collisionTitle = document.createElement("legend");
  collisionTitle.textContent = "Collision inspection (local X-ray)";
  collisionControls.append(collisionTitle);
  const enabled = document.createElement("input"), bounds = document.createElement("input");
  enabled.type = bounds.type = "checkbox";
  enabled.id = "flight-collision-overlay"; bounds.id = "flight-collision-bounds";
  const initial = collisions();
  enabled.checked = initial?.enabled ?? false; bounds.checked = initial?.bounds ?? false;
  function toggle(input: HTMLInputElement, text: string) {
    const label = document.createElement("label");
    label.style.display = "block";
    label.append(input, ` ${text}`);
    collisionControls.append(label);
  }
  toggle(enabled, "Show nearby collision surfaces");
  toggle(bounds, "Show broad-phase bounds (not solid)");
  enabled.addEventListener("change", () => {
    const state = collisions({ enabled: enabled.checked, bounds: bounds.checked });
    enabled.checked = state?.enabled ?? false;
  });
  bounds.addEventListener("change", () => collisions({ bounds: bounds.checked }));
  const legend = document.createElement("small");
  legend.textContent = "Cyan boxes, pink ellipsoids, green spheres, grey orbital exclusion and dashed amber broad bounds. X-ray, including hidden edges; within 1.2 km of camera, at most 256 solids.";
  collisionControls.append(legend);
  root.append(collisionControls);
  // Mouselook's two feel numbers (mouselook.ts), read by the next frame; nothing is saved, the owner copies the values down.
  const look = document.createElement("fieldset");
  const lookTitle = document.createElement("legend");
  lookTitle.textContent = "Mouselook (this session only)";
  look.append(lookTitle);
  const lookSlider = (id: string, label: string, min: number, max: number, step: number, read: () => number, write: (value: number) => void, unit: string) => {
    const row = document.createElement("div");
    row.className = "ft-row";
    const name = document.createElement("label");
    name.textContent = label;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", min: String(min), max: String(max), step: String(step), value: String(read()) });
    const output = document.createElement("output");
    output.value = `${read()} ${unit}`;
    name.htmlFor = input.id = id;
    input.addEventListener("input", () => {
      write(Number(input.value));
      output.value = `${Number(input.value)} ${unit}`;
    });
    row.append(name, input, output);
    look.append(row);
  };
  lookSlider("mouselook-taper", "Taper width", 0.5, 20, 0.5, () => +(MOUSELOOK.taper * 180 / Math.PI).toFixed(1), degrees => { MOUSELOOK.taper = degrees * Math.PI / 180; }, "°");
  lookSlider("mouselook-window", "Speed window", 20, 300, 10, () => Math.round(MOUSELOOK.window * 1000), ms => { MOUSELOOK.window = ms / 1000; }, "ms");
  root.append(look);
  const rows = new Map<FlightKey, { row: HTMLElement; input: HTMLInputElement; output: HTMLOutputElement }>();
  let timer = 0;
  const pending: Partial<Record<FlightKey, number>> = {};

  function show(result: unknown) {
    const { tuning, overrides } = result as TuningResult;
    for (const [key, { row, input, output }] of rows) {
      const value = tuning?.[key];
      if (value === undefined) continue;
      if (document.activeElement !== input) input.value = String(value);
      output.value = `${+value.toFixed(3)} ${FLIGHT_TUNING[key].unit}`;
      row.classList.toggle("changed", overrides[key] !== undefined);
    }
  }
  const fail = (error: unknown) => console.warn("flight tuning:", error instanceof Error ? error.message : error);

  for (const key of FLIGHT_KEYS) {
    const spec = FLIGHT_TUNING[key];
    const row = document.createElement("div");
    row.className = "ft-row";
    const label = document.createElement("label");
    label.textContent = spec.label;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", min: String(spec.min), max: String(spec.max), step: String(spec.step) });
    const output = document.createElement("output");
    label.htmlFor = input.id = `flight-tuning-${key}`;
    input.addEventListener("input", () => {
      pending[key] = Number(input.value);
      output.value = `${+Number(input.value).toFixed(3)} ${spec.unit}`;
      // Coalesce a drag into a few requests a second.
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const patch = { ...pending };
        for (const k of Object.keys(pending) as FlightKey[]) delete pending[k];
        dev("system.tuning", { patch }).then(show, fail);
      }, 80);
    });
    row.append(label, input, output);
    root.append(row);
    rows.set(key, { row, input, output });
  }
  const reset = document.createElement("button");
  reset.className = "btn";
  reset.textContent = "Reset to the hull's numbers";
  reset.addEventListener("click", () => dev("system.tuning", { reset: true }).then(show, fail));
  root.append(reset);
  dev("system.tuning", {}).then(show, fail);

  return () => {
    clearTimeout(timer);
    collisions({ enabled: false });
    root.remove();
  };
}
