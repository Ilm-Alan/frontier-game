// The renderer's own pipelines and bind group layouts: the cull (one phase, and the camera's early and late), the
// rasterizers (the visibility buffer, both sun maps and the figures' tiles, one a view's draw), the material, contact
// occlusion, lighting and temporal passes, and presentation. Each pass module owns its WGSL and its
// layout; this one compiles them together.
import { cullLayouts, cullModule } from "./cull";
import { figureDrawModule } from "./figure-shadows";
import { gtaoLayout, gtaoModule } from "./gtao";
import { indirectLayout, indirectModule, indirectPaintedModule } from "./indirect";
import { lightingLayout, lightingModule, lightingPaintedModule } from "./lighting";
import { materialLayout, materialModule } from "./material";
import { presentLayout, presentModule } from "./present";
import { compose, shaderModule, type WgslModule } from "./shader";
import { temporalLayout, taaModule } from "./temporal";
import { DRAW, entry, sceneLayouts, type SceneLayouts } from "./view";
import { visibilityModule } from "./visibility";

/** The passes' own layouts beside the scene's; `figureRaster` is the figures' tiles' refs, tiles and triangle IDs. */
export type Layouts = SceneLayouts &
  Record<"cull" | "occlusion" | "material" | "gtao" | "indirect" | "lighting" | "lightingScene" | "taa" | "present" | "figureRaster", GPUBindGroupLayout>;

export interface Pipelines {
  cull: GPUComputePipeline; cullEarly: GPUComputePipeline; cullLate: GPUComputePipeline;
  /** One a view's draw (view.ts DRAW, the glass's aside): whole cover's, then partial cover's; the static map draws its casters whole. */
  visibility: GPURenderPipeline[]; staticShadow: GPURenderPipeline[]; dynamicShadow: GPURenderPipeline[]; figureShadow: GPURenderPipeline[];
  material: GPUComputePipeline; gtao: GPUComputePipeline; indirect: GPUComputePipeline; lighting: GPUComputePipeline;
  indirectPainted: GPUComputePipeline; lightingPainted: GPUComputePipeline;
  /** The temporal resolve, and the plain one in its place when anti-aliasing is off (temporal.ts `plain`). */
  taa: GPUComputePipeline; taaPlain: GPUComputePipeline; present: GPURenderPipeline;
}

export function createLayouts(device: GPUDevice): Layouts {
  const V = GPUShaderStage.VERTEX;
  return {
    ...sceneLayouts(device), ...cullLayouts(device), material: materialLayout(device), gtao: gtaoLayout(device),
    indirect: indirectLayout(device), lighting: lightingLayout(device), taa: temporalLayout(device), present: presentLayout(device),
    // Lighting needs receiver instance metadata, not geometry pools; leave storage slots for its resident sun fields.
    lightingScene: device.createBindGroupLayout({ label: "lighting instances", entries: [entry.buffer(4, "read-only-storage")] }),
    figureRaster: device.createBindGroupLayout({
      label: "figure raster",
      entries: [entry.buffer(0, "read-only-storage", V), entry.buffer(1, "read-only-storage", V), entry.buffer(2, "read-only-storage", V)],
    }),
  };
}

