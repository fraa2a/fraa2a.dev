// Minimal WebGL layer in CSS pixel space: round points for the swarm, and the relief's columns, whose
// geometry is built once and moved on the GPU.
import { VERTEX, type View, type buildMesh } from './relief.ts'

// Dot layout: x, y, depth, size, r, g, b, a.
const STRIDE = 8

const DOT_VERT = `
attribute vec3 p;
attribute float s;
attribute vec4 c;
uniform vec2 screen;
uniform float dpr;
varying vec4 v;
varying float px;
void main() {
  gl_Position = vec4(p.x / screen.x * 2.0 - 1.0, 1.0 - p.y / screen.y * 2.0, p.z, 1.0);
  px = s * dpr;
  gl_PointSize = px + 1.0;
  v = c;
}`

const DOT_FRAG = `
precision mediump float;
varying vec4 v;
varying float px;
void main() {
  float d = length(gl_PointCoord - 0.5) * (px + 1.0);
  float a = v.a * clamp(px * 0.5 + 0.5 - d, 0.0, 1.0);
  if (a < 0.004) discard;
  gl_FragColor = vec4(v.rgb * a, a);
}`

// repeats `heightAt` and `raw` of relief.ts
const COLUMN_VERT = `
attribute vec4 cell;
attribute vec4 corner;
attribute vec3 color;
attribute vec3 face;
uniform vec2 screen;
uniform float alpha, selected, edges, rise, weeks;
uniform vec4 cam;
uniform vec3 fit;
varying vec4 v;

float tall(float height, float week) {
  float k = clamp((rise - 0.2 - week / weeks * 0.3) / 0.24, 0.0, 1.0) - 1.0;
  return 0.08 + (height - 0.08) * (1.0 + 2.4 * k * k * k + 1.4 * k * k);
}

// screen x, y and clip depth
vec3 place(vec3 w) {
  float x1 = w.x * cam.y - w.z * cam.x;
  float z1 = w.x * cam.x + w.z * cam.y;
  float d = z1 * cam.w + w.y * cam.z;
  float scale = 110.0 / (110.0 - d) * fit.z;
  return vec3(fit.xy + vec2(x1, z1 * cam.z - w.y * cam.w) * scale, -d / 200.0);
}

void main() {
  bool picked = abs(face.z - selected) < 0.5;
  bool top = face.x == 0.0 && face.y == 0.0;
  vec3 rgb = picked ? vec3(0.95) : color;
  float a = alpha;
  if (edges > 0.5) {
    a *= picked ? 1.0 : (0.35 + clamp(rise * 2.0, 0.0, 1.0) * 0.35) * corner.w;
  } else {
    rgb *= picked && top ? 1.0 : corner.w;
  }
  vec3 p = place(vec3(cell.x + corner.x, corner.z * tall(cell.z, cell.w), cell.y + corner.y));
  gl_Position = vec4(p.x / screen.x * 2.0 - 1.0, 1.0 - p.y / screen.y * 2.0, p.z - edges * 0.001, 1.0);
  // sides turned away from the camera collapse, so nothing shows through while the columns fade
  if ((edges < 0.5 && !top && face.y * cam.y + face.x * cam.x <= 0.0) || a <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  v = vec4(rgb, a);
}`

const COLUMN_FRAG = `
precision mediump float;
varying vec4 v;
void main() {
  gl_FragColor = vec4(v.rgb * v.a, v.a);
}`

export class Batch {
  data: Float32Array
  count = 0
  constructor(capacity: number) {
    this.data = new Float32Array(capacity * STRIDE)
  }
  clear() {
    this.count = 0
  }
  push(x: number, y: number, z: number, s: number, r: number, g: number, b: number, a: number) {
    const i = this.count * STRIDE
    if (i >= this.data.length) return
    const d = this.data
    d[i] = x
    d[i + 1] = y
    d[i + 2] = z
    d[i + 3] = s
    d[i + 4] = r
    d[i + 5] = g
    d[i + 6] = b
    d[i + 7] = a
    this.count++
  }
}

