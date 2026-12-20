// The look lab's FXAA (finish.ts): FXAA 3.11's PC quality over the displayed frame, drawn into the canvas. Dev only:
// play never builds it.
import { screenModule } from "./present";
import { compose, wgsl } from "./shader";
import { bindGroup, entry } from "./view";

/**
 * FXAA 3.11 (Timothy Lottes, NVIDIA 2011), its PC quality at FXAA_QUALITY__PRESET 12: edge threshold 0.166, its
 * floor 0.0833, subpixel 0.75, the edge's ends searched in steps of 1, 1.5, 2, 4 and 12 pixels. It reads the present
 * pass's picture (tone mapped and sRGB encoded, in the canvas's format) and takes its luma from that, as the reference
 * does from the displayed colour.
 */
export const fxaaModule = wgsl("fxaa", /* wgsl */ `
@group(0) @binding(0) var picture: texture_2d<f32>;
@group(0) @binding(1) var linearClamp: sampler;

const EDGE_THRESHOLD = 0.166;
const EDGE_THRESHOLD_MIN = 0.0833;
const SUBPIX = 0.75;

fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.299, 0.587, 0.114)); }
fn lumaAt(uv: vec2f) -> f32 { return luma(textureSampleLevel(picture, linearClamp, uv, 0.0).rgb); }
fn lumaOf(p: vec2i, size: vec2i) -> f32 { return luma(textureLoad(picture, clamp(p, vec2i(0), size - 1), 0).rgb); }

@fragment fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(picture));
  let rcp = 1.0 / vec2f(size);
  let p = vec2i(position.xy);
  var posM = position.xy * rcp;
  let rgbM = textureLoad(picture, p, 0).rgb;
  let lumaM = luma(rgbM);
  var lumaS = lumaOf(p + vec2i(0, 1), size);
  let lumaE = lumaOf(p + vec2i(1, 0), size);
  var lumaN = lumaOf(p + vec2i(0, -1), size);
  let lumaW = lumaOf(p + vec2i(-1, 0), size);
  let rangeMax = max(max(lumaN, lumaW), max(lumaE, max(lumaS, lumaM)));
  let rangeMin = min(min(lumaN, lumaW), min(lumaE, min(lumaS, lumaM)));
  let range = rangeMax - rangeMin;
  var color = rgbM;
  if (range >= max(EDGE_THRESHOLD_MIN, rangeMax * EDGE_THRESHOLD)) {
    let lumaNW = lumaOf(p + vec2i(-1, -1), size);
    let lumaSE = lumaOf(p + vec2i(1, 1), size);
    let lumaNE = lumaOf(p + vec2i(1, -1), size);
    let lumaSW = lumaOf(p + vec2i(-1, 1), size);
    let lumaNS = lumaN + lumaS;
    let lumaWE = lumaW + lumaE;
    let lumaNESE = lumaNE + lumaSE;
    let lumaNWNE = lumaNW + lumaNE;
    let lumaNWSW = lumaNW + lumaSW;
    let lumaSWSE = lumaSW + lumaSE;
    let edgeHorz = abs(-2.0 * lumaW + lumaNWSW) + abs(-2.0 * lumaM + lumaNS) * 2.0 + abs(-2.0 * lumaE + lumaNESE);
    let edgeVert = abs(-2.0 * lumaS + lumaSWSE) + abs(-2.0 * lumaM + lumaWE) * 2.0 + abs(-2.0 * lumaN + lumaNWNE);
    let horzSpan = edgeHorz >= edgeVert;
    let subpixA = (lumaNS + lumaWE) * 2.0 + lumaNWSW + lumaNESE;
    if (!horzSpan) { lumaN = lumaW; lumaS = lumaE; }
    var lengthSign = select(rcp.x, rcp.y, horzSpan);
    let subpixB = subpixA * (1.0 / 12.0) - lumaM;
    let gradientN = lumaN - lumaM;
    let gradientS = lumaS - lumaM;
    var lumaNN = lumaN + lumaM;
    let lumaSS = lumaS + lumaM;
    let pairN = abs(gradientN) >= abs(gradientS);
    let gradient = max(abs(gradientN), abs(gradientS));
    if (pairN) { lengthSign = -lengthSign; }
    let subpixC = clamp(abs(subpixB) / range, 0.0, 1.0);
    var posB = posM;
    let offNP = select(vec2f(0.0, rcp.y), vec2f(rcp.x, 0.0), horzSpan);
    if (horzSpan) { posB.y += lengthSign * 0.5; } else { posB.x += lengthSign * 0.5; }
    var posN = posB - offNP;
    var posP = posB + offNP;
    let subpixD = -2.0 * subpixC + 3.0;
    let subpixE = subpixC * subpixC;
    if (!pairN) { lumaNN = lumaSS; }
    let gradientScaled = gradient / 4.0;
    let lumaMLTZero = lumaM - lumaNN * 0.5 < 0.0;
    var lumaEndN = lumaAt(posN) - lumaNN * 0.5;
    var lumaEndP = lumaAt(posP) - lumaNN * 0.5;
    var doneN = abs(lumaEndN) >= gradientScaled;
    var doneP = abs(lumaEndP) >= gradientScaled;
    // The search's steps past the first pixel each way (FXAA_QUALITY__P1–P4).
    var steps = array<f32, 4>(1.5, 2.0, 4.0, 12.0);
    if (!doneN) { posN -= offNP * steps[0]; }
    if (!doneP) { posP += offNP * steps[0]; }
    for (var i = 1; i < 4; i++) {
      if (doneN && doneP) { break; }
      if (!doneN) { lumaEndN = lumaAt(posN) - lumaNN * 0.5; }
      if (!doneP) { lumaEndP = lumaAt(posP) - lumaNN * 0.5; }
      doneN = abs(lumaEndN) >= gradientScaled;
      doneP = abs(lumaEndP) >= gradientScaled;
      if (!doneN) { posN -= offNP * steps[i]; }
      if (!doneP) { posP += offNP * steps[i]; }
    }
    let dstN = select(posM.y - posN.y, posM.x - posN.x, horzSpan);
    let dstP = select(posP.y - posM.y, posP.x - posM.x, horzSpan);
    let goodSpanN = (lumaEndN < 0.0) != lumaMLTZero;
    let goodSpanP = (lumaEndP < 0.0) != lumaMLTZero;
    let goodSpan = select(goodSpanP, goodSpanN, dstN < dstP);
    let pixelOffset = -min(dstN, dstP) / (dstP + dstN) + 0.5;
    let subpixF = subpixD * subpixE;
    let subpixH = subpixF * subpixF * SUBPIX;
    let offset = max(select(0.0, pixelOffset, goodSpan), subpixH);
    if (horzSpan) { posM.y += offset * lengthSign; } else { posM.x += offset * lengthSign; }
    color = textureSampleLevel(picture, linearClamp, posM, 0.0).rgb;
  }
  return vec4f(color, 1.0);
}
`, [screenModule]);