/** Compiles every pipeline; `probes` is the probe volume's sample layout, the lighting pass's group 3; `format` the canvas's. */
export async function createPipelines(device: GPUDevice, L: Layouts, probes: GPUBindGroupLayout, format: GPUTextureFormat): Promise<Pipelines> {
  const pipelineLayout = (...groups: GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts: groups });
  const module = (source: WgslModule) => shaderModule(device, source.name, compose("", [source]));
  const [cull, visibility, material, gtao, indirect, lighting, taa, present, figureDraw, indirectPainted, lightingPainted] = await Promise.all([
    cullModule, visibilityModule, materialModule, gtaoModule, indirectModule, lightingModule, taaModule, presentModule, figureDrawModule, indirectPaintedModule, lightingPaintedModule,
  ].map(module));
  const doubleSided = (draw: number) => draw === DRAW.double || draw === DRAW.doublePartial;
  const partial = (draw: number) => draw === DRAW.singlePartial || draw === DRAW.doublePartial;
  const raster = (draw: number, target: "visibility" | "static" | "dynamic") => device.createRenderPipelineAsync({
    label: `${target} ${draw}`,
    layout: pipelineLayout(L.view, L.geometry, L.raster),
    vertex: { module: visibility!, entryPoint: target === "visibility" ? "vs" : "vsDepth" },
    // The camera keeps each pixel's ref and triangle, a partial cover's by its share of the dither; the moving map
    // keeps a partial cover's share; whole cover's casters and the static map's draw depth alone.
    ...(target === "visibility"
      ? { fragment: { module: visibility!, entryPoint: partial(draw) ? "fsCover" : "fs", targets: [{ format: "r32uint" as const }] } }
      : target === "dynamic" && partial(draw) ? { fragment: { module: visibility!, entryPoint: "cover", targets: [] } } : {}),
    // The static sun map takes both faces: a room's shell faces only into it, so where its wall stands between the sun
    // and the floor but no neighbour or plating backs it (a shared wall with the neighbour unloaded), the culled face let
    // the sun through. Drawn only when the static world changes, so its cost does not matter.
    primitive: { topology: "triangle-list", cullMode: doubleSided(draw) || target === "static" ? "none" : "back", frontFace: "ccw" },
    depthStencil: target === "visibility"
      ? { format: "depth32float", depthWriteEnabled: true, depthCompare: "greater" }
      : { format: target === "static" ? "depth16unorm" : "depth32float", depthWriteEnabled: true, depthCompare: "less", depthBias: 2, depthBiasSlopeScale: 2 },
  });
  // The figures' tiles: every draw rejects fragments outside its tile and dithers partial cover.
  const figureRaster = (draw: number) => device.createRenderPipelineAsync({
    label: `figure shadow ${draw}`,
    layout: pipelineLayout(L.view, L.geometry, L.figureRaster),
    vertex: { module: figureDraw!, entryPoint: "vs" },
    fragment: { module: figureDraw!, entryPoint: "fs", targets: [] },
    primitive: { topology: "triangle-list", cullMode: doubleSided(draw) ? "none" : "back", frontFace: "ccw" },
    depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less", depthBias: 2, depthBiasSlopeScale: 2 },
  });
  const compute = (label: string, source: GPUShaderModule, ...groups: GPUBindGroupLayout[]) =>
    device.createComputePipelineAsync({ label, layout: pipelineLayout(...groups), compute: { module: source, entryPoint: "main" } });
  const cullPhase = (entryPoint: "early" | "late") => device.createComputePipelineAsync({
    label: `cull ${entryPoint}`, layout: pipelineLayout(L.view, L.geometry, L.cull, L.occlusion), compute: { module: cull!, entryPoint },
  });
  const opaque = [DRAW.single, DRAW.double, DRAW.singlePartial, DRAW.doublePartial];
  const rasters = Promise.all([
    Promise.all(opaque.map(draw => raster(draw, "visibility"))),
    Promise.all([DRAW.single, DRAW.double].map(draw => raster(draw, "static"))),
    Promise.all(opaque.map(draw => raster(draw, "dynamic"))),
    Promise.all(opaque.map(figureRaster)),
  ]);
  const [cullPipeline, materialPipeline, gtaoPipeline, indirectPipeline, lightingPipeline, taaPipeline, presentPipeline,
    cullEarly, cullLate, indirectPaintedPipeline, lightingPaintedPipeline, taaPlain] =
    await Promise.all([
      compute("cull", cull!, L.view, L.geometry, L.cull),
      compute("material", material!, L.view, L.surface, L.material),
      compute("gtao", gtao!, L.view, L.geometry, L.gtao),
      compute("indirect", indirect!, L.view, L.geometry, L.indirect, probes),
      compute("lighting", lighting!, L.view, L.lightingScene, L.lighting, probes),
      compute("taa", taa!, L.view, L.geometry, L.taa),
      device.createRenderPipelineAsync({
        label: "present", layout: pipelineLayout(L.present),
        vertex: { module: present!, entryPoint: "vs" },
        fragment: { module: present!, entryPoint: "fs", targets: [{ format }] },
      }),
      cullPhase("early"), cullPhase("late"),
      compute("indirect painted", indirectPainted!, L.view, L.geometry, L.indirect, probes),
      compute("lighting painted", lightingPainted!, L.view, L.lightingScene, L.lighting, probes),
      device.createComputePipelineAsync({ label: "taa plain", layout: pipelineLayout(L.view, L.geometry, L.taa), compute: { module: taa!, entryPoint: "plain" } }),
    ]);
  const [visibilityRasters, staticRasters, dynamicRasters, figureRasters] = await rasters;
  return {
    cull: cullPipeline, cullEarly, cullLate,
    visibility: visibilityRasters, staticShadow: staticRasters, dynamicShadow: dynamicRasters, figureShadow: figureRasters,
    material: materialPipeline, gtao: gtaoPipeline, indirect: indirectPipeline,
    lighting: lightingPipeline, taa: taaPipeline, taaPlain, present: presentPipeline,
    indirectPainted: indirectPaintedPipeline, lightingPainted: lightingPaintedPipeline,
  };
}
