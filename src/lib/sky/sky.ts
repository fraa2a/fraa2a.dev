// One swarm of dots that lives from the top of the page to the bottom and turns from one shape into
// the next. Targets are read from the DOM ([data-slot]), so shapes stay glued to the layout while
// scrolling. Scroll chooses the shape; what is drawn chases that choice at a limited speed.
import gsap from 'gsap'
import { findMonths, type Day } from '../days.ts'
import { createRenderer, type Scene } from './gl.ts'
import { buildColumns, buildMesh, heightAt, makeView, project, type Column, type RGB } from './relief.ts'
import { loadIcon, random, sampleIcon, samplePhoto, sampleText, type Point, type Sample } from './shapes.ts'
import { createMonths } from './months.ts'
import { DOT, type Kind } from './swarm.ts'

const WHITE: RGB = [0.95, 0.95, 0.95]
const GREY: RGB = [0.68, 0.68, 0.68]
const ACCENT: RGB = [0.64, 0.706, 1]
const BG: RGB = [0.039, 0.039, 0.039]

// shapes per second: one morph never takes less than about 0.65s
const SPEED = 1.55
// further behind than this, a whole shape was skipped: fly straight to where the page is
const SKIP = 1.35
const FLIGHT = 0.75
// share of a dot's diameter in the lattice step, so neighbours never touch
const FILL = 0.82
// a surplus dot hides under its neighbour
const HIDDEN = 0.6
// seconds after a push by which every spring is at rest
const REST = 2.2

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const smooth = (t: number) => t * t * (3 - 2 * t)
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const wrap = (v: number, size: number) => ((v % size) + size) % size
const hex = (color: string): RGB => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255) as RGB

const LEVELS: RGB[] = [[0.105, 0.105, 0.105], mix(BG, ACCENT, 0.3), mix(BG, ACCENT, 0.52), mix(BG, ACCENT, 0.76), ACCENT]

// A shape, and the stretch of scroll where it stays whole. `dots` is laid out as swarm.ts describes.
type Formation = { kind: Kind; from: number; to: number; dots: Float32Array }

type Target = Point & { group?: number }

export type Pick = { day: Day; x: number; y: number } | null

export type SkyHooks = {
  onPick: (pick: Pick) => void
  /** The first dots are on the canvas. */
  onDraw: () => void
  /** The GPU refused the shaders: nothing will be drawn. */
  onFail: () => void
}

