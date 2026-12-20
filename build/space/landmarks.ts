import type { AssetDocument, Part } from "../core/mesh";
import { checkRootPlanes } from "../core/coplanar";
import { drawingLodDocuments } from "../core/drawing-lod";
import { landmarkKit } from "./landmarks/kit";
import { LANDMARK_GENERATORS } from "./landmarks/registry";
import type { LandmarkDefinition } from "./landmarks/types";

export function generateLandmarks(): AssetDocument[] {
  const kit = landmarkKit();
  const documents = Object.entries(LANDMARK_GENERATORS).map(([root, landmark]): AssetDocument => ({
    id: "space-landmarks", root, anchors: [], parts: landmark.generate(kit),
  }));
  const all = [...documents, ...documents.flatMap(document => drawingLodDocuments(document).slice(1))];
  checkRootPlanes("generateLandmarks", all);
  return all;
}

/** The landmarks' moving parts for the motion pack (build/space/motion.ts), each left out of its landmark's root. */
export function landmarkMovers(): { id: string; parts: Part[] }[] {
  const kit = landmarkKit(), landmarks: LandmarkDefinition[] = Object.values(LANDMARK_GENERATORS);
  return landmarks.flatMap(landmark => landmark.movers?.(kit) ?? []);
}
