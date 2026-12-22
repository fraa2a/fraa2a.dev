// The dots, computed on the GPU. A shape is a buffer written once; a frame only sets uniforms.
import { createProgram } from '../program.ts'
import { SCENE } from './relief.ts'

export type Kind = 'photo' | 'tools' | 'relief' | 'text'
const KINDS: Kind[] = ['photo', 'tools', 'relief', 'text']

// Floats per dot: place (4), colour (4), size (1). The place is x, y on the page and an icon's index,
// or x, z on the relief with the height and week of the column below.
export const DOT = 9

const createVertex = (tools: number) => `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 fromPlace;
layout(location = 1) in vec4 fromInk;
layout(location = 2) in float fromSize;
layout(location = 3) in vec4 toPlace;
layout(location = 4) in vec4 toInk;
layout(location = 5) in float toSize;
layout(location = 6) in vec2 seed; // delay, phase
layout(location = 7) in vec4 heldDot;
layout(location = 8) in vec4 heldInk;
layout(location = 9) in vec4 spring; // offset, velocity
${SCENE}
uniform float dpr, time, scan, morph, flight;
uniform vec2 scroll;
uniform ivec2 kinds;
uniform float glow[${tools}];
uniform int hovered;
uniform vec4 push; // pointer x, y, radius (0 while the springs rest), 1 while it pushes
uniform vec2 pace; // frame length in 60ths of a second, damping over it
uniform bool spectrum;
out vec4 ink;
out float pixels;
out vec4 nextSpring;
out vec4 lastDot;
out vec4 lastInk;

const vec3 WHITE = vec3(0.95);
const vec3 ACCENT = vec3(0.64, 0.706, 1.0);
const vec3 SPECTRUM[6] = vec3[6](
  vec3(1.0, 0.09, 0.27), vec3(1.0, 0.57, 0.0), vec3(0.95, 1.0, 0.0),
  vec3(0.0, 1.0, 0.62), vec3(0.0, 0.78, 1.0), vec3(0.48, 0.3, 1.0)
);
const float PI = 3.141592653589793;

// 1024 steps a turn: the swirls were tuned on this grain
float wave(float angle) { return sin(trunc(angle * 512.0 / PI) * PI / 512.0); }
vec2 turn(float angle) { return vec2(wave(angle + PI / 2.0), wave(angle)); }

// each dot leaves at its own time
float progress(float t) {
  t = clamp((t - seed.x * 0.4) / 0.6, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
vec2 swirl(float t) { return turn(seed.y + t * 3.0) * wave(t * PI) * (30.0 + seed.x * 120.0); }

// where a dot is on the screen in one shape
vec3 locate(int kind, vec4 place, float top, inout vec4 color) {
  if (kind == ${KINDS.indexOf('relief')}) return project(vec3(place.x, tall(place.z, place.w) + 0.04, place.y)) - vec3(0.0, 0.0, 0.002);
  float x = place.x;
  float y = place.y;
  // breathing moves neighbours together, so they never touch
  vec3 at = vec3(x + wave(time * 0.9 + x * 0.05 + y * 0.08) * 0.5, y - top + turn(time * 0.7 + x * 0.07 - y * 0.04).x * 0.5, 0.0);
  if (kind == ${KINDS.indexOf('tools')}) {
    float lit = glow[int(place.z)];
    // a hovered icon ripples
    if (lit > 0.01) {
      color.rgb = mix(color.rgb, WHITE, lit * 0.18);
      at.y += wave(time * 5.0 - x * 0.09) * lit * 1.6;
    }
  } else if (kind == ${KINDS.indexOf('text')}) {
    // a slow scan line crosses the letters
    color.rgb = mix(color.rgb, ACCENT, max(0.0, 1.0 - abs(x + mod(y, 400.0) * 0.35 - scan) / 60.0));
  }
  return at;
}

void main() {
  ink = fromInk;
  float size = fromSize;
  vec3 at = locate(kinds.x, fromPlace, scroll.x, ink);
  if (morph > 0.0) {
    vec4 color = toInk;
    vec3 to = locate(kinds.y, toPlace, scroll.y, color);
    float t = progress(morph);
    at = vec3(mix(at.xy, to.xy, t) + swirl(t), t > 0.98 ? to.z : t < 0.02 ? at.z : 0.0);
    ink = mix(ink, color, t);
    size = mix(size, toSize, t);
    // thinner while crossing the text
    ink.a *= 1.0 - wave(t * PI) * 0.5;
  }
  if (flight >= 0.0) {
    float t = progress(flight);
    if (t < 1.0) {
      at = vec3(mix(heldDot.xy, at.xy, t) + swirl(t), 0.0);
      ink = mix(heldInk, ink, t);
      size = mix(heldDot.z, size, t);
      ink.a *= 1.0 - wave(t * PI) * 0.4;
    }
  }
  lastDot = vec4(at.xy, size, 0.0);
  lastInk = ink;

  // the pointer pushes dots aside; a spring brings them home
  nextSpring = spring;
  if (push.z > 0.0) {
    vec2 offset = spring.xy;
    vec2 speed = spring.zw;
    vec2 away = at.xy + offset - push.xy;
    float far = length(away);
    if (push.w > 0.0 && far < push.z && far > 0.1) {
      float force = 1.0 - far / push.z;
      // the icon being looked at gives way less, so it stays itself
      speed += away / far * force * force * 3.2 * pace.x * (hovered >= 0 && int(fromPlace.z) == hovered ? 0.3 : 1.0);
    }
    speed = (speed - offset * 0.045 * pace.x) * pace.y;
    offset += speed * pace.x;
    nextSpring = vec4(offset, speed);
    at.xy += offset;
  }

  if (spectrum) ink.rgb = SPECTRUM[int(mod((at.x + at.y) / 90.0 - time * 3.0, 6.0))];
  pixels = size * dpr;
  gl_PointSize = pixels + 1.0;
  gl_Position = at.y < -20.0 || at.y > screen.y + 20.0 ? vec4(2.0, 2.0, 2.0, 1.0) : toClip(at);
}`

