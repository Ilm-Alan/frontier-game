// The visibility buffer: each view's indirect draws (cull.ts writes triangle IDs) write each pixel's cluster ref and
// triangle, and the sun's maps depth alone. What its cover draws whole runs no fragment that discards; a partial cover
// keeps its share of the dither (wgsl.ts `covered`).
import type { FigureShadows } from "./figure-shadows";
import type { Frame } from "./frame";
import type { HiZ } from "./hiz";
import type { Pipelines } from "./pipelines";
import { wgsl } from "./shader";
import { ARGS, REGION_DRAWS, type View } from "./view";
import { rasterModule, sceneModule, viewModule } from "./wgsl";

export const visibilityModule = wgsl("visibility", /* wgsl */ `
@group(2) @binding(0) var<storage, read> refs: array<vec4u>;
@group(2) @binding(1) var<storage, read> triangleIds: array<u32>;

struct VertexOut {
  @builtin(position) position: vec4f,
  // The pixel's word, (ref << 7) | triangle, carried by all three corners.
  @location(0) @interpolate(flat) id: u32,
  @location(1) @interpolate(flat) cover: f32,
}

/** The camera's raster: each triangle ID carries the exact visibility word. */
@vertex
fn vs(@builtin(vertex_index) index: u32) -> VertexOut {
  let v = rasterVertex(index);
  let instance = instances[v.entry.x];
  var out: VertexOut;
  out.position = view.viewProj * (instance.world * vec4f(vertexPosition(instanceVertex(instance, v.vertex, false)), 1.0));
  out.id = v.id;
  out.cover = coverOf(instance);
  return out;
}

@fragment
fn fs(in: VertexOut) -> @location(0) u32 {
  return in.id;
}

/** A partial draw: the instance's cover, on the still dither (so what stands behind shows, and the depth pyramid holds that). */
@fragment
fn fsCover(in: VertexOut) -> @location(0) u32 {
  if (!covered(in.cover, in.position.xy)) { discard; }
  return in.id;
}

struct DepthOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) cover: f32,
}

/** The sun's maps: depth alone, a partial cover's caster by its cover (\`cover\`). */
@vertex
fn vsDepth(@builtin(vertex_index) index: u32) -> DepthOut {
  let v = rasterVertex(index);
  let instance = instances[v.entry.x];
  let position = view.viewProj * (instance.world * vec4f(vertexPosition(instanceVertex(instance, v.vertex, false)), 1.0));
  return DepthOut(position, coverOf(instance));
}

@fragment
fn cover(in: DepthOut) {
  if (!covered(in.cover, in.position.xy)) { discard; }
}
`, [viewModule, sceneModule, rasterModule]);

/**
 * What the views' passes bind: each view's uniform and cull groups (`<view>View`, `<view>Cull` for "main",
 * "sunStatic", "sunDynamic" and "sunFigures"), each view's raster group (`<view>Raster`), the geometry and
 * the camera's occlusion state.
 */
type ViewGroups = Record<string, GPUBindGroup>;

/**
 * Draws a phase of a view's opaque draws (its early or only one from 0, its late one from ARGS.late), one pipeline a
 * draw (view.ts DRAW; one missing is not drawn), into the top-left `rect` when given; `first` draws into the pass
 * before them (the sky's bodies' depth).
 */
export function drawView(
  frame: Frame, name: string, pipelines: readonly GPURenderPipeline[], groups: ViewGroups, group: string, raster: string, view: View,
  pass: GPURenderPassDescriptor, phase = 0, rect?: readonly [number, number], first?: (encoder: GPURenderPassEncoder) => void,
): void {
  frame.render(name, pass, encoder => {
    if (rect) {
      encoder.setViewport(0, 0, rect[0], rect[1], 0, 1);
      encoder.setScissorRect(0, 0, rect[0], rect[1]);
    }
    first?.(encoder);
    encoder.setBindGroup(0, groups[`${group}View`]!);
    encoder.setBindGroup(1, groups.geometry!);
    encoder.setBindGroup(2, groups[raster === "raster" ? `${group}Raster` : raster]!);
    for (const [region, draws] of REGION_DRAWS) {
      const size = view.regions[region]!;
      if (!size) continue;
      for (const draw of draws) {
        const pipeline = pipelines[draw];
        if (!pipeline) continue;
        encoder.setPipeline(pipeline);
        encoder.drawIndirect(view.args, (phase + draw * 5) * 4);
      }
    }
  });
}

