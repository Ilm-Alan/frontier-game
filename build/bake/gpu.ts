// The bake's GPU: a headless Chrome's WebGPU (Bun has none), driven over a WebSocket from gpu-page.ts. The page takes
// the machine's GPU turn (tools/lib/gpu-gate.ts) before it makes its device and holds it until the bake closes it, so a
// bake waits behind any other drawing on the machine and nothing draws beside it. Requests run on the page in the
// order sent; a dispatch is not awaited one by one: its failure fails the next `sync` or `read`.
import { join } from "node:path";
import { Browser, type Page } from "../../tools/lib/cdp";

type Layout = ("uniform" | "read" | "storage")[];
interface Pending { resolve: (bytes: Uint8Array<ArrayBuffer>) => void; reject: (error: Error) => void; what: string }

/** How long a bake waits for the GPU turn and a device: past this the turn's holder is stuck (gpu-gate.ts says so first). */
const START_MS = 35 * 60_000;

export class BakeGpu {
  private next = 1;
  private readonly pending = new Map<number, Pending>();
  /** The first failure of a request nobody awaited (a dispatch), thrown at the next sync or read. */
  private failure: Error | null = null;

  private constructor(
    private readonly browser: Browser, private readonly page: Page, private readonly server: Bun.Server<undefined>,
    private readonly socket: Bun.ServerWebSocket<undefined>, readonly adapter: string,
  ) {}

  /** Chrome, its page and the page's device, once the machine's GPU turn is this bake's, with `kernels` compiled. */
  static async open(kernels: { code: string; entries: readonly string[]; layout: Layout | Readonly<Layout> }): Promise<BakeGpu> {
    const built = await Bun.build({ entrypoints: [join(import.meta.dir, "gpu-page.ts")], target: "browser", minify: false });
    if (!built.success) throw new Error(`bake GPU page: ${built.logs.join("\n")}`);
    const script = await built.outputs[0]!.text();
    const connected = Promise.withResolvers<Bun.ServerWebSocket<undefined>>();
    let gpu: BakeGpu | null = null;
    const server = Bun.serve({
      port: 0, hostname: "127.0.0.1",
      fetch(request, server) {
        const path = new URL(request.url).pathname;
        if (path === "/gpu") return server.upgrade(request) ? undefined : new Response("upgrade failed", { status: 400 });
        if (path === "/page.js") return new Response(script, { headers: { "content-type": "text/javascript" } });
        return new Response('<!doctype html><script type="module" src="/page.js"></script>', { headers: { "content-type": "text/html" } });
      },
      websocket: {
        maxPayloadLength: 2 ** 31,
        backpressureLimit: 2 ** 31,
        open: socket => connected.resolve(socket),
        message: (_, message) => gpu?.answer(message as Buffer),
        close: () => gpu?.lose(new Error("bake GPU: the page closed its socket")),
      },
    });
    let browser: Browser | null = null;
    try {
      browser = await Browser.launch();
      const page = await browser.newPage({ width: 64, height: 64, dpr: 1 });
      await page.goto(`http://127.0.0.1:${server.port}/`);
      // Network events would copy every frame of the socket, its tasks and answers, base64 into DevTools' JSON.
      await page.send("Network.disable");
      const adapter = await page.waitFor<string>("window.frontierBakeGpu", START_MS);
      if (adapter.startsWith("failed:")) throw new Error(`bake GPU: ${adapter} ${page.problems.join("; ")}`);
      gpu = new BakeGpu(browser, page, server, await connected.promise, adapter);
      await gpu.module(kernels.code, kernels.entries, [...kernels.layout]);
      return gpu;
    } catch (error) {
      await browser?.close();
      await server.stop(true);
      throw error;
    }
  }

  private answer(message: Buffer): void {
    const length = message.readUInt32LE(0);
    const header = JSON.parse(message.toString("utf8", 4, 4 + length)) as { id: number; error?: string };
    const pending = this.pending.get(header.id);
    // A posted request is answered only when it failed.
    if (!pending) { this.failure ??= new Error(`bake GPU: ${header.error}`); return; }
    this.pending.delete(header.id);
    if (header.error) pending.reject(new Error(`bake GPU ${pending.what}: ${header.error}`));
    else pending.resolve(new Uint8Array(message.subarray(4 + length)));
  }

  private lose(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    this.failure ??= error;
  }

  private send(header: Record<string, unknown>, bytes?: ArrayBufferView): void {
    const json = Buffer.from(JSON.stringify(header));
    const frame = new Uint8Array(4 + json.length + (bytes?.byteLength ?? 0));
    new DataView(frame.buffer).setUint32(0, json.length, true);
    frame.set(json, 4);
    if (bytes) frame.set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), 4 + json.length);
    this.socket.send(frame);
  }

  private request(header: Record<string, unknown>, bytes?: ArrayBufferView): Promise<Uint8Array<ArrayBuffer>> {
    if (this.failure) return Promise.reject(this.failure);
    const id = this.next++;
    const { promise, resolve, reject } = Promise.withResolvers<Uint8Array<ArrayBuffer>>();
    this.pending.set(id, { resolve, reject, what: `${header.op} ${header.name ?? header.pipeline ?? ""}`.trim() });
    this.send({ ...header, id }, bytes);
    return promise;
  }

  /** A request nobody awaits: the page answers it only if it fails, and that failure fails the next sync or read. */
  private post(header: Record<string, unknown>, bytes?: ArrayBufferView): void {
    if (!this.failure) this.send({ ...header, id: this.next++, quiet: true }, bytes);
  }

  /** Compiles `code` and makes a pipeline of each of `entries` over one bind group: binding 0 the dispatch's uniform, then `layout`. */
  async module(code: string, entries: readonly string[], layout: Layout): Promise<void> {
    await this.request({ op: "module", code, entries, layout: ["uniform", ...layout] });
  }

  /** A storage buffer of `data` (or `size` zeroed bytes), replacing any of its name. */
  buffer(name: string, data: ArrayBufferView | number): void {
    if (typeof data === "number") this.post({ op: "buffer", name, size: data });
    else this.post({ op: "buffer", name, size: data.byteLength }, data);
  }

  write(name: string, offset: number, data: ArrayBufferView): void {
    this.post({ op: "write", name, offset }, data);
  }

  free(name: string): void {
    this.post({ op: "free", name });
  }

  /** Runs `pipeline` over `groups` workgroups, its uniform `uniform`, binding i + 1 the buffer named `bindings[i]`. */
  dispatch(pipeline: string, uniform: ArrayBufferView, bindings: readonly (string | null)[], groups: [number, number, number]): void {
    this.post({ op: "dispatch", pipeline, bindings, groups }, uniform);
  }

  /** Waits until every request sent has run on the GPU; throws the first that failed. */
  async sync(): Promise<void> {
    await this.request({ op: "sync" });
    if (this.failure) throw this.failure;
  }

  async read(name: string, offset = 0, size?: number): Promise<Uint8Array<ArrayBuffer>> {
    const bytes = await this.request({ op: "read", name, offset, size });
    if (this.failure) throw this.failure;
    return bytes;
  }

  async close(): Promise<void> {
    this.failure ??= new Error("bake GPU closed");
    await this.page.close();
    await this.browser.close();
    await this.server.stop(true);
  }
}
