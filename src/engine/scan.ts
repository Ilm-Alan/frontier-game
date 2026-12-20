// Hillis–Steele workgroup prefix sums in local-invocation order, using only core WebGPU.
import { wgsl } from "./shader";

export const scanModule = wgsl("workgroup scan", /* wgsl */ `
var<workgroup> scanValues: array<u32, 256>;

/**
 * The sum before local invocation \`lane\` (x) and over the workgroup (y). Every invocation calls from uniform
 * control flow with its local index and the same workgroup size (at most 256). The final barrier permits reuse.
 */
fn scanExclusive(value: u32, lane: u32, size: u32) -> vec2u {
  scanValues[lane] = value;
  workgroupBarrier();
  for (var offset = 1u; offset < size; offset *= 2u) {
    var earlier = 0u;
    if (lane >= offset) { earlier = scanValues[lane - offset]; }
    workgroupBarrier();
    scanValues[lane] += earlier;
    workgroupBarrier();
  }
  let result = vec2u(scanValues[lane] - value, scanValues[size - 1u]);
  workgroupBarrier();
  return result;
}
`);