const FRAGMENT = `#version 300 es
precision mediump float;
in vec4 ink;
in float pixels;
out vec4 color;
void main() {
  float far = length(gl_PointCoord - 0.5) * (pixels + 1.0);
  float alpha = ink.a * clamp(pixels * 0.5 + 0.5 - far, 0.0, 1.0);
  if (alpha < 0.004) discard;
  color = vec4(ink.rgb * alpha, alpha);
}`

export type SwarmFrame = {
  /** Shapes the dots are between, the scroll each is seen from, and how far along they are. */
  from: { shape: number; kind: Kind; scroll: number }
  to: { shape: number; kind: Kind; scroll: number }
  morph: number
  /** Progress of a flight from the held dots, or -1. */
  flight: number
  time: number
  scan: number
  glow: Float32Array
  hovered: number
  spectrum: boolean
  pointer: { x: number; y: number; radius: number; pushes: boolean }
  step: number
  damping: number
}

export function createSwarm(gl: WebGL2RenderingContext, delay: Float32Array, phase: Float32Array, tools: number) {
  const count = delay.length
  const program = createProgram(gl, createVertex(Math.max(1, tools)), FRAGMENT, ['nextSpring', 'lastDot', 'lastInk'])
  const { uniform } = program

  function createBuffer(data: Float32Array, usage: number) {
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, usage)
    return buffer
  }
  const createState = () => createBuffer(new Float32Array(count * 4), gl.DYNAMIC_COPY)

  const seeds = createBuffer(Float32Array.from({ length: count * 2 }, (_, i) => (i % 2 ? phase : delay)[i >> 1]), gl.STATIC_DRAW)
  // pairs: the first is read while the second is written
  const springs = [createState(), createState()]
  const held = [[createState(), createState()], [createState(), createState()]]
  // takes the outputs a pass does not need
  const unused = [createState(), createState()]
  let shapes: WebGLBuffer[] = []

  const layout = gl.createVertexArray()
  const attached: WebGLBuffer[] = []
  // points the attributes from `first` on at a buffer that holds them side by side
  function attach(first: number, buffer: WebGLBuffer, sizes: number[]) {
    if (attached[first] === buffer) return
    attached[first] = buffer
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    const stride = sizes.reduce((sum, size) => sum + size, 0) * 4
    let offset = 0
    sizes.forEach((size, i) => {
      gl.enableVertexAttribArray(first + i)
      gl.vertexAttribPointer(first + i, size, gl.FLOAT, false, stride, offset)
      offset += size * 4
    })
  }

  const drawDots = () => gl.drawArrays(gl.POINTS, 0, count)
  function drawInto(outputs: WebGLBuffer[]) {
    // a buffer may not be bound twice while it is written
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
    outputs.forEach((buffer, i) => gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, i, buffer))
    gl.beginTransformFeedback(gl.POINTS)
    drawDots()
    gl.endTransformFeedback()
    outputs.forEach((_, i) => gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, i, null))
  }

  return {
    program,
    setShapes(next: Float32Array[]) {
      for (const shape of shapes) gl.deleteBuffer(shape)
      shapes = next.map((dots) => createBuffer(dots, gl.STATIC_DRAW))
    },
    /** Keeps the dots as last drawn, before the pointer's push: a flight starts there. */
    hold() {
      // the uniforms and attributes are still those of the last frame
      gl.useProgram(program.program)
      gl.bindVertexArray(layout)
      gl.enable(gl.RASTERIZER_DISCARD)
      drawInto([unused[0], ...held[1]])
      gl.disable(gl.RASTERIZER_DISCARD)
      gl.bindVertexArray(null)
      held.reverse()
    },
    draw(frame: SwarmFrame, setScene: (uniform: typeof program.uniform) => void, dpr: number) {
      const { from, to, pointer } = frame
      gl.useProgram(program.program)
      gl.bindVertexArray(layout)
      attach(0, shapes[from.shape], [4, 4, 1])
      attach(3, shapes[to.shape], [4, 4, 1])
      attach(6, seeds, [2])
      attach(7, held[0][0], [4])
      attach(8, held[0][1], [4])
      attach(9, springs[0], [4])
      setScene(uniform)
      gl.uniform1f(uniform('dpr'), dpr)
      gl.uniform1f(uniform('time'), frame.time)
      gl.uniform1f(uniform('scan'), frame.scan)
      gl.uniform1f(uniform('morph'), frame.morph)
      gl.uniform1f(uniform('flight'), frame.flight)
      gl.uniform2f(uniform('scroll'), from.scroll, to.scroll)
      gl.uniform2i(uniform('kinds'), KINDS.indexOf(from.kind), KINDS.indexOf(to.kind))
      gl.uniform1fv(uniform('glow'), frame.glow)
      gl.uniform1i(uniform('hovered'), frame.hovered)
      gl.uniform4f(uniform('push'), pointer.x, pointer.y, pointer.radius, pointer.pushes ? 1 : 0)
      gl.uniform2f(uniform('pace'), frame.step, frame.damping)
      gl.uniform1i(uniform('spectrum'), frame.spectrum ? 1 : 0)
      if (pointer.radius) {
        drawInto([springs[1], ...unused])
        springs.reverse()
      } else drawDots()
      gl.bindVertexArray(null)
    },
    destroy() {
      for (const buffer of [seeds, ...springs, ...held.flat(), ...unused, ...shapes]) gl.deleteBuffer(buffer)
      gl.deleteVertexArray(layout)
      gl.deleteProgram(program.program)
    },
  }
}
