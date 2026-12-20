import { describe, expect, test } from "bun:test";
import { watchGpuLoss } from "../../src/engine/gpu";
import { ContextNotRestored, rebuild, preferWebgl2, recoverGraphics, RendererStartFailed, webgl2Preferred } from "../../src/client/view/recovery";

function deviceLoss() {
  const { promise: lost, resolve: lose } = Promise.withResolvers<GPUDeviceLostInfo>();
  const device = { lost };
  return { device, lose };
}

describe("GPU loss recovery", () => {
  test("a device loss requests recovery once", async () => {
    const { device, lose } = deviceLoss();
    const lifecycle = new EventTarget();
    const recovered: GPUDeviceLostInfo[] = [];
    watchGpuLoss(device, info => recovered.push(info), lifecycle);
    const info = { reason: "destroyed", message: "forced device loss" } as GPUDeviceLostInfo;
    lose(info);
    await device.lost;
    expect(recovered).toEqual([info]);
    lifecycle.dispatchEvent(new Event("pageshow"));
    expect(recovered).toHaveLength(1);
  });

  test("a leaving page releases graphics without starting another device until it returns", async () => {
    const { device, lose } = deviceLoss();
    const lifecycle = new EventTarget();
    const recovered: GPUDeviceLostInfo[] = [];
    watchGpuLoss(device, info => recovered.push(info), lifecycle);
    lifecycle.dispatchEvent(new Event("pagehide"));
    const info = { reason: "destroyed", message: "page hidden" } as GPUDeviceLostInfo;
    lose(info);
    await device.lost;
    expect(recovered).toEqual([]);
    lifecycle.dispatchEvent(new Event("pageshow"));
    expect(recovered).toEqual([info]);
    lifecycle.dispatchEvent(new Event("pageshow"));
    expect(recovered).toHaveLength(1);
  });

  test("returning before the loss promise resolves still recovers without a page reload", async () => {
    const { device, lose } = deviceLoss();
    const lifecycle = new EventTarget();
    let recoveries = 0;
    watchGpuLoss(device, () => { recoveries++; }, lifecycle);
    lifecycle.dispatchEvent(new Event("pagehide"));
    lifecycle.dispatchEvent(new Event("pageshow"));
    lose({ reason: "destroyed", message: "page hidden" } as GPUDeviceLostInfo);
    await device.lost;
    expect(recoveries).toBe(1);
  });
});

describe("graphics rebuild policy", () => {
  test("retries transient upload failure with increasing delays", async () => {
    const attempts: number[] = [], waits: number[] = [], failures: number[] = [];
    const result = await rebuild(async attempt => {
      attempts.push(attempt);
      if (attempt < 3) throw new Error("lost during upload");
      return "ready";
    }, (_error, attempt) => { failures.push(attempt); }, 3, async ms => { waits.push(ms); });
    expect(result).toBe("ready");
    expect(attempts).toEqual([1, 2, 3]);
    expect(failures).toEqual([1, 2]);
    expect(waits).toEqual([500, 1000]);
  });

  test("blocked storage does not prevent recovery", () => {
    const storage = { getItem: () => { throw Error("denied"); },
      setItem: () => { throw Error("denied"); }, removeItem: () => { throw Error("denied"); } };
    expect(webgl2Preferred(storage)).toBe(false);
    expect(() => preferWebgl2(true, storage)).not.toThrow();
  });

  test("a context the browser never restores is not retried", async () => {
    let attempts = 0;
    const error = new ContextNotRestored("gone");
    await expect(rebuild(async () => { attempts++; throw error; }, () => {}, 3, async () => {})).rejects.toBe(error);
    expect(attempts).toBe(1);
  });
});

describe("graphics recovery outcome", () => {
  const options = (extra: Partial<Parameters<typeof recoverGraphics>[1]> = {}) => {
    const preferred: boolean[] = [];
    return { preferred, options: { webgl: false, fallback: true, failed: () => {}, wait: async () => {}, prefer: (on: boolean) => { preferred.push(on); }, ...extra } };
  };

  test("a rebuild that succeeds on a retry keeps the session and leaves WebGPU preferred", async () => {
    const { preferred, options: o } = options();
    let attempts = 0;
    const result = await recoverGraphics(async () => { if (++attempts < 3) throw new Error("lost again"); }, o);
    expect(result).toEqual({ end: "restored" });
    expect(preferred).toEqual([]);
  });

  test("WebGPU that cannot start again hands the next load to WebGL2 after every attempt", async () => {
    const { preferred, options: o } = options();
    let attempts = 0;
    const cause = new Error("no adapter");
    const result = await recoverGraphics(async () => { attempts++; throw new RendererStartFailed("start", { cause }); }, o);
    expect(result.end).toBe("webgl2");
    expect(attempts).toBe(3);
    expect(preferred).toEqual([true]);
  });

  test("WebGPU lost again after it started ends at Reload, never the WebGL2 handoff", async () => {
    const { preferred, options: o } = options();
    const result = await recoverGraphics(async attempt => {
      if (attempt === 1) throw new RendererStartFailed("start");
      throw new Error("The WebGPU device was lost again while it was being rebuilt.");
    }, o);
    expect(result.end).toBe("reload");
    expect(preferred).toEqual([]);
  });

  test("WebGL2 that cannot come back offers Reload and does not switch backends", async () => {
    const { preferred, options: o } = options({ webgl: true });
    const result = await recoverGraphics(async () => { throw new RendererStartFailed("start"); }, o);
    expect(result.end).toBe("reload");
    expect(preferred).toEqual([]);
  });
});
