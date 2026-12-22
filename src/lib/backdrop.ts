// Paints the word backdrop: on the GPU, or as one still frame on a 2D canvas without WebGL2.
// Lengths are CSS pixels; the canvas holds `ratio` device pixels for each.
import { createProgram, isCompiled, type Program } from './program.ts'

export type Layout = { width: number; height: number; ratio: number; cellW: number; cellH: number; size: number }
/** `light` fades the pointer's light in and out where it is. */
export type Frame = { time: number; scroll: number; x: number; y: number; light: number }
export type Painter = {
  resize: (layout: Layout) => void
  draw: (frame: Frame) => void
  destroy: () => void
}

// three lanes of giant words; a lane takes the next name each time it comes round
const LANES = 3
const WEIGHTS = [100, 250, 400, 600, 800]
const WHITE = '#f2f2f2'
const ACCENT = '#a3b4ff'
const GIANT_ALPHA = 0.085

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]
const font = (weight: number, size: number) => `${weight} ${size}px "JetBrains Mono", monospace`
const giantSize = (layout: Layout) => Math.max(160, layout.width * 0.2)

/** Where the outlined word of each lane is, far behind and with the strongest parallax. */
function giantLanes(names: string[], layout: Layout, frame: Frame) {
  const { width, height } = layout
  const size = giantSize(layout)
  const span = height * 1.9
  const travel = width + Math.max(...names.map((name) => name.length)) * size * 0.6
  return Array.from({ length: LANES }, (_, i) => {
    const distance = frame.time * (9 + i * 4) + frame.scroll * 0.12 + i * width * 0.6
    const phase = distance % travel
    const y = ((((i * span) / LANES + height * 0.25 - frame.scroll * 0.22) % span) + span) % span
    return {
      word: names[(i + Math.floor(distance / travel) * LANES) % names.length],
      // even lanes move left, odd lanes right
      left: (imageWidth: number) => (i % 2 ? phase - imageWidth : width - phase),
      top: y - Math.ceil(size * 1.3) / 2 - height * 0.3,
    }
  })
}

/** A canvas with one outlined word, drawn `scale` times its size on the page. */
function drawGiant(word: string, size: number, scale: number) {
  const canvas = document.createElement('canvas')
  const g = canvas.getContext('2d')!
  g.font = font(800, size)
  const width = Math.ceil(g.measureText(word).width + 8)
  const height = Math.ceil(size * 1.3)
  canvas.width = Math.ceil(width * scale)
  canvas.height = Math.ceil(height * scale)
  g.scale(scale, scale)
  g.font = font(800, size)
  g.textBaseline = 'middle'
  g.strokeStyle = '#fff'
  g.lineWidth = 1
  g.strokeText(word, 4, height / 2)
  return { canvas, width: canvas.width / scale, height: canvas.height / scale }
}

/** Every character in every weight: a column each, a row per weight. */
function drawAtlas(chars: string[], { ratio, cellW, cellH, size }: Layout) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(chars.length * cellW * ratio)
  canvas.height = Math.ceil(WEIGHTS.length * cellH * ratio)
  const a = canvas.getContext('2d')!
  a.scale(ratio, ratio)
  a.fillStyle = '#fff'
  a.textAlign = 'center'
  a.textBaseline = 'middle'
  WEIGHTS.forEach((weight, row) => {
    a.font = font(weight, size)
    chars.forEach((char, col) => a.fillText(char, col * cellW + cellW / 2, row * cellH + cellH / 2))
  })
  return canvas
}

// one instance per character cell of the running lines
const LINES_VERTEX = `#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D line;
uniform vec2 view, cell, slot, lens;
uniform float time, lift, light;
uniform int cols, firstRow;
uniform vec3 white, accent;
out vec2 uv;
flat out vec4 ink;

void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  int r = firstRow + gl_InstanceID / cols;
  int c = gl_InstanceID % cols - 1;
  float y = float(r) * cell.y - lift;
  float drift = time * ((r & 1) != 0 ? 5.0 : -4.0) + float(r) * 137.0;
  float shift = floor(drift / cell.x);
  float x = float(c) * cell.x + drift - shift * cell.x;
  int count = textureSize(line, 0).x;
  int at = c - int(shift) + r * 11;
  at -= count * int(floor((float(at) + 0.5) / float(count)));
  uint col = texelFetch(line, ivec2(at, 0), 0).r;

  // a slow swell, and the light around the pointer
  float wave = sin(x * 0.0052 + y * 0.0034 - time * 0.55) * sin(y * 0.0071 - x * 0.0019 + time * 0.31);
  float crest = max(0.0, wave);
  float near = max(0.0, 1.0 - distance(vec2(x, y), lens) / 190.0) * light;
  float level = min(4.0, floor(crest * 3.0 + near * 4.0 + 0.5));
  float alpha = 0.035 + crest * crest * 0.12 + near * near * 0.42;
  ink = vec4(near > 0.25 || crest > 0.72 ? accent : white, 1.0) * alpha;
  uv = (vec2(col, level) + corner) * slot;

  vec2 p = vec2(x, y - near * 5.0) + (corner - 0.5) * cell;
  // 255 is a space: nothing to draw
  gl_Position = col == 255u ? vec4(2.0, 2.0, 0.0, 1.0) : vec4(p / view * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`

