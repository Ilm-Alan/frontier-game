import type { Manifold } from "manifold-3d";
import { manifold, toMesh } from "../../core/manifold";
import { compose, concat, transform, type MeshData, type Paint, type Part } from "../../core/mesh";
import { chamferedBox } from "../../core/shapes";
import { flat } from "../../core/paint";
import { strut } from "../struts";
import type { Vec3 } from "../../core/types";
import { shipPart } from "../../ship/parts";

export interface LandmarkKit {
  M: typeof Manifold;
  toMesh: typeof toMesh;
  chamferedBox: typeof chamferedBox;
  flat: typeof flat;
  strut: typeof strut;
  shipPart: typeof shipPart;
  compose: typeof compose;
  transform: typeof transform;
  chalk: Paint; dark: Paint; brass: Paint; red: Paint;
  box(p: Vec3, size: Vec3): MeshData;
  part(name: string, meshes: MeshData[], paint: Paint): Part;
}

export function landmarkKit(): LandmarkKit {
  return {
    M: manifold().Manifold, toMesh, chamferedBox, flat, strut, shipPart, compose, transform,
    chalk: flat("chalk", 0.65), dark: flat("slate", 0.25), brass: flat("ochre", 0.65), red: flat("terracotta", 0.55),
    box: (p: Vec3, size: Vec3) => toMesh(chamferedBox(size, Math.min(...size) * 0.12).translate(...p)),
    part: (name: string, meshes: MeshData[], paint: Paint): Part => ({ name, mesh: concat(meshes, name), paint, occludes: true }),
  };
}
