// One swarm of dots that lives from the top of the page to the bottom and turns from one shape into
// the next. Targets are read from the DOM ([data-slot]), so shapes stay glued to the layout while
// scrolling. Scroll chooses the shape; what is drawn chases that choice at a limited speed.
import gsap from 'gsap'
import type { Day } from '../days.ts'
import { Batch, createRenderer } from './gl.ts'
import { buildColumns, buildMesh, heightAt, makeView, project, type Column, type RGB, type View } from './relief.ts'
import { loadIcon, loadPhoto, random, sampleIcon, samplePhoto, sampleText, type Point } from './shapes.ts'

type Kind = 'photo' | 'tools' | 'relief' | 'title' | 'mark'

const WHITE: RGB = [0.95, 0.95, 0.95]
const GREY: RGB = [0.68, 0.68, 0.68]
const ACCENT: RGB = [0.64, 0.706, 1]
const BG: RGB = [0.039, 0.039, 0.039]
const SPECTRUM: RGB[] = [[1, 0.09, 0.27], [1, 0.57, 0], [0.95, 1, 0], [0, 1, 0.62], [0, 0.78, 1], [0.48, 0.3, 1]]

// shapes per second: one morph never takes less than about 0.65s
const SPEED = 1.55
// further behind than this, a whole shape was skipped: fly straight to where the page is
const SKIP = 1.35
const FLIGHT = 0.75
// share of a dot's diameter in the lattice step, so neighbours never touch
const FILL = 0.82
// a surplus dot hides under its neighbour
const HIDDEN = 0.6

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (t: number) => t * t * (3 - 2 * t)
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const wrap = (v: number, size: number) => ((v % size) + size) % size
// a table lookup: several thousand dots ask for two waves each, every frame
const WAVE = Float32Array.from({ length: 1024 }, (_, i) => Math.sin((i / 1024) * Math.PI * 2))
const sine = (v: number) => WAVE[(v * (1024 / (Math.PI * 2))) & 1023]
const cosine = (v: number) => sine(v + Math.PI / 2)
const hex = (color: string): RGB => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as RGB

const LEVELS: RGB[] = [[0.105, 0.105, 0.105], mix(BG, ACCENT, 0.3), mix(BG, ACCENT, 0.52), mix(BG, ACCENT, 0.76), ACCENT]

// What each dot is in one formation. `x`, `y` are page coordinates, or the place on a column's top for
// the relief. `group` is an icon or column index.
type Formation = {
  kind: Kind
  from: number
  to: number
  x: Float32Array
  y: Float32Array
  group: Int16Array
  tone: Uint8Array
  size: Float32Array
  rgb: Float32Array | null
}

type Target = Point & { group?: number; tone?: number }

export type Pick = { day: Day; x: number; y: number } | null

