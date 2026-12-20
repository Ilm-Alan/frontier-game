// The bake's GPU (gpu.ts) inside a headless Chrome: a thin executor of the baker's requests over a WebSocket, each one
// binary frame of a u32 header length, the header (JSON) and its bytes. It holds buffers and pipelines by name and
// knows nothing of light: the kernels (kernels.ts) and every decision live with the baker. Requests run in order; each
// is answered (a read with its bytes) once done, a failure with its message; a posted one only if it fails.
/// <reference lib="dom" />

interface Request {
  id: number;
  /** Answered only if it fails (gpu.ts `post`). */
  quiet?: boolean;
  op: "module" | "buffer" | "write" | "free" | "dispatch" | "read" | "sync";
  name?: string;
  code?: string;
  entries?: string[];
  layout?: ("uniform" | "read" | "storage")[];
  size?: number;
  offset?: number;
  pipeline?: string;
  bindings?: (string | null)[];
  groups?: [number, number, number];
}

const page = globalThis as unknown as { frontierGpuGate?: (payload: string) => void; frontierGpuGranted?: () => void; frontierBakeGpu?: string };

/** The machine's GPU turn under the repo's Chrome automation (src/engine/gpu.ts `gpuTurn`, without its imports). */
async function gpuTurn(): Promise<void> {
  if (!page.frontierGpuGate) return;
  const { promise, resolve } = Promise.withResolvers<void>();
  page.frontierGpuGranted = resolve;
  page.frontierGpuGate("");
  await promise;
}

async function start(): Promise<void> {
  await gpuTurn();
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) throw new Error("WebGPU found no GPU adapter");
  const limits = adapter.limits;
  const device = await adapter.requestDevice({ requiredLimits: {
    maxStorageBufferBindingSize: limits.maxStorageBufferBindingSize, maxBufferSize: limits.maxBufferSize,
    maxStorageBuffersPerShaderStage: limits.maxStorageBuffersPerShaderStage, maxComputeWorkgroupsPerDimension: limits.maxComputeWorkgroupsPerDimension,
  } });
  let lost = "";
  void device.lost.then(info => { lost = `GPU device lost: ${info.message}`; });
  const buffers = new Map<string, GPUBuffer>();
  const pipelines = new Map<string, { pipeline: GPUComputePipeline; layout: GPUBindGroupLayout }>();
  /** Inline uniforms of dispatches not yet known done: destroyed at the next sync. */
  let spent: GPUBuffer[] = [];
  const socket = new WebSocket(`ws://${location.host}/gpu`);
  socket.binaryType = "arraybuffer";
  const send = (header: object, bytes?: ArrayBuffer) => {
    const json = new TextEncoder().encode(JSON.stringify(header));
    const frame = new Uint8Array(4 + json.length + (bytes?.byteLength ?? 0));
    new DataView(frame.buffer).setUint32(0, json.length, true);
    frame.set(json, 4);
    if (bytes) frame.set(new Uint8Array(bytes), 4 + json.length);
    socket.send(frame);
  };
  const buffer = (name: string) => {
    const found = buffers.get(name);
    if (!found) throw new Error(`no buffer ${name}`);
    return found;
  };

  async function run(request: Request, bytes: Uint8Array): Promise<ArrayBuffer | undefined> {
    if (lost) throw new Error(lost);
    switch (request.op) {
      case "module": {
        const module = device.createShaderModule({ code: request.code! });
        const info = await module.getCompilationInfo();
        const errors = info.messages.filter(message => message.type === "error");
        if (errors.length) throw new Error(errors.map(m => `${m.lineNum}:${m.linePos} ${m.message}`).join("\n"));
        const layout = device.createBindGroupLayout({ entries: request.layout!.map((type, binding) => ({
          binding, visibility: GPUShaderStage.COMPUTE, buffer: { type: type === "read" ? "read-only-storage" : type },
        })) });
        const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
        await Promise.all(request.entries!.map(async entry => {
          pipelines.set(entry, { pipeline: await device.createComputePipelineAsync({ layout: pipelineLayout, compute: { module, entryPoint: entry } }), layout });
        }));
        return;
      }
      case "buffer": {
        buffers.get(request.name!)?.destroy();
        const created = device.createBuffer({ size: Math.max(16, Math.ceil(request.size! / 4) * 4), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
        buffers.set(request.name!, created);
        if (bytes.byteLength) device.queue.writeBuffer(created, 0, bytes);
        return;
      }
      case "write":
        device.queue.writeBuffer(buffer(request.name!), request.offset ?? 0, bytes);
        return;
      case "free":
        buffers.get(request.name!)?.destroy();
        buffers.delete(request.name!);
        return;
      case "dispatch": {
        const { pipeline, layout } = pipelines.get(request.pipeline!) ?? (() => { throw new Error(`no pipeline ${request.pipeline}`); })();
        // Binding 0 is the dispatch's own uniform: its bytes.
        const uniform = device.createBuffer({ size: Math.max(16, Math.ceil(bytes.byteLength / 16) * 16), usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(uniform, 0, bytes);
        spent.push(uniform);
        const entries: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer: uniform } }];
        request.bindings!.forEach((name, i) => { if (name) entries.push({ binding: i + 1, resource: { buffer: buffer(name) } }); });
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginComputePass();
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, device.createBindGroup({ layout, entries }));
        pass.dispatchWorkgroups(...request.groups!);
        pass.end();
        device.queue.submit([encoder.finish()]);
        return;
      }
      case "sync": {
        await device.queue.onSubmittedWorkDone();
        for (const uniform of spent) uniform.destroy();
        spent = [];
        if (lost) throw new Error(lost);
        return;
      }
      case "read": {
        const source = buffer(request.name!), size = request.size ?? source.size - (request.offset ?? 0);
        const staging = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(source, request.offset ?? 0, staging, 0, size);
        device.queue.submit([encoder.finish()]);
        await staging.mapAsync(GPUMapMode.READ);
        const copy = staging.getMappedRange().slice(0);
        staging.destroy();
        if (lost) throw new Error(lost);
        return copy;
      }
    }
  }

  let queue = Promise.resolve();
  socket.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    const view = new DataView(event.data), length = view.getUint32(0, true);
    const request = JSON.parse(new TextDecoder().decode(new Uint8Array(event.data, 4, length))) as Request;
    const bytes = new Uint8Array(event.data, 4 + length);
    queue = queue.then(() => run(request, bytes)).then(
      reply => { if (!request.quiet) send({ id: request.id }, reply); },
      (error: unknown) => send({ id: request.id, error: error instanceof Error ? error.message : String(error) }),
    );
  };
  const opened = Promise.withResolvers<void>();
  socket.onopen = () => opened.resolve();
  socket.onerror = () => opened.reject(new Error("bake GPU socket failed"));
  await opened.promise;
  const info = adapter.info;
  page.frontierBakeGpu = `${info.vendor} ${info.architecture} ${info.description}`.trim() || "ready";
}

start().catch((error: unknown) => { page.frontierBakeGpu = `failed: ${error instanceof Error ? error.message : String(error)}`; });
