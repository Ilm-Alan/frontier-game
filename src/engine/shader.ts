// WGSL modules: named source fragments with dependencies, composed depth-first into one shader, each module once.
// A module may open with global directives (`enable f16;`, `enable subgroups;`, `diagnostic(...)`, `requires ...;`):
// WGSL wants them before any declaration, so `compose` lifts every module's to the top of the shader, each once.
// Pipelines compile asynchronously and are cached by label; a compile error throws with the offending lines.

export interface WgslModule {
  readonly name: string;
  readonly code: string;
  readonly deps?: readonly WgslModule[];
}

export function wgsl(name: string, code: string, deps: readonly WgslModule[] = []): WgslModule {
  return { name, code, deps };
}

/** A global directive line: WGSL allows these only before every declaration. */
const DIRECTIVE = /^\s*(enable|requires|diagnostic)\b[^;]*;\s*$/;

export function compose(entry: string, deps: readonly WgslModule[]): string {
  const seen = new Set<WgslModule>();
  const directives = new Set<string>();
  const parts: string[] = [];
  const body = (code: string) => code.split("\n").filter(line => {
    if (!DIRECTIVE.test(line)) return true;
    directives.add(line.trim());
    return false;
  }).join("\n");
  const visit = (module: WgslModule) => {
    if (seen.has(module)) return;
    seen.add(module);
    for (const dep of module.deps ?? []) visit(dep);
    parts.push(`// ── ${module.name}\n${body(module.code)}`);
  };
  deps.forEach(visit);
  parts.push(body(entry));
  return [...directives, ...parts].join("\n");
}

/** Keep the shader's source positions while widening half precision on core WebGPU devices. */
export function shaderForFeatures(code: string, features: ReadonlySet<string>): string {
  if (features.has("shader-f16") || !/^\s*enable\s+f16\s*;/m.test(code)) return code;
  const widened = code.replace(/^[ \t]*enable[ \t]+f16[ \t]*;[ \t]*$/gm, line => " ".repeat(line.length));
  return widened.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|\b(?:f16|vec[234]h|mat[234]x[234]h)\b|\b(?:0x[\da-f]+(?:\.[\da-f]*)?(?:p[+-]?\d+)?|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)h\b/gi,
    token => token.startsWith("/") ? token : token === "f16" ? "f32" : token.replace(/h$/, "f"),
  );
}

export async function shaderModule(device: GPUDevice, label: string, code: string): Promise<GPUShaderModule> {
  code = shaderForFeatures(code, device.features);
  const module = device.createShaderModule({ label, code });
  const info = await module.getCompilationInfo();
  const errors = info.messages.filter(message => message.type === "error");
  if (errors.length) {
    const lines = code.split("\n");
    const detail = errors.map(error => {
      const context = lines.slice(Math.max(0, error.lineNum - 3), error.lineNum + 1)
        .map((text, i) => `${String(Math.max(1, error.lineNum - 2) + i).padStart(5)} | ${text}`).join("\n");
      return `${label}:${error.lineNum}:${error.linePos} ${error.message}\n${context}`;
    }).join("\n\n");
    throw new Error(`WGSL compile failed\n${detail}`);
  }
  for (const warning of info.messages.filter(message => message.type === "warning"))
    console.warn(`[wgsl] ${label}:${warning.lineNum} ${warning.message}`);
  return module;
}
