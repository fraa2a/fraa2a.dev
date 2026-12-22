// WebGL2 programs that compile in the background, where the browser can do that.

export function createProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string, varyings: string[] = []) {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  if (varyings.length) gl.transformFeedbackVaryings(program, varyings, gl.SEPARATE_ATTRIBS)
  gl.linkProgram(program)

  const places = new Map<string, WebGLUniformLocation | null>()
  function uniform(name: string) {
    if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name))
    return places.get(name)!
  }
  return { program, uniform }
}

export type Program = ReturnType<typeof createProgram>

/** False while the browser still compiles. Using a program before that stalls the page. */
export function isCompiled(gl: WebGL2RenderingContext, { program }: Program): boolean {
  const background = gl.getExtension('KHR_parallel_shader_compile')
  return !background || gl.getProgramParameter(program, background.COMPLETION_STATUS_KHR)
}