const depthOnly = (view: GPUTextureView): GPURenderPassDescriptor => ({
  colorAttachments: [],
  depthStencilAttachment: { view, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" },
});

/**
 * The cull of every view drawn this frame (the sun maps named in `sunViews`, then the camera's early phase) and the
 * sun maps' draws: the static map when it is redrawn, the moving casters' when it runs (with open space's wider
 * cascades, a layer of `cascades.map` each, view group `sunCascade<layer>`), and the figures' tiles when a figure has one.
 */
export function recordSunMaps(frame: Frame, P: Pipelines, G: ViewGroups, refCount: number, maps: {
  static?: { view: View; map: GPUTexture }; moving?: { view: View; map: GPUTexture }; cascades?: { views: readonly View[]; map: GPUTexture };
  figures?: FigureShadows;
}): void {
  const cullGroups = Math.ceil(refCount / 64);
  const cascades = maps.cascades?.views.map((_, layer) => `sunCascade${layer}`) ?? [];
  const sunViews = [...(maps.static ? ["sunStatic"] : []), ...(maps.moving ? ["sunDynamic"] : []), ...cascades, ...(maps.figures ? ["sunFigures"] : [])];
  if (refCount) frame.compute("cull", pass => {
    pass.setPipeline(P.cull);
    pass.setBindGroup(1, G.geometry!);
    for (const name of sunViews) {
      pass.setBindGroup(0, G[`${name}View`]!);
      pass.setBindGroup(2, G[`${name}Cull`]!);
      pass.dispatchWorkgroups(cullGroups);
    }
    // The camera's early phase: what it saw last frame (everything in view, with occlusion off).
    pass.setPipeline(P.cullEarly);
    pass.setBindGroup(0, G.mainView!);
    pass.setBindGroup(2, G.mainCull!);
    pass.setBindGroup(3, G.occlusion!);
    pass.dispatchWorkgroups(cullGroups);
  });
  if (maps.static) drawView(frame, "shadow static", P.staticShadow, G, "sunStatic", "raster", maps.static.view, depthOnly(maps.static.map.createView()));
  if (maps.moving) drawView(frame, "shadow dynamic", P.dynamicShadow, G, "sunDynamic", "raster", maps.moving.view, depthOnly(maps.moving.map.createView()));
  cascades.forEach((name, layer) => {
    const target = maps.cascades!.map.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1 });
    drawView(frame, "shadow cascade", P.dynamicShadow, G, name, "raster", maps.cascades!.views[layer]!, depthOnly(target));
  });
  if (maps.figures) {
    drawView(frame, "shadow figures", P.figureShadow, G, "sunFigures", "sunFiguresRaster", maps.figures.view, depthOnly(maps.figures.atlas.createView()));
  }
}

/**
 * The camera's visibility buffer into the top-left `rect` of `vis` and `depth`: the sky's bodies (`bodies`), the early
 * draw and, with occlusion, the late phase (the rest tested against the early draw's pyramid). That late test is the
 * pyramid's only reader; no second build after the late raster is needed.
 */
export function recordCamera(frame: Frame, P: Pipelines, G: ViewGroups, hiz: HiZ, camera: {
  vis: GPUTexture; depth: GPUTexture; view: View; rect: readonly [number, number]; refCount: number; occlusion: boolean;
  bodies: (encoder: GPURenderPassEncoder) => void;
}): void {
  const [width, height] = camera.rect;
  const pass = (load: GPULoadOp): GPURenderPassDescriptor => ({
    colorAttachments: [{ view: camera.vis.createView(), loadOp: load, storeOp: "store", clearValue: [0, 0, 0, 0] }],
    depthStencilAttachment: { view: camera.depth.createView(), depthClearValue: 0, depthLoadOp: load, depthStoreOp: "store" },
  });
  drawView(frame, "visibility", P.visibility, G, "main", "raster", camera.view, pass("clear"), 0, camera.rect, camera.bodies);
  if (camera.occlusion) {
    hiz.build(frame, "hi-z early", width, height);
    frame.compute("cull late", compute => {
      compute.setPipeline(P.cullLate);
      compute.setBindGroup(0, G.mainView!);
      compute.setBindGroup(1, G.geometry!);
      compute.setBindGroup(2, G.mainCull!);
      compute.setBindGroup(3, G.occlusion!);
      compute.dispatchWorkgroups(Math.ceil(camera.refCount / 64));
    });
    drawView(frame, "visibility late", P.visibility, G, "main", "raster", camera.view, pass("load"), ARGS.late, camera.rect);
  }
}
