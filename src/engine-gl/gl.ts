// WebGL2 plumbing the compatibility renderer shares: programs from GLSL, their uniforms by name, and textures.

/** Programs whose compile and link are issued and not yet asked after (`startPrograms`). */
export interface ProgramBuild {
  readonly label: string;
  readonly program: WebGLProgram;
  readonly shaders: readonly { type: GLenum; shader: WebGLShader }[];
}

/** KHR_parallel_shader_compile's COMPLETION_STATUS_KHR. */
const COMPLETION_STATUS = 0x91b1;

/**
 * Issues every program's compile and link without asking after any status, so a driver with KHR_parallel_shader_compile
 * builds them at once, in the background: `programDone` asks without waiting, `finishProgram` takes one built.
 */
export function startPrograms(gl: WebGL2RenderingContext, sources: readonly { label: string; vertex: string; fragment: string }[]): ProgramBuild[] {
  gl.getExtension("KHR_parallel_shader_compile");
  return sources.map(({ label, vertex, fragment }) => {
    const program = gl.createProgram();
    const shaders = ([[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const).map(([type, source]) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      return { type, shader };
    });
    gl.linkProgram(program);
    return { label, program, shaders };
  });
}

/** Whether the driver builds programs in the background (KHR_parallel_shader_compile): without it, asking after a program is what builds it. */
export function compilesInParallel(gl: WebGL2RenderingContext): boolean {
  return gl.getExtension("KHR_parallel_shader_compile") !== null;
}

/** Whether a started program is built, asking nothing that waits for it (true where the driver cannot tell: finishing it is what builds it). */
export function programDone(gl: WebGL2RenderingContext, { program }: ProgramBuild): boolean {
  return !compilesInParallel(gl) || gl.getProgramParameter(program, COMPLETION_STATUS) === true;
}

/** The started program, built: waits for it where it is not; a compile or link error throws with the driver's log. */
export function finishProgram(gl: WebGL2RenderingContext, { label, program, shaders }: ProgramBuild): WebGLProgram {
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
  for (const { type, shader } of shaders)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`${label} ${type === gl.VERTEX_SHADER ? "vertex" : "fragment"} shader: ${gl.getShaderInfoLog(shader)}`);
  throw new Error(`${label}: ${gl.getProgramInfoLog(program)}`);
}

/**
 * Compiles and links programs together: every compile and link is issued before any status is asked, so a driver
 * with KHR_parallel_shader_compile builds them at once. A compile or link error throws with the driver's log.
 */
export function createPrograms(gl: WebGL2RenderingContext, sources: readonly { label: string; vertex: string; fragment: string }[]): WebGLProgram[] {
  return startPrograms(gl, sources).map(build => finishProgram(gl, build));
}

/** A program's active uniforms by name (an array by its bare name). */
export function uniformsOf(gl: WebGL2RenderingContext, program: WebGLProgram): Record<string, WebGLUniformLocation> {
  const out: Record<string, WebGLUniformLocation> = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(program, i)!.name.replace(/\[0\]$/, "");
    const location = gl.getUniformLocation(program, name);
    if (location) out[name] = location;
  }
  return out;
}

/** A texture of `target` on its own unit, sampled as the arguments say; left bound on that unit. */
export function createTexture(gl: WebGL2RenderingContext, unit: number, target: GLenum, filter: "nearest" | "linear" | "mipmap"): WebGLTexture {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(target, texture);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter === "nearest" ? gl.NEAREST : filter === "linear" ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter === "nearest" ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, filter === "mipmap" ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, filter === "mipmap" ? gl.REPEAT : gl.CLAMP_TO_EDGE);
  return texture;
}

/** Fetches an image as a bitmap at `size` (square when given), its alpha and colours as stored. */
export async function loadBitmap(url: string, size?: number): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return createImageBitmap(await response.blob(), {
    colorSpaceConversion: "none", premultiplyAlpha: "none", ...(size ? { resizeWidth: size, resizeHeight: size, resizeQuality: "high" as const } : {}),
  });
}