/** Null without WebGL2. */
export function createSky(canvas: HTMLCanvasElement, root: HTMLElement, { onPick, onDraw, onFail }: SkyHooks) {
  const small = window.matchMedia('(max-width: 800px), (pointer: coarse)').matches
  const N = small ? 7000 : 15000

  const rand = random(2026)
  const delay = new Float32Array(N)
  const phase = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    delay[i] = rand()
    phase[i] = rand() * Math.PI * 2
  }

  const find = (slot: string) => root.querySelector<HTMLElement>(`[data-slot="${slot}"]`)
  const findAll = (slot: string) => [...root.querySelectorAll<HTMLElement>(`[data-slot="${slot}"]`)]

  const toolEls = findAll('tool')
  const toolColors = toolEls.map((el) => hex(el.dataset.color!))
  const toolGlow = new Float32Array(Math.max(1, toolEls.length))

  const renderer = createRenderer(canvas, delay, phase, toolEls.length)
  if (!renderer) return null

  let width = 0
  let height = 0
  let formations: Formation[] = []
  // the drawings of this layout, already turned into dots: new days only move them
  const samples = new Map<string, Sample>()
  let year: ReturnType<typeof buildColumns> | null = null
  let photo: HTMLImageElement | null = null
  let photoAlpha = 1
  let stageEl: HTMLElement | null = null
  let monthNames: ReturnType<typeof findMonths> = []
  let months: ReturnType<typeof createMonths> | null = null
  let hoverTool = -1
  let selected: Column | null = null
  let cursor = -1
  let version = 0
  let started = false
  let drawn = false
  let dead = false

  // where the drawn swarm is between shapes: 1.5 is half way from the second to the third
  let at = -1
  let speed = 0
  let lastScroll = 0
  let flight: { p: number; faces: number; photo: number } | null = null
  let faces = 0
  // the springs still move until then
  let stirred = 0

  const pointer = { x: -9999, y: -9999, active: false }
  let press: { x: number; y: number } | null = null
  let tap: { x: number; y: number } | null = null
  let lift = 0
  const look = { x: 0, y: 0 }
  const state = { relief: 0 }

  // Spreads `points` over all dots, keeping left-to-right order so morphs stay coherent.
  function assign(kind: Kind, points: Target[], from: number, to: number, size: number, color: (point: Target) => RGB): Formation {
    // the same layout always gives the same dot the same place
    const jitter = random(points.length)
    const order = points
      .map((p) => ({ p, key: p.x + (jitter() - 0.5) * width * 0.16 }))
      .sort((a, b) => a.key - b.key)
    const dots = new Float32Array(N * DOT)
    const M = Math.min(order.length, N)
    let prev = -1
    for (let i = 0; i < N && M; i++) {
      const j = Math.floor((i * M) / N)
      const stacked = j === prev
      prev = j
      const { p } = order[Math.floor((j * order.length) / M)]
      dots.set([p.x, p.y, p.group ?? 0, 0, ...color(p), 1, size * p.size * (stacked ? HIDDEN : 1)], i * DOT)
    }
    return { kind, from, to, dots }
  }

  function assignRelief({ columns }: NonNullable<typeof year>, from: number, to: number): Formation {
    // busy days get more grain than quiet ones
    const pool: Column[] = []
    for (const c of columns) {
      const n = c.day.count ? 3 + Math.round(c.height * 2) : 1
      for (let k = 0; k < n; k++) pool.push(c)
    }
    const dots = new Float32Array(N * DOT)
    const jitter = random(pool.length)
    const size = small ? 1.5 : 1.8
    for (let i = 0; i < N; i++) {
      const at = i * DOT
      if (i > 0 && i % (small ? 2 : 3) === 0) {
        dots.copyWithin(at, at - DOT, at)
        dots[at + DOT - 1] = size * HIDDEN
        continue
      }
      const c = pool[Math.floor((i * pool.length) / N)]
      // lighter than the column itself
      const color = c.day.count ? mix(LEVELS[c.day.level], WHITE, 0.45) : GREY
      dots.set([c.wx + (jitter() - 0.5) * 0.72, c.wz + (jitter() - 0.5) * 0.72, c.height, c.week, ...color, c.day.count ? 0.85 : 0.22, size], at)
    }
    return { kind: 'relief', from, to, dots }
  }

  function sampleOnce(name: string, box: { width: number; height: number }, create: () => Sample) {
    const key = `${name} ${box.width} ${box.height}`
    const sample = samples.get(key) ?? create()
    samples.set(key, sample)
    return sample
  }

  async function build() {
    const run = ++version
    const img = find('avatar') as HTMLImageElement | null
    const [, face, icons] = await Promise.all([
      document.fonts.load('700 100px "JetBrains Mono"').catch(() => {}),
      img?.decode().then(() => img, () => null),
      Promise.all(toolEls.map((el) => loadIcon(el.dataset.icon!).catch(() => null))),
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
      const { points, step } = sampleOnce('photo', box, () => samplePhoto(face, box, N))
      next.push(assign('photo', onPage(points, box), 0, vh * 0.06, step * FILL, (p) => [p.r, p.g, p.b]))
    }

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
        const s = sampleOnce(toolEls[i].dataset.icon!, box, () => sampleIcon(icon, box, size, Math.floor(N / toolEls.length), size < 80 ? grain.smallIcon : grain.icon))
        step = s.step
        for (const p of onPage(s.points, box)) points.push({ ...p, group: i })
      })
      const top = rectOf(toolSection).top
      // formed while the whole grid is on screen
      next.push(assign('tools', points, Math.max(vh * 0.3, top - vh * 0.3), top + vh * 0.12, step * FILL, (p) => toolColors[p.group!]))
    }

    stageEl = find('relief')
    const monthsEl = find('months') as HTMLCanvasElement | null
    months = monthsEl && createMonths(monthsEl)
    const section = find('relief-section')
    if (section && stageEl && year) {
      const box = rectOf(section)
      next.push(assignRelief(year, box.top, box.top + box.height - vh))
      renderer!.setColumns(buildMesh(year.columns, (c) => ({ face: LEVELS[c.day.level], edge: mix(LEVELS[c.day.level], WHITE, 0.4) })))
    }

    // some dots of the giant words take the accent
    const accented = (points: Point[]): Target[] => {
      const chance = random(points.length + 1)
      return points.map((p) => ({ ...p, group: chance() < 0.16 ? 1 : 0 }))
    }
    const textColor = (p: Target) => (p.group ? ACCENT : WHITE)
    for (const el of findAll('title')) {
      const box = rectOf(el)
      const text = el.querySelector('[aria-hidden]')!.textContent!.trim()
      const { points, step } = sampleOnce(text, box, () => sampleText(text, el, N, grain.word, false))
      // still whole where the section's link lands
      const landing = rectOf(el.closest('[data-section]')!).top
      next.push(assign('text', onPage(accented(points), box), box.top - vh * 0.5, landing + vh * 0.04, step * FILL, textColor))
    }

    const mark = find('mark')
    if (mark) {
      const box = rectOf(mark)
      const text = mark.textContent!.trim()
      const { points, step } = sampleOnce(text, box, () => sampleText(text, mark, N, grain.word, true))
      next.push(assign('text', onPage(accented(points), box), Math.min(box.top - vh * 0.65, max - 4), max + vh, step * FILL, textColor))
    }

    // hold ranges never touch, so every transition has a direction and some scroll of its own
    for (let i = 1; i < next.length; i++) {
      const prev = next[i - 1]
      const f = next[i]
      if (f.from < prev.to + vh * 0.15) prev.to = Math.max(prev.from, f.from - vh * 0.15)
      f.from = Math.max(f.from, prev.to + 1)
      f.to = Math.max(f.to, f.from)
    }

    // a new layout is flown to from what is on screen
    if (at >= 0) {
      hold()
      at = -1
    }
    renderer!.setShapes(next.map((f) => f.dots))
    formations = next
  }

  function hold() {
    renderer!.hold()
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

  function drawMonths({ view, weeks }: Scene, stage: DOMRect, visible: boolean) {
    const labels = monthNames.map(({ label, week }) => {
      const p = project(view, week - (weeks - 1) / 2, 0, 5)
      const x = Math.min(stage.width - 14, Math.max(14, p.x - stage.left))
      return { text: label, x: Math.round(x), y: Math.round(p.y - stage.top) }
    })
    months?.draw(labels, stage, visible)
  }

  const topOf = ({ view, rise, weeks }: Scene, c: Column) => project(view, c.wx, heightAt(c, rise, weeks), c.wz)

  function pick(scene: Scene) {
    let best: Column | null = null
    let bestD = scene.view.scale * 1.1
    let bx = 0
    let by = 0
    const chosen = cursor >= 0 ? year!.columns[cursor] : null
    for (const c of chosen ? [chosen] : year!.columns) {
      const top = topOf(scene, c)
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
  function tapped(scene: Scene, x: number, y: number) {
    let best = -1
    let bestD = 24
    for (const c of year!.columns) {
      const top = topOf(scene, c)
      const foot = project(scene.view, c.wx, 0, c.wz)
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
    if (document.hidden || dead || !started || !formations.length) return
    if (!drawn && !renderer!.isCompiled()) return
    if (!drawn && !renderer!.isLinked()) return onFail()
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

    // relief geometry, only while it is on stage
    let scene: Scene | null = null
    let stage: DOMRect | null = null
    const staged = !!year && !!stageEl && (fa.kind === 'relief' || fb.kind === 'relief' || (!!flight && flight.faces > 0))
    if (staged) {
      stage = stageEl!.getBoundingClientRect()
      const portrait = stage.width < 600 && stage.height > 240
      const { weeks } = year!
      scene = { view: makeView(state.relief, portrait, weeks, stage, look.x, look.y), rise: state.relief, weeks }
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

    if (scene) drawMonths(scene, stage!, faces > 0.9)
    if (tap && scene && faces > 0.9) cursor = tapped(scene, tap.x, tap.y)
    tap = null
    if (scene && faces > 0.9 && (pointer.active || cursor >= 0)) {
      const hit = pick(scene)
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
    if (pushes) stirred = time + REST

    renderer!.clear()
    if (scene && faces > 0) renderer!.drawColumns(scene, faces, selected ? selected.index : -1)
    renderer!.drawDots(
      {
        from: { shape: from, kind: fa.kind, scroll: near(fa) },
        to: { shape: to, kind: fb.kind, scroll: near(fb) },
        morph: t,
        flight: flight ? flight.p : -1,
        time,
        scan: wrap(time * 260, width * 2.4),
        glow: toolGlow,
        hovered: from === to && fa.kind === 'tools' ? hoverTool : -1,
        spectrum,
        pointer: { x: pointer.x, y: pointer.y, radius: time < stirred ? (small ? 70 : 110) : 0, pushes },
        step,
        damping: Math.pow(0.86, step),
      },
      scene,
    )
    if (!drawn) onDraw()
    drawn = true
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
  const measure = () => `${canvas.clientWidth} ${canvas.clientHeight} ${document.body.scrollHeight}`
  let size = ''
  const observer = new ResizeObserver(() => {
    const next = measure()
    if (next === size) return
    size = next
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      samples.clear()
      build()
    }, 120)
  })

  gsap.ticker.add(frame)
  build().then(() => {
    if (dead) return
    // observing reports the size just built for
    size = measure()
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
      monthNames = findMonths(days)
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
      report(null, 0, 0)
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