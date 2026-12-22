// The contribution year as a landscape: one column per day, projected to screen space.
import type { Day } from '../days.ts'

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const ease = (t: number) => t * t * (3 - 2 * t)

const MAX_HEIGHT = 8
const HALF = 0.39

export type Column = { day: Day; index: number; week: number; wx: number; wz: number; height: number }

export function buildColumns(days: (Day | null)[]) {
  const weeks = Math.ceil(days.length / 7)
  const max = Math.max(1, ...days.map((d) => d?.count ?? 0))
  const columns: Column[] = []
  days.forEach((day, i) => {
    if (!day) return
    const week = Math.floor(i / 7)
    columns.push({
      day,
      index: columns.length,
      week,
      wx: week - (weeks - 1) / 2,
      wz: (i % 7) - 3,
      // square root keeps quiet days visible next to the busiest one
      height: day.count ? 0.35 + Math.sqrt(day.count / max) * MAX_HEIGHT : 0.08,
    })
  })
  return { columns, weeks, max }
}

export type View = {
  yaw: number
  pitch: number
  scale: number
  ox: number
  oy: number
  sin: number
  cos: number
  sinP: number
  cosP: number
}

const CAMERA = 110

function raw(v: View, x: number, y: number, z: number) {
  const x1 = x * v.cos - z * v.sin
  const z1 = x * v.sin + z * v.cos
  const depth = z1 * v.cosP + y * v.sinP
  const k = CAMERA / (CAMERA - depth)
  return { x: x1 * k, y: (z1 * v.sinP - y * v.cosP) * k, depth }
}

export function project(v: View, x: number, y: number, z: number) {
  const p = raw(v, x, y, z)
  return { x: v.ox + p.x * v.scale, y: v.oy + p.y * v.scale, z: -p.depth / 200 }
}

// Camera for scroll progress `p`: flat heatmap first, then it tilts and the columns rise.
export function makeView(p: number, portrait: boolean, weeks: number, box: DOMRect, lookX: number, lookY: number): View {
  const tilt = ease(clamp((p - 0.12) / 0.6))
  const spin = clamp((p - 0.2) / 0.8)
  const baseYaw = portrait ? Math.PI / 2 : 0
  const endYaw = portrait ? -0.42 : -0.3
  const yaw = baseYaw + endYaw * tilt - 0.12 * spin + lookX * 0.14 * tilt
  const endPitch = portrait ? 0.74 : 0.6
  const pitch = Math.PI / 2 + (endPitch - Math.PI / 2) * tilt + lookY * 0.07 * tilt
  const v: View = {
    yaw,
    pitch,
    scale: 1,
    ox: 0,
    oy: 0,
    sin: Math.sin(yaw),
    cos: Math.cos(yaw),
    sinP: Math.sin(pitch),
    cosP: Math.cos(pitch),
  }
  // fit the bounding box, peaks included, inside the stage
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const halfW = weeks / 2 + 0.5
  for (const x of [-halfW, halfW]) {
    for (const z of [-4, 4]) {
      for (const y of [0, MAX_HEIGHT * 0.75 * tilt]) {
        const q = raw(v, x, y, z)
        minX = Math.min(minX, q.x)
        maxX = Math.max(maxX, q.x)
        minY = Math.min(minY, q.y)
        maxY = Math.max(maxY, q.y)
      }
    }
  }
  v.scale = Math.min(box.width / (maxX - minX), box.height / (maxY - minY))
  v.ox = box.left + box.width / 2 - ((minX + maxX) / 2) * v.scale
  v.oy = box.top + box.height / 2 - ((minY + maxY) / 2) * v.scale
  return v
}

// Height of one column at scroll progress `p`: a wave from the oldest week to the newest.
export function heightAt(c: Pick<Column, 'week' | 'height'>, p: number, weeks: number) {
  const start = 0.2 + (c.week / weeks) * 0.3
  const t = clamp((p - start) / 0.24)
  // slight overshoot as each column lands
  const u = t - 1
  return 0.08 + (c.height - 0.08) * (1 + 2.4 * u * u * u + 1.4 * u * u)
}

// `heightAt` and `project` for the shaders: keep them in step
export const SCENE = `
uniform vec2 screen;
uniform float rise, weeks;
uniform vec4 cam; // sin and cos of the yaw, then of the pitch
uniform vec3 fit;

float tall(float height, float week) {
  float k = clamp((rise - 0.2 - week / weeks * 0.3) / 0.24, 0.0, 1.0) - 1.0;
  return 0.08 + (height - 0.08) * (1.0 + 2.4 * k * k * k + 1.4 * k * k);
}

// screen x, y and clip depth
vec3 project(vec3 at) {
  float x = at.x * cam.y - at.z * cam.x;
  float z = at.x * cam.x + at.z * cam.y;
  float depth = z * cam.w + at.y * cam.z;
  float scale = ${CAMERA.toFixed(1)} / (${CAMERA.toFixed(1)} - depth) * fit.z;
  return vec3(fit.xy + vec2(x, z * cam.z - at.y * cam.w) * scale, -depth / 200.0);
}

vec4 toClip(vec3 at) {
  return vec4(at.x / screen.x * 2.0 - 1.0, 1.0 - at.y / screen.y * 2.0, at.z, 1.0);
}`

const CORNERS: [number, number][] = [[-HALF, -HALF], [HALF, -HALF], [HALF, HALF], [-HALF, HALF]]

export type RGB = [number, number, number]

// the two corners under each side, with the way it faces
const SIDES = [
  { a: 3, b: 2, nx: 0, nz: 1, shade: 0.52 },
  { a: 0, b: 1, nx: 0, nz: -1, shade: 0.52 },
  { a: 1, b: 2, nx: 1, nz: 0, shade: 0.34 },
  { a: 0, b: 3, nx: -1, nz: 0, shade: 0.34 },
]

// Floats per vertex: column (x, z, height, week), corner (x, z, up, shade), colour, (facing x, facing z, column).
// For edges `shade` says whether the day has contributions, which is when they are outlined.
export const VERTEX = 14

export function buildMesh(columns: Column[], color: (c: Column) => { face: RGB; edge: RGB }) {
  const faces: number[] = []
  const edges: number[] = []
  for (const c of columns) {
    const { face, edge } = color(c)
    const vertex = (out: number[], rgb: RGB, corner: number, up: number, shade: number, nx = 0, nz = 0) =>
      out.push(c.wx, c.wz, c.height, c.week, ...CORNERS[corner], up, shade, ...rgb, nx, nz, c.index)
    for (const side of SIDES) {
      for (const [k, up] of [[side.a, 1], [side.b, 1], [side.b, 0], [side.a, 1], [side.b, 0], [side.a, 0]]) vertex(faces, face, k, up, side.shade, side.nx, side.nz)
    }
    for (const k of [0, 1, 2, 0, 2, 3]) vertex(faces, face, k, 1, 0.92)
    for (let k = 0; k < 4; k++) {
      for (const q of [k, (k + 1) % 4]) vertex(edges, edge, q, 1, c.day.count ? 1 : 0)
    }
  }
  return { faces: new Float32Array(faces), edges: new Float32Array(edges) }
}
