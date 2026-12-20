import { expect, test } from "bun:test";
import { compose, shaderForFeatures, wgsl } from "../../src/engine/shader";

test("compose lifts each module's global directives to the top of the shader, once", () => {
  const half = wgsl("half", "enable f16;\nfn h(x: f16) -> f16 { return x; }");
  const lanes = wgsl("lanes", "enable subgroups;\nenable f16;\nfn l() -> u32 { return subgroupAdd(1u); }", [half]);
  const code = compose("diagnostic(off, derivative_uniformity);\n@compute @workgroup_size(1) fn main() {}", [lanes]);
  const lines = code.split("\n");
  expect(lines.slice(0, 3)).toEqual(["enable f16;", "enable subgroups;", "diagnostic(off, derivative_uniformity);"]);
  expect(lines.filter(line => line.startsWith("enable ")).length).toBe(2);
  expect(code.indexOf("fn h")).toBeLessThan(code.indexOf("fn l"));
  expect(code).toContain("@compute @workgroup_size(1) fn main() {}");
});

test("core shaders widen half precision without moving source offsets or changing comments", () => {
  const code = "enable f16;\n// f16 vec3h 0.5h\n/* vec4h */\nalias p = f16;\nfn shade(x: vec3h) -> vec3h { return x * 0.5h + vec3h(1e-2h); }\n";
  const core = shaderForFeatures(code, new Set());
  expect(core).toBe("           \n// f16 vec3h 0.5h\n/* vec4h */\nalias p = f32;\nfn shade(x: vec3f) -> vec3f { return x * 0.5f + vec3f(1e-2f); }\n");
  expect(shaderForFeatures(code, new Set(["shader-f16"]))).toBe(code);
});
