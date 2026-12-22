// Minimal WebGL2 layer in CSS pixel space: the swarm of round dots, and the relief's columns.
import { createProgram, isCompiled } from '../program.ts'
import { SCENE, VERTEX, type View, type buildMesh } from './relief.ts'
import { createSwarm, type SwarmFrame } from './swarm.ts'

const COLUMN_VERTEX = `#version 300 es
precision highp float;
layout(location = 0) in vec4 cell;
layout(location = 1) in vec4 corner;
layout(location = 2) in vec3 color;
layout(location = 3) in vec3 face;
${SCENE}
uniform float alpha, selected, edges;
out vec4 ink;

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
  gl_Position = toClip(project(vec3(cell.x + corner.x, corner.z * tall(cell.z, cell.w), cell.y + corner.y)));
  gl_Position.z -= edges * 0.001;
  // sides turned away from the camera collapse, so nothing shows through while the columns fade
  if ((edges < 0.5 && !top && face.y * cam.y + face.x * cam.x <= 0.0) || a <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  ink = vec4(rgb, a);
}`

const COLUMN_FRAGMENT = `#version 300 es
precision mediump float;
in vec4 ink;
out vec4 color;
void main() {
  color = vec4(ink.rgb * ink.a, ink.a);
}`

/** The year as it stands: camera, scroll progress and number of weeks. */
export type Scene = { view: View; rise: number; weeks: number }

export function createRenderer(canvas: HTMLCanvasElement, delay: Float32Array, phase: Float32Array, tools: number) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, powerPreference: 'low-power' })
  if (!gl) return null

  const swarm = createSwarm(gl, delay, phase, tools)
  const columns = createProgram(gl, COLUMN_VERTEX, COLUMN_FRAGMENT)
  const programs = [swarm.program, columns]

  function createMesh() {
    const layout = gl!.createVertexArray()
    const buffer = gl!.createBuffer()
    gl!.bindVertexArray(layout)
    gl!.bindBuffer(gl!.ARRAY_BUFFER, buffer)
    let offset = 0
    ;[4, 4, 3, 3].forEach((size, at) => {
      gl!.enableVertexAttribArray(at)
      gl!.vertexAttribPointer(at, size, gl!.FLOAT, false, VERTEX * 4, offset)
      offset += size * 4
    })
    gl!.bindVertexArray(null)
    return { layout, buffer, count: 0 }
  }
  const faces = createMesh()
  const edges = createMesh()

  let width = 0
  let height = 0
  let dpr = 1

  const setScene = (scene: Scene | null) => (uniform: typeof columns.uniform) => {
    gl.uniform2f(uniform('screen'), width, height)
    if (!scene) return
    const { view, rise, weeks } = scene
    gl.uniform1f(uniform('rise'), rise)
    gl.uniform1f(uniform('weeks'), weeks)
    gl.uniform4f(uniform('cam'), view.sin, view.cos, view.sinP, view.cosP)
    gl.uniform3f(uniform('fit'), view.ox, view.oy, view.scale)
  }

  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  gl.depthFunc(gl.LEQUAL)

  return {
    isCompiled: () => programs.every((program) => isCompiled(gl, program)),
    isLinked: () => programs.every(({ program }) => gl.getProgramParameter(program, gl.LINK_STATUS)),
    setShapes: swarm.setShapes,
    hold: swarm.hold,
    resize(nextWidth: number, nextHeight: number, nextDpr: number) {
      width = nextWidth
      height = nextHeight
      dpr = nextDpr
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      gl.viewport(0, 0, canvas.width, canvas.height)
    },
    clear() {
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    },
    setColumns(mesh: ReturnType<typeof buildMesh>) {
      for (const [to, data] of [[faces, mesh.faces], [edges, mesh.edges]] as const) {
        gl.bindBuffer(gl.ARRAY_BUFFER, to.buffer)
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
        to.count = data.length / VERTEX
      }
    },
    drawColumns(scene: Scene, alpha: number, selected: number) {
      gl.enable(gl.DEPTH_TEST)
      gl.useProgram(columns.program)
      setScene(scene)(columns.uniform)
      gl.uniform1f(columns.uniform('alpha'), alpha)
      gl.uniform1f(columns.uniform('selected'), selected)
      for (const mesh of [faces, edges]) {
        gl.uniform1f(columns.uniform('edges'), mesh === edges ? 1 : 0)
        gl.bindVertexArray(mesh.layout)
        gl.drawArrays(mesh === edges ? gl.LINES : gl.TRIANGLES, 0, mesh.count)
      }
      gl.bindVertexArray(null)
    },
    drawDots(frame: SwarmFrame, scene: Scene | null) {
      // only the columns can hide a dot
      if (scene) gl.enable(gl.DEPTH_TEST)
      else gl.disable(gl.DEPTH_TEST)
      swarm.draw(frame, setScene(scene), dpr)
    },
    destroy() {
      gl.clear(gl.COLOR_BUFFER_BIT)
      swarm.destroy()
      for (const { layout, buffer } of [faces, edges]) {
        gl.deleteVertexArray(layout)
        gl.deleteBuffer(buffer)
      }
      gl.deleteProgram(columns.program)
    },
  }
}