// one quad per giant word
const GIANT_VERTEX = `#version 300 es
precision highp float;
uniform vec2 view;
uniform vec4 rect, color;
out vec2 uv;
flat out vec4 ink;

void main() {
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  ink = color;
  gl_Position = vec4((rect.xy + uv * rect.zw) / view * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`

const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D glyphs;
in highp vec2 uv;
flat in vec4 ink;
out vec4 color;

void main() {
  color = ink * texture(glyphs, uv).r;
}`

function texture(gl: WebGL2RenderingContext, filter: number) {
  const made = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, made)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return made
}

/** Uploads the coverage of white text as a one channel texture. */
function upload(gl: WebGL2RenderingContext, target: WebGLTexture, image: HTMLCanvasElement) {
  gl.bindTexture(gl.TEXTURE_2D, target)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, image)
}

/** Null without WebGL2. Nothing is drawn before `onReady`, which runs again after a lost context comes back. */
export function createGpuPainter(canvas: HTMLCanvasElement, line: string, names: string[], onReady: () => void): Painter | null {
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false })
  if (!gl) return null
  const chars = [...new Set(line)].filter((char) => char !== ' ')
  const codes = Uint8Array.from(line, (char) => (char === ' ' ? 255 : chars.indexOf(char)))
  let layout: Layout | null = null

  function build(lines: Program, giant: Program) {
    const atlas = texture(gl!, gl!.LINEAR)
    const lanes = Array.from({ length: LANES }, () => ({ image: texture(gl!, gl!.LINEAR), word: '', width: 0, height: 0 }))
    // the line of text, one glyph column per character; it stays on unit 1
    gl!.activeTexture(gl!.TEXTURE1)
    texture(gl!, gl!.NEAREST)
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 1)
    gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R8UI, codes.length, 1, 0, gl!.RED_INTEGER, gl!.UNSIGNED_BYTE, codes)
    gl!.activeTexture(gl!.TEXTURE0)
    gl!.useProgram(lines.program)
    gl!.uniform1i(lines.uniform('line'), 1)
    gl!.uniform3f(lines.uniform('white'), ...rgb(WHITE))
    gl!.uniform3f(lines.uniform('accent'), ...rgb(ACCENT))
    gl!.enable(gl!.BLEND)
    gl!.blendFunc(gl!.ONE, gl!.ONE_MINUS_SRC_ALPHA)
    const u = {
      view: lines.uniform('view'),
      lens: lines.uniform('lens'),
      time: lines.uniform('time'),
      lift: lines.uniform('lift'),
      light: lines.uniform('light'),
      cols: lines.uniform('cols'),
      firstRow: lines.uniform('firstRow'),
      cell: lines.uniform('cell'),
      slot: lines.uniform('slot'),
      giantView: giant.uniform('view'),
      rect: giant.uniform('rect'),
      color: giant.uniform('color'),
    }
    return { lines: lines.program, giant: giant.program, atlas, lanes, u, max: gl!.getParameter(gl!.MAX_TEXTURE_SIZE) as number }
  }

  let gpu: ReturnType<typeof build> | null = null
  let waiting = 0
  function prepare() {
    gpu = null
    const lines = createProgram(gl!, LINES_VERTEX, FRAGMENT)
    const giant = createProgram(gl!, GIANT_VERTEX, FRAGMENT)
    const check = () => {
      if (!isCompiled(gl!, lines) || !isCompiled(gl!, giant)) {
        waiting = requestAnimationFrame(check)
        return
      }
      gpu = build(lines, giant)
      if (layout) resize(layout)
      onReady()
    }
    cancelAnimationFrame(waiting)
    waiting = requestAnimationFrame(check)
  }
  prepare()

  function resize(next: Layout) {
    layout = next
    const { width, height, ratio, cellW, cellH } = next
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    if (!gpu) return
    gl!.viewport(0, 0, canvas.width, canvas.height)
    const image = drawAtlas(chars, next)
    upload(gl!, gpu.atlas, image)
    gl!.useProgram(gpu.lines)
    gl!.uniform2f(gpu.u.view, canvas.width / ratio, canvas.height / ratio)
    gl!.uniform2f(gpu.u.cell, cellW, cellH)
    gl!.uniform2f(gpu.u.slot, (cellW * ratio) / image.width, (cellH * ratio) / image.height)
    gl!.useProgram(gpu.giant)
    gl!.uniform2f(gpu.u.giantView, canvas.width / ratio, canvas.height / ratio)
    for (const lane of gpu.lanes) lane.word = ''
  }

  function draw(frame: Frame) {
    if (!layout || !gpu || gl!.isContextLost()) return
    const { width, height, cellW, cellH } = layout
    const size = giantSize(layout)
    const { u, lanes, max } = gpu
    gl!.clear(gl!.COLOR_BUFFER_BIT)

    gl!.useProgram(gpu.giant)
    gl!.uniform4f(u.color, ...(rgb(ACCENT).map((v) => v * GIANT_ALPHA) as [number, number, number]), GIANT_ALPHA)
    giantLanes(names, layout, frame).forEach((place, i) => {
      const lane = lanes[i]
      if (lane.word !== place.word) {
        // very wide screens: a smaller image, stretched back by the quad
        const image = drawGiant(place.word, size, Math.min(1, max / (place.word.length * size)))
        upload(gl!, lane.image, image.canvas)
        lane.word = place.word
        lane.width = image.width
        lane.height = image.height
      }
      gl!.bindTexture(gl!.TEXTURE_2D, lane.image)
      gl!.uniform4f(u.rect, place.left(lane.width), place.top, lane.width, lane.height)
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4)
    })

    const lift = frame.scroll * 0.07
    const rows = Math.ceil(height / cellH) + 2
    const cols = Math.ceil(width / cellW) + 3
    gl!.useProgram(gpu.lines)
    gl!.bindTexture(gl!.TEXTURE_2D, gpu.atlas)
    gl!.uniform2f(u.lens, frame.x, frame.y)
    gl!.uniform1f(u.time, frame.time)
    gl!.uniform1f(u.lift, lift)
    gl!.uniform1f(u.light, frame.light)
    gl!.uniform1i(u.cols, cols)
    gl!.uniform1i(u.firstRow, Math.floor(lift / cellH))
    gl!.drawArraysInstanced(gl!.TRIANGLE_STRIP, 0, 4, rows * cols)
  }

  const lost = (event: Event) => event.preventDefault()
  canvas.addEventListener('webglcontextlost', lost)
  canvas.addEventListener('webglcontextrestored', prepare)

  return {
    resize,
    draw,
    destroy() {
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', prepare)
      cancelAnimationFrame(waiting)
    },
  }
}

/** The same picture without the pointer light, drawn once per size. */
export function createStillPainter(canvas: HTMLCanvasElement, line: string, names: string[]): Painter | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  let layout: Layout | null = null

  return {
    resize(next) {
      layout = next
      canvas.width = Math.round(next.width * next.ratio)
      canvas.height = Math.round(next.height * next.ratio)
    },
    draw(frame) {
      if (!layout) return
      const { width, height, ratio, cellW, cellH, size } = layout
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.clearRect(0, 0, width, height)

      ctx.globalAlpha = GIANT_ALPHA
      ctx.strokeStyle = ACCENT
      ctx.textBaseline = 'middle'
      ctx.textAlign = 'left'
      ctx.font = font(800, giantSize(layout))
      for (const place of giantLanes(names, layout, frame)) {
        const span = ctx.measureText(place.word).width + 8
        ctx.strokeText(place.word, place.left(span) + 4, place.top + (giantSize(layout) * 1.3) / 2)
      }

      ctx.textAlign = 'center'
      for (let r = 0; r < Math.ceil(height / cellH) + 2; r++) {
        const y = r * cellH
        const drift = frame.time * (r % 2 ? 5 : -4) + r * 137
        const shift = Math.floor(drift / cellW)
        for (let c = -1; c < Math.ceil(width / cellW) + 2; c++) {
          const char = line[(((c - shift + r * 11) % line.length) + line.length) % line.length]
          const x = c * cellW + drift - shift * cellW
          const wave = Math.sin(x * 0.0052 + y * 0.0034 - frame.time * 0.55) * Math.sin(y * 0.0071 - x * 0.0019 + frame.time * 0.31)
          const crest = Math.max(0, wave)
          ctx.globalAlpha = 0.035 + crest * crest * 0.12
          ctx.fillStyle = crest > 0.72 ? ACCENT : WHITE
          ctx.font = font(WEIGHTS[Math.round(crest * 3)], size)
          ctx.fillText(char, x, y)
        }
      }
      ctx.globalAlpha = 1
    },
    destroy() {},
  }
}
