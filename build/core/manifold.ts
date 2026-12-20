// Fresh builds own one manifold-3d instance per pack; the art worker shares one warm instance across scoped requests.
import Module from "manifold-3d";
import type { CrossSection, Manifold, ManifoldToplevel } from "manifold-3d";
import { creaseNormals, type MeshData } from "./mesh";

const wasm = await Module();
wasm.setup();

type Native = Manifold | CrossSection;
const scopes: Set<Native>[] = [];
const track = (value: unknown): void => {
  const scope = scopes[scopes.length - 1];
  if (!scope) return;
  if (Array.isArray(value)) { for (const item of value) track(item); return; }
  if (value instanceof wasm.Manifold || value instanceof wasm.CrossSection) scope.add(value);
};

// Follow the library's registry-cleanup pattern, including constructors and private method results so chained
// transforms and centered extrusions are owned too. Each instance is deduplicated; explicit caller deletes are safe.
const instrumented = new Set<object>();
for (const name of ["Manifold", "CrossSection"] as const) {
  const ctor = wasm[name];
  // setup() exposes a JS factory whose prototype inherits the actual Embind instance prototype.
  // Returned native objects use that parent directly, so instrument it rather than the empty factory prototype.
  const targets = [ctor];
  for (let prototype = Object.getPrototypeOf(ctor.prototype); prototype && prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype))
    targets.push(prototype);
  for (const target of targets) {
    if (instrumented.has(target)) continue;
    instrumented.add(target);
    for (const key of Object.getOwnPropertyNames(target)) {
      if (key === "constructor" || key === "delete") continue;
      const original = Object.getOwnPropertyDescriptor(target, key)?.value;
      if (typeof original !== "function") continue;
      Reflect.set(target, key, function(this: unknown, ...args: unknown[]) {
        const result = Reflect.apply(original, this, args);
        track(result);
        return result;
      });
    }
  }
  Reflect.set(wasm, name, new Proxy(ctor, {
    construct(target, args) { const result = Reflect.construct(target, args); track(result); return result; },
    apply(target, receiver, args) { const result = Reflect.apply(target, receiver, args); track(result); return result; },
  }));
}

/** Synchronous JS-output boundary: no native handle created inside may escape. Borrowed outside handles stay alive. */
export function withManifoldScope<T>(build: () => T): T {
  const owned = new Set<Native>();
  scopes.push(owned);
  let trapped = false;
  try {
    return build();
  } catch (error) {
    trapped = error instanceof WebAssembly.RuntimeError;
    throw error;
  } finally {
    scopes.pop();
    // A trap can poison the allocator: only the worker's exit may release that heap safely.
    if (!trapped) for (const native of owned)
      if (!Reflect.apply(Reflect.get(native, "isDeleted"), native, [])) native.delete();
  }
}

export function manifold(): ManifoldToplevel {
  return wasm;
}

/** Copies a caller-owned solid to JS mesh data; art requests scope its handle, and process exit releases the WASM heap. */
export function toMesh(m: Manifold, creaseDegrees = 30): MeshData {
  const status = m.status();
  if (status !== "NoError") throw new Error(`Invalid manifold: ${status}`);
  if (m.isEmpty()) throw new Error("Empty manifold");
  const mesh = m.getMesh();
  const stride = mesh.numProp;
  const count = mesh.vertProperties.length / stride;
  const positions = new Float32Array(count * 3);
  for (let v = 0; v < count; v++)
    for (let c = 0; c < 3; c++) positions[v * 3 + c] = mesh.vertProperties[v * stride + c]!;
  return creaseNormals({ positions, normals: new Float32Array(count * 3), indices: new Uint32Array(mesh.triVerts) }, creaseDegrees);
}