export function createSky(canvas: HTMLCanvasElement, root: HTMLElement, onPick: (pick: Pick) => void) {
  const renderer = createRenderer(canvas)
  if (!renderer) return null

  const small = window.matchMedia('(max-width: 800px), (pointer: coarse)').matches
  const N = small ? 7000 : 15000

  const rand = random(2026)
  const delay = new Float32Array(N)
  const phase = new Float32Array(N)
  const offX = new Float32Array(N)
  const offY = new Float32Array(N)
  const velX = new Float32Array(N)
  const velY = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    delay[i] = rand()
    phase[i] = rand() * Math.PI * 2
  }

  // Every dot as last drawn, before the pointer's push, and as it was when a flight began.
  const createState = () => ({
    x: new Float32Array(N),
    y: new Float32Array(N),
    r: new Float32Array(N),
    g: new Float32Array(N),
    b: new Float32Array(N),
    a: new Float32Array(N),
    s: new Float32Array(N),
  })
  const drawn = createState()
  const held = createState()

  const swarm = new Batch(N)

  let width = 0
  let height = 0
  let formations: Formation[] = []
  let year: ReturnType<typeof buildColumns> | null = null
  let toolEls: HTMLElement[] = []
  let toolColors: RGB[] = []
  let toolGlow: number[] = []
  let photo: HTMLImageElement | null = null
  let photoAlpha = 1
  let stageEl: HTMLElement | null = null
  let labels: HTMLElement[] = []
  let heights = new Float32Array(400)
  // the dots on each column, lighter than the column itself
  let grain: RGB[] = []
  let hoverTool = -1
  let selected: Column | null = null
  let cursor = -1
  let version = 0
  let started = false
  let dead = false

  // where the drawn swarm is between shapes: 1.5 is half way from the second to the third
  // dots still away from home after a push
  let stirred = false
  let at = -1
  let speed = 0
  let lastScroll = 0
  let flight: { p: number; faces: number; photo: number } | null = null
  let faces = 0

  const pointer = { x: -9999, y: -9999, active: false }
  let press: { x: number; y: number } | null = null
  let tap: { x: number; y: number } | null = null
  let lift = 0
  const look = { x: 0, y: 0 }
  const state = { relief: 0 }

  const find = (slot: string) => root.querySelector<HTMLElement>(`[data-slot="${slot}"]`)
  const findAll = (slot: string) => [...root.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`)]

  const createFormation = (kind: Kind, from: number, to: number): Formation => ({
    kind,
    from,
    to,
    x: new Float32Array(N),
    y: new Float32Array(N),
    group: new Int16Array(N),
    tone: new Uint8Array(N),
    size: new Float32Array(N),
    rgb: kind === 'photo' ? new Float32Array(N * 3) : null,
  })

  // Spreads `points` over all dots, keeping left-to-right order so morphs stay coherent.
  function assign(kind: Kind, points: Target[], from: number, to: number, size: number): Formation {
    // the same layout always gives the same dot the same place
    const jitter = random(points.length)
    const order = points
      .map((p) => ({ p, key: p.x + (jitter() - 0.5) * width * 0.16 }))
      .sort((a, b) => a.key - b.key)
    const f = createFormation(kind, from, to)
    const M = Math.min(order.length, N)
    let prev = -1
    for (let i = 0; i < N && M; i++) {
      const j = Math.floor((i * M) / N)
      const stacked = j === prev
      prev = j
      const { p } = order[Math.floor((j * order.length) / M)]
      f.x[i] = p.x
      f.y[i] = p.y
      f.group[i] = p.group ?? 0
      f.tone[i] = p.tone ?? 0
      f.size[i] = size * p.size * (stacked ? HIDDEN : 1)
      f.rgb?.set([p.r, p.g, p.b], i * 3)
    }
    return f
  }

  function assignRelief(from: number, to: number): Formation {
    // busy days get more grain than quiet ones
    const pool: number[] = []
    for (const c of year!.columns) {
      const n = c.day.count ? 3 + Math.round(c.height * 2) : 1
      for (let k = 0; k < n; k++) pool.push(c.index)
    }
    const f = createFormation('relief', from, to)
    const jitter = random(pool.length)
    const size = small ? 1.5 : 1.8
    for (let i = 0; i < N; i++) {
      const stacked = i > 0 && i % (small ? 2 : 3) === 0
      f.group[i] = stacked ? f.group[i - 1] : pool[Math.floor((i * pool.length) / N)]
      f.x[i] = stacked ? f.x[i - 1] : jitter() - 0.5
      f.y[i] = stacked ? f.y[i - 1] : jitter() - 0.5
      f.size[i] = stacked ? size * HIDDEN : size
    }
    return f
  }

  async function build() {
    const run = ++version
    const img = find('avatar') as HTMLImageElement | null
    const [, face, icons] = await Promise.all([
      document.fonts.load('700 100px "JetBrains Mono"').catch(() => {}),
      img ? loadPhoto(img.getAttribute('src')!).catch(() => null) : null,
      Promise.all(findAll('tool').map((el) => loadIcon(el.dataset.icon!).catch(() => null))),
    ])
    if (run !== version || dead) return

    width = canvas.clientWidth
    height = canvas.clientHeight
    renderer!.resize(width, height, Math.min(window.devicePixelRatio || 1, 2))

    // a dot needs about five device pixels to look round: coarser lattices on plain screens
    const dense = window.devicePixelRatio >= 2
    const grain = { icon: dense ? 2.6 : 3.1, smallIcon: dense ? 1.9 : 2.3, word: small ? (dense ? 2.4 : 2.8) : 3.4 }
    const scroll = window.scrollY
    // the canvas is as tall as the largest viewport, so a phone toolbar changes nothing
    const vh = height
    const max = document.documentElement.scrollHeight - vh
    const next: Formation[] = []
    const rectOf = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top + scroll, width: r.width, height: r.height }
    }
    const onPage = <T extends Target>(points: T[], box: { left: number; top: number }) => points.map((p) => ({ ...p, x: p.x + box.left, y: p.y + box.top }))

    photo = img
    if (img && face) {
      const box = rectOf(img)
      const { points, step } = samplePhoto(face, box, N)
      next.push(assign('photo', onPage(points, box), 0, vh * 0.06, step * FILL))
    }

    toolEls = findAll('tool')
    toolColors = toolEls.map((el) => hex(el.dataset.color!))
    toolGlow = toolEls.map((_, i) => toolGlow[i] ?? 0)
    const toolSection = find('tool-section')
    if (toolEls.length && toolSection) {
      const points: Target[] = []
      let step = 2
      icons.forEach((icon, i) => {
        if (!icon) return
        const box = rectOf(toolEls[i])
        // small phone icons are drawn a little past their box, to stay recognisable
        const side = Math.min(box.width, box.height)
        const size = side < 56 ? side * 1.22 : side
        const s = sampleIcon(icon, box, size, Math.floor(N / toolEls.length), size < 80 ? grain.smallIcon : grain.icon)
        step = s.step
        for (const p of onPage(s.points, box)) points.push({ ...p, group: i })
      })
      const top = rectOf(toolSection).top
      // formed while the whole grid is on screen
      next.push(assign('tools', points, Math.max(vh * 0.3, top - vh * 0.3), top + vh * 0.12, step * FILL))
    }

    stageEl = find('relief')
    labels = [...root.querySelectorAll<HTMLElement>('[data-week]')]
    const section = find('relief-section')
    if (section && stageEl && year) {
      const box = rectOf(section)
      next.push(assignRelief(box.top, box.top + box.height - vh))
      renderer!.setColumns(buildMesh(year.columns, (c) => ({ face: LEVELS[c.day.level], edge: mix(LEVELS[c.day.level], WHITE, 0.4) })))
    }

    const accented = (points: Point[]) => {
      const pick = random(points.length + 1)
      return points.map((p) => ({ ...p, tone: pick() < 0.16 ? 1 : 0 }))
    }
    for (const el of findAll('title')) {
      const box = rectOf(el)
      const text = el.querySelector('[aria-hidden]')!.textContent!.trim()
      const { points, step } = sampleText(text, el, N, grain.word, false)
      // still whole where the section's link lands
      const landing = rectOf(el.closest('[data-section]')!).top
      next.push(assign('title', onPage(accented(points), box), box.top - vh * 0.5, landing + vh * 0.04, step * FILL))
    }

    const mark = find('mark')
    if (mark) {
      const box = rectOf(mark)
      const { points, step } = sampleText(mark.textContent!.trim(), mark, N, grain.word, true)
      next.push(assign('mark', onPage(accented(points), box), Math.min(box.top - vh * 0.65, max - 4), max + vh, step * FILL))
    }

    // hold ranges never touch, so every transition has a direction and some scroll of its own
    for (let i = 1; i < next.length; i++) {
      const prev = next[i - 1]
      const f = next[i]
      if (f.from < prev.to + vh * 0.15) prev.to = Math.max(prev.from, f.from - vh * 0.15)
      f.from = Math.max(f.from, prev.to + 1)
      f.to = Math.max(f.to, f.from)
    }

    warm(next)

    // a new layout is flown to from what is on screen
    if (at >= 0) {
      hold()
      at = -1
    }
    formations = next
  }

  // Runs every shape once, so the first morph into one does not stall on code not yet optimised.
  function warm(all: Formation[]) {
    const view = year && stageEl ? makeView(1, false, year.weeks, stageEl.getBoundingClientRect(), 0, 0) : null
    for (let pass = 0; pass < 2; pass++) {
      for (const f of all) for (let i = 0; i < N; i++) place(A, f, i, f.from, 0, view)
    }
  }

  function hold() {
    for (const key of Object.keys(drawn) as (keyof typeof drawn)[]) held[key].set(drawn[key])
    flight = { p: 0, faces, photo: photoAlpha }
  }

  // Where scroll says the swarm should be.
  function aim(scroll: number) {
    let to = 0
    while (to < formations.length - 1 && scroll > formations[to].to) to++
    const f = formations[to]
    if (to === 0 || scroll >= f.from) return to
    const prev = formations[to - 1]
    return to - 1 + clamp((scroll - prev.to) / (f.from - prev.to))
  }

  // `jumped`: the page moved at once (anchor, scrollbar, Home), so shapes are no longer where the dots are
  function chase(target: number, dt: number, jumped: boolean) {
    // nothing drawn yet to fly from
    if (at < 0) {
      at = target
      return
    }
    at = Math.min(at, formations.length - 1)
    const gap = target - at
    if (jumped || (!flight && Math.abs(gap) > SKIP)) {
      hold()
      at = target
      speed = 0
      return
    }
    if (flight) {
      at += gap * Math.min(1, dt * 10)
      speed = 0
      return
    }
    speed += (Math.max(-SPEED, Math.min(SPEED, gap * 12)) - speed) * Math.min(1, dt * 40)
    at += speed * dt
    if ((target - at) * gap <= 0 || Math.abs(target - at) < 0.001) at = target
  }

  // Screen position, colour and size of dot i in one formation. Written into `out`.
  type Out = { x: number; y: number; z: number; r: number; g: number; b: number; a: number; s: number }
  const A: Out = { x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, a: 0, s: 0 }
  const B: Out = { ...A }

  function place(out: Out, f: Formation, i: number, scroll: number, time: number, view: View | null) {
    const group = f.group[i]
    let color = WHITE
    out.z = 0
    out.s = f.size[i]
    out.a = 1
    if (f.kind === 'relief') {
      const c = year!.columns[group]
      const p = project(view!, c.wx + f.x[i] * 0.72, heights[group] + 0.04, c.wz + f.y[i] * 0.72)
      out.x = p.x
      out.y = p.y
      out.z = p.z - 0.002
      color = grain[group]
      out.a = c.day.count ? 0.85 : 0.22
    } else {
      // breathing moves neighbours together, so they never touch
      const x = f.x[i]
      const y = f.y[i]
      out.x = x + sine(time * 0.9 + x * 0.05 + y * 0.08) * 0.5
      out.y = y - scroll + cosine(time * 0.7 + x * 0.07 - y * 0.04) * 0.5
      if (f.kind === 'photo') {
        out.r = f.rgb![i * 3]
        out.g = f.rgb![i * 3 + 1]
        out.b = f.rgb![i * 3 + 2]
        return
      }
      if (f.kind === 'tools') {
        const glow = toolGlow[group]
        color = glow > 0.01 ? mix(toolColors[group], WHITE, glow * 0.18) : toolColors[group]
        // a hovered icon ripples
        if (glow > 0.01) out.y += sine(time * 5 - x * 0.09) * glow * 1.6
      } else {
        color = f.tone[i] === 1 ? ACCENT : WHITE
        // a slow scan line crosses the letters
        const scan = 1 - Math.abs(x + (y % 400) * 0.35 - wrap(time * 260, width * 2.4)) / 60
        if (scan > 0) color = mix(color, ACCENT, scan)
      }
    }
    out.r = color[0]
    out.g = color[1]
    out.b = color[2]
  }

  function updateLabels(view: View, stage: DOMRect, visible: boolean) {
    for (const el of labels) {
      const week = Number(el.dataset.week)
      const p = project(view, week - (year!.weeks - 1) / 2, 0, 5)
      const x = Math.min(stage.width - 14, Math.max(14, p.x - stage.left))
      const transform = `translate(${Math.round(x)}px, ${Math.round(p.y - stage.top)}px) translate(-50%, -50%)`
      const opacity = visible ? '1' : '0'
      if (el.style.transform !== transform) el.style.transform = transform
      if (el.style.opacity !== opacity) el.style.opacity = opacity
    }
  }

  function pick(view: View) {
    let best: Column | null = null
    let bestD = view.scale * 1.1
    let bx = 0
    let by = 0
    const chosen = cursor >= 0 ? year!.columns[cursor] : null
    for (const c of chosen ? [chosen] : year!.columns) {
      const top = project(view, c.wx, heights[c.index], c.wz)
      const d = chosen ? 0 : Math.hypot(top.x - pointer.x, top.y - pointer.y)
      if (d < bestD) {
        bestD = d
        best = c
        bx = top.x
        by = top.y
      }
    }
    return { best, x: bx, y: by }
  }

  // The column under a finger: anywhere on its height counts, its top a little more.
  function tapped(view: View, x: number, y: number) {
    let best = -1
    let bestD = 24
    for (const c of year!.columns) {
      const top = project(view, c.wx, heights[c.index], c.wz)
      const foot = project(view, c.wx, 0, c.wz)
      const dx = foot.x - top.x
      const dy = foot.y - top.y
      const along = clamp(((x - top.x) * dx + (y - top.y) * dy) / (dx * dx + dy * dy || 1))
      const d = Math.hypot(top.x + dx * along - x, top.y + dy * along - y) + Math.hypot(top.x - x, top.y - y) * 0.1
      if (d < bestD) {
        bestD = d
        best = c.index
      }
    }
    return best
  }

  let pickKey = ''
  function report(day: Day | null, x: number, y: number) {
    const key = day ? `${day.date}:${Math.round(x)}:${Math.round(y)}` : ''
    if (key === pickKey) return
    pickKey = key
    onPick(day ? { day, x, y } : null)
  }

  function showPhoto(alpha: number) {
    if (!photo || Math.abs(alpha - photoAlpha) < 0.004) return
    photoAlpha = alpha
    photo.style.opacity = alpha > 0.996 ? '' : alpha.toFixed(3)
  }

  let time = 0
  function frame(_: number, delta: number) {
    if (document.hidden || !started || !formations.length) return
    const dt = Math.min(delta, 50) / 1000
    const step = dt * 60
    time += dt
    const scroll = window.scrollY
    const spectrum = document.documentElement.classList.contains('overcharged')

    const tx = pointer.active ? (pointer.x / width) * 2 - 1 : Math.sin(time * 0.23) * 0.25
    const ty = pointer.active ? (pointer.y / height) * 2 - 1 : Math.cos(time * 0.17) * 0.2
    look.x += (tx - look.x) * Math.min(1, dt * 3)
    look.y += (ty - look.y) * Math.min(1, dt * 3)

    for (let i = 0; i < toolGlow.length; i++) toolGlow[i] += ((i === hoverTool ? 1 : 0) - toolGlow[i]) * Math.min(1, dt * 6)

    chase(aim(scroll), dt, Math.abs(scroll - lastScroll) > height * 0.35)
    lastScroll = scroll
    if (flight && (flight.p += dt / FLIGHT) >= 1) flight = null

    const from = Math.floor(at)
    const to = Math.ceil(at)
    const t = at - from
    const fa = formations[from]
    const fb = formations[to]
    // a shape left behind waits just off its place, so its dots stay with the visitor
    const near = (f: Formation) => Math.min(f.to + height * 0.5, Math.max(f.from - height * 0.5, scroll))
    const sa = near(fa)
    const sb = near(fb)

    // relief geometry, only while it is on stage
    let view: View | null = null
    let stage: DOMRect | null = null
    const staged = !!year && !!stageEl && (fa.kind === 'relief' || fb.kind === 'relief' || (!!flight && flight.faces > 0))
    if (staged) {
      stage = stageEl!.getBoundingClientRect()
      const portrait = stage.width < 600 && stage.height > 240
      view = makeView(state.relief, portrait, year!.weeks, stage, look.x, look.y)
      for (const c of year!.columns) heights[c.index] = heightAt(c, state.relief, year!.weeks)
    }

    // the columns follow their dots in and leave before them
    faces = from === to ? (fa.kind === 'relief' ? 1 : 0) : fa.kind === 'relief' ? 1 - clamp(t * 3.5) : fb.kind === 'relief' ? clamp((t - 0.62) / 0.38) : 0
    // the photo gives way to its own dots
    let shown = fa.kind === 'photo' ? 1 - smooth(clamp(t / 0.3)) : 0
    if (flight) {
      faces = flight.faces + (faces - flight.faces) * smooth(clamp(flight.p * 1.6 - (flight.faces > faces ? 0 : 0.6)))
      shown = flight.photo + (shown - flight.photo) * smooth(flight.p)
    }
    if (formations[0].kind === 'photo') showPhoto(shown)

    if (view) updateLabels(view, stage!, faces > 0.9)
    if (tap && view && faces > 0.9) cursor = tapped(view, tap.x, tap.y)
    tap = null
    if (view && faces > 0.9 && (pointer.active || cursor >= 0)) {
      const hit = pick(view)
      selected = hit.best
      report(hit.best?.day ?? null, hit.x - stage!.left, hit.y - stage!.top)
    } else {
      selected = null
      report(null, 0, 0)
    }

    if (lift && performance.now() > lift) {
      lift = 0
      pointer.active = false
    }
    // the year is for reading days, and the dots behind the photo stay there
    const pushes = pointer.active && !(from === to && (fa.kind === 'relief' || fa.kind === 'photo'))

    swarm.clear()
    const radius = small ? 70 : 110
    const damping = Math.pow(0.86, step)
    let away = 0
    for (let i = 0; i < N; i++) {
      place(A, fa, i, sa, time, view)
      let { x, y, z, r, g, b, a, s } = A
      if (from !== to) {
        place(B, fb, i, sb, time, view)
        const local = smooth(clamp((t - delay[i] * 0.4) / 0.6))
        const arc = sine(local * Math.PI)
        const swirl = arc * (30 + delay[i] * 120)
        x += (B.x - x) * local + cosine(phase[i] + local * 3) * swirl
        y += (B.y - y) * local + sine(phase[i] + local * 3) * swirl
        z = local > 0.98 ? B.z : local < 0.02 ? z : 0
        r += (B.r - r) * local
        g += (B.g - g) * local
        b += (B.b - b) * local
        a += (B.a - a) * local
        s += (B.s - s) * local
        // thinner while crossing the text
        a *= 1 - arc * 0.5
      }

      if (flight) {
        const local = smooth(clamp((flight.p - delay[i] * 0.4) / 0.6))
        if (local < 1) {
          const arc = sine(local * Math.PI)
          const swirl = arc * (30 + delay[i] * 120)
          x = held.x[i] + (x - held.x[i]) * local + cosine(phase[i] + local * 3) * swirl
          y = held.y[i] + (y - held.y[i]) * local + sine(phase[i] + local * 3) * swirl
          z = 0
          r = held.r[i] + (r - held.r[i]) * local
          g = held.g[i] + (g - held.g[i]) * local
          b = held.b[i] + (b - held.b[i]) * local
          a = (held.a[i] + (a - held.a[i]) * local) * (1 - arc * 0.4)
          s = held.s[i] + (s - held.s[i]) * local
        }
      }
      drawn.x[i] = x
      drawn.y[i] = y
      drawn.r[i] = r
      drawn.g[i] = g
      drawn.b[i] = b
      drawn.a[i] = a
      drawn.s[i] = s

      // the pointer pushes dots aside; a spring brings them home
      if (pushes) {
        const dx = x + offX[i] - pointer.x
        const dy = y + offY[i] - pointer.y
        const d2 = dx * dx + dy * dy
        if (d2 < radius * radius && d2 > 0.01) {
          const d = Math.sqrt(d2)
          // the icon being looked at gives way less, so it stays itself
          const soft = hoverTool >= 0 && fa.kind === 'tools' && from === to && fa.group[i] === hoverTool ? 0.3 : 1
          const push = (1 - d / radius) ** 2 * 3.2 * step * soft
          velX[i] += (dx / d) * push
          velY[i] += (dy / d) * push
        }
      }
      if (pushes || stirred) {
        velX[i] = (velX[i] - offX[i] * 0.045 * step) * damping
        velY[i] = (velY[i] - offY[i] * 0.045 * step) * damping
        offX[i] += velX[i] * step
        offY[i] += velY[i] * step
        x += offX[i]
        y += offY[i]
        away = Math.max(away, Math.abs(offX[i]), Math.abs(offY[i]), Math.abs(velX[i]), Math.abs(velY[i]))
      }

      if (y < -20 || y > height + 20) continue
      if (spectrum) [r, g, b] = SPECTRUM[Math.floor(wrap((x + y) / 90 - time * 3, SPECTRUM.length))]
      swarm.push(x, y, z, s, r, g, b, a)
    }

    stirred = away > 0.05

    renderer!.clear()
    if (view && faces > 0) renderer!.drawColumns(view, state.relief, year!.weeks, faces, selected ? selected.index : -1)
    renderer!.drawDots(swarm, !!view)
  }

  // input
  const off = new AbortController()
  const listen = { signal: off.signal, passive: true }
  function point(e: PointerEvent) {
    pointer.x = e.clientX
    pointer.y = e.clientY
    pointer.active = true
    lift = 0
  }
  window.addEventListener('pointermove', (e) => {
    point(e)
    if (e.pointerType !== 'touch') cursor = -1
  }, listen)
  window.addEventListener('pointerdown', (e) => {
    point(e)
    if (e.pointerType === 'touch') press = { x: e.clientX, y: e.clientY }
  }, listen)
  // a finger that starts scrolling cancels instead, so this is a tap
  window.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch') return
    // the push lasts long enough to be seen
    lift = performance.now() + 340
    if (!press || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 12) return
    if (stageEl?.contains(e.target as Node)) tap = { x: e.clientX, y: e.clientY }
    else cursor = -1
  }, listen)
  window.addEventListener('pointercancel', () => (pointer.active = false), listen)
  // touch also leaves right after lifting: only a mouse that left clears the hover
  document.documentElement.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') pointer.active = false
  }, listen)

  root.addEventListener('pointerover', (e) => {
    const slot = (e.target as Element).closest('[data-hover]')?.querySelector<HTMLElement>('[data-slot="tool"]')
    hoverTool = slot ? toolEls.indexOf(slot) : -1
  }, listen)

  // rebuild when the layout changes; a phone toolbar changes neither the canvas nor the document
  let timer = 0
  let size = ''
  const observer = new ResizeObserver(() => {
    const next = `${canvas.clientWidth} ${canvas.clientHeight} ${document.body.scrollHeight}`
    if (next === size) return
    size = next
    clearTimeout(timer)
    timer = window.setTimeout(build, 120)
  })

  gsap.ticker.add(frame)
  build().then(() => {
    if (dead) return
    observer.observe(document.body)
    observer.observe(canvas)
  })

  return {
    state,
    // no dot is drawn before this: the page calls it when its intro has landed
    start() {
      started = true
    },
    setDays(days: (Day | null)[]) {
      year = days.length ? buildColumns(days) : null
      if (year) heights = new Float32Array(year.columns.length)
      grain = year?.columns.map((c) => (c.day.count ? mix(LEVELS[c.day.level], WHITE, 0.45) : GREY)) ?? []
      selected = null
      cursor = -1
      return build()
    },
    // keyboard cursor over the days; -1 releases it
    setCursor(index: number) {
      cursor = index
    },
    destroy() {
      dead = true
      off.abort()
      observer.disconnect()
      clearTimeout(timer)
      gsap.ticker.remove(frame)
      photo?.style.removeProperty('opacity')
      renderer.destroy()
    },
  }
}

export type Sky = NonNullable<ReturnType<typeof createSky>>