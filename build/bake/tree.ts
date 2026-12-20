// Builds a room's bake's tree (build/bake/unit.ts) off the main thread, so the main thread lays out the room's charts
// while it is built: the scene's corners in, the BVH (src/engine/bvh.ts) out.
/// <reference lib="webworker" />
import { buildBvh } from "../../src/engine/bvh";

declare const self: Worker;

self.onmessage = (event: MessageEvent<Float32Array>) => {
  self.postMessage(buildBvh(event.data));
};