/**
 * The look lab's FXAA: its pipeline (into the canvas's format) and the picture it reads (the present pass's, display
 * size, the canvas's format, so the present pipeline draws it). A side of a split presents its whole picture, so the
 * divider's other side never enters its FXAA's search. Made when a finish first asks for FXAA; `destroy` frees the
 * picture (renderer.ts, when no finish wants it).
 */
export class Fxaa {
  readonly pipeline: GPURenderPipeline;
  private readonly layout: GPUBindGroupLayout;
  private picture: GPUTexture | null = null;
  pictureView: GPUTextureView | null = null;
  /** The picture's group, remade with the picture. */
  group: GPUBindGroup | null = null;

  constructor(private readonly device: GPUDevice, private readonly format: GPUTextureFormat, private readonly sampler: GPUSampler) {
    const F = GPUShaderStage.FRAGMENT;
    this.layout = device.createBindGroupLayout({
      label: "fxaa", entries: [entry.texture(0, "float", "2d", F), entry.sampler(1, "filtering", F)],
    });
    const module = device.createShaderModule({ label: "fxaa", code: compose("", [fxaaModule]) });
    this.pipeline = device.createRenderPipeline({
      label: "fxaa", layout: device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
      vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fs", targets: [{ format }] },
    });
  }

  /** Sizes the picture to the display. */
  prepare(width: number, height: number): void {
    if (!this.picture || this.picture.width !== width || this.picture.height !== height) {
      this.picture?.destroy();
      this.picture = this.device.createTexture({
        label: "fxaa picture", size: [width, height], format: this.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      const view = this.pictureView = this.picture.createView();
      this.group = bindGroup(this.device, this.layout, [view, this.sampler]);
    }
  }

  destroy(): void {
    this.picture?.destroy();
  }
}