export function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { antialias: true, alpha: true, powerPreference: 'low-power' })
  if (!gl) return null

  function createProgram(vert: string, frag: string, layout: [string, number][]) {
    const program = gl!.createProgram()!
    for (const [type, source] of [[gl!.VERTEX_SHADER, vert], [gl!.FRAGMENT_SHADER, frag]] as const) {
      const shader = gl!.createShader(type)!
      gl!.shaderSource(shader, source)
      gl!.compileShader(shader)
      gl!.attachShader(program, shader)
    }
    gl!.linkProgram(program)
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) return null
    let offset = 0
    const attributes = layout.map(([name, size]) => {
      const attribute = { at: gl!.getAttribLocation(program, name), size, offset }
      offset += size
      return attribute
    })
    const uniforms = new Map<string, WebGLUniformLocation | null>()
    const uniform = (name: string) => {
      if (!uniforms.has(name)) uniforms.set(name, gl!.getUniformLocation(program, name))
      return uniforms.get(name)!
    }
    return { program, attributes, stride: offset * 4, uniform }
  }

  const dots = createProgram(DOT_VERT, DOT_FRAG, [['p', 3], ['s', 1], ['c', 4]])
  const column = createProgram(COLUMN_VERT, COLUMN_FRAG, [['cell', 4], ['corner', 4], ['color', 3], ['face', 3]])
  if (!dots || !column) return null

  const swarm = gl.createBuffer()
  const faces = gl.createBuffer()
  const edges = gl.createBuffer()
  let faceCount = 0
  let edgeCount = 0
  let width = 0
  let height = 0
  let dpr = 1
  let enabled: number[] = []

  // binds the program to the buffer that is bound
  function use(p: NonNullable<typeof dots>) {
    for (const at of enabled) gl!.disableVertexAttribArray(at)
    gl!.useProgram(p.program)
    enabled = []
    for (const a of p.attributes) {
      gl!.enableVertexAttribArray(a.at)
      gl!.vertexAttribPointer(a.at, a.size, gl!.FLOAT, false, p.stride, a.offset * 4)
      enabled.push(a.at)
    }
    gl!.uniform2f(p.uniform('screen'), width, height)
  }

  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.depthFunc(gl.LEQUAL)

  return {
    resize(nextWidth: number, nextHeight: number, nextDpr: number) {
      width = nextWidth
      height = nextHeight
      dpr = nextDpr
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      gl.viewport(0, 0, canvas.width, canvas.height)
    },
    clear() {
      gl.depthMask(true)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    },
    setColumns(mesh: ReturnType<typeof buildMesh>) {
      gl.bindBuffer(gl.ARRAY_BUFFER, faces)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.faces, gl.STATIC_DRAW)
      gl.bindBuffer(gl.ARRAY_BUFFER, edges)
      gl.bufferData(gl.ARRAY_BUFFER, mesh.edges, gl.STATIC_DRAW)
      faceCount = mesh.faces.length / VERTEX
      edgeCount = mesh.edges.length / VERTEX
    },
    drawColumns(view: View, rise: number, weeks: number, alpha: number, selected: number) {
      gl.enable(gl.DEPTH_TEST)
      for (const [buffer, count, lines] of [[faces, faceCount, 0], [edges, edgeCount, 1]] as const) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
        use(column)
        gl.uniform1f(column.uniform('rise'), rise)
        gl.uniform1f(column.uniform('weeks'), weeks)
        gl.uniform4f(column.uniform('cam'), view.sin, view.cos, view.sinP, view.cosP)
        gl.uniform3f(column.uniform('fit'), view.ox, view.oy, view.scale)
        gl.uniform1f(column.uniform('alpha'), alpha)
        gl.uniform1f(column.uniform('selected'), selected)
        gl.uniform1f(column.uniform('edges'), lines)
        gl.drawArrays(lines ? gl.LINES : gl.TRIANGLES, 0, count)
      }
    },
    drawDots(batch: Batch, depth: boolean) {
      if (!batch.count) return
      if (depth) gl.enable(gl.DEPTH_TEST)
      else gl.disable(gl.DEPTH_TEST)
      gl.bindBuffer(gl.ARRAY_BUFFER, swarm)
      gl.bufferData(gl.ARRAY_BUFFER, batch.data.subarray(0, batch.count * STRIDE), gl.DYNAMIC_DRAW)
      use(dots)
      gl.uniform1f(dots.uniform('dpr'), dpr)
      gl.drawArrays(gl.POINTS, 0, batch.count)
    },
    destroy() {
      for (const buffer of [swarm, faces, edges]) gl.deleteBuffer(buffer)
      gl.deleteProgram(dots.program)
      gl.deleteProgram(column.program)
    },
  }
}
