// Turns the photo, icons and giant words into point sets, relative to the element that shows them.

/** `size` scales the dot where its cell is only partly covered. */
export type Point = { x: number; y: number; size: number; r: number; g: number; b: number }
export type Sample = { points: Point[]; step: number }

export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// drawn larger than shown, so each cell knows how much of it is covered
const OVERSAMPLE = 3
// height of a hexagonal row: rows shifted by half a step read as dots, a square grid reads as pixels
const ROW = 0.866

// Turns a drawing into a lattice of at most `max` dots, at least `minStep` apart.
function sample(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void, max: number, minStep: number): Sample {
  const canvas = document.createElement('canvas')
  const w = Math.max(1, Math.ceil(width * OVERSAMPLE))
  const h = Math.max(1, Math.ceil(height * OVERSAMPLE))
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.scale(OVERSAMPLE, OVERSAMPLE)
  draw(ctx)
  const data = ctx.getImageData(0, 0, w, h).data

  let filled = 0
  for (let i = 3; i < data.length; i += 4) filled += data[i]
  let step = Math.max(minStep, Math.sqrt(filled / 255 / OVERSAMPLE ** 2 / (ROW * Math.max(1, max))))
  for (;;) {
    const points: Point[] = []
    const cell = step * OVERSAMPLE
    for (let row = 0; row * cell * ROW < h; row++) {
      const top = Math.round(row * cell * ROW)
      const bottom = Math.min(h, Math.round((row + 1) * cell * ROW))
      for (let at = row % 2 ? -cell / 2 : 0; at < w; at += cell) {
        const left = Math.max(0, Math.round(at))
        const right = Math.min(w, Math.round(at + cell))
        let sum = 0
        let sx = 0
        let sy = 0
        let r = 0
        let g = 0
        let b = 0
        for (let y = top; y < bottom; y++) {
          for (let x = left; x < right; x++) {
            const i = (y * w + x) * 4
            const a = data[i + 3]
            if (!a) continue
            sum += a
            sx += a * (x + 0.5)
            sy += a * (y + 0.5)
            r += a * data[i]
            g += a * data[i + 1]
            b += a * data[i + 2]
          }
        }
        const cover = sum / 255 / (cell * cell * ROW)
        // hairlines cover little of a cell and still have to show
        if (cover <= 0.24) continue
        // edge dots lean towards what they cover, never far enough to touch a neighbour
        const lean = (value: number, centre: number) => (centre + Math.max(-0.14 * cell, Math.min(0.14 * cell, value - centre))) / OVERSAMPLE
        points.push({
          x: lean(sx / sum, at + cell / 2),
          y: lean(sy / sum, (row + 0.5) * cell * ROW),
          size: Math.sqrt(Math.max(0.55, Math.min(1, cover))),
          r: r / sum / 255,
          g: g / sum / 255,
          b: b / sum / 255,
        })
      }
    }
    if (points.length <= max) return { points, step }
    step *= 1.02
  }
}

const shift = (s: Sample, dx: number, dy: number): Sample => ({ step: s.step, points: s.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) })

// The photo's own pixels, inside its round frame and clear of the edge so that none peeks out.
export function samplePhoto(img: HTMLImageElement, box: { width: number; height: number }, max: number): Sample {
  const scale = Math.max(box.width / img.naturalWidth, box.height / img.naturalHeight)
  const w = img.naturalWidth * scale
  const h = img.naturalHeight * scale
  return sample(box.width, box.height, (ctx) => {
    ctx.beginPath()
    ctx.arc(box.width / 2, box.height / 2, Math.min(box.width, box.height) / 2 - 4, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(img, (box.width - w) / 2, (box.height - h) / 2, w, h)
  }, max, 2.2)
}

export function sampleText(text: string, el: HTMLElement, max: number, minStep: number, centred: boolean): Sample {
  const style = getComputedStyle(el)
  const box = el.getBoundingClientRect()
  const size = parseFloat(style.fontSize)
  // descenders may leave the line box, and Safari ignores the letter spacing
  const pad = Math.ceil(size * 0.3)
  const s = sample(box.width + pad * 2, box.height + pad * 2, (ctx) => {
    // heavier than a light title: thin strokes would be a single row of dots
    ctx.font = `${Math.max(600, Number(style.fontWeight))} ${size}px ${style.fontFamily}`
    if ('letterSpacing' in ctx) ctx.letterSpacing = style.letterSpacing
    const m = ctx.measureText(text)
    const line = parseFloat(style.lineHeight) || size
    const ascent = m.fontBoundingBoxAscent ?? size * 0.8
    const descent = m.fontBoundingBoxDescent ?? size * 0.2
    ctx.textAlign = centred ? 'center' : 'left'
    ctx.fillText(text, pad + (centred ? box.width / 2 : 0), pad + (line - ascent - descent) / 2 + ascent)
  }, max, minStep)
  return shift(s, -pad, -pad)
}

const images = new Map<string, Promise<HTMLImageElement>>()

function load(key: string, source: () => Promise<string>) {
  let image = images.get(key)
  if (!image) {
    image = source().then((src) => {
      const img = new Image()
      img.src = src
      return img.decode().then(() => img)
    })
    images.set(key, image)
  }
  return image
}

export const loadPhoto = (url: string) => load(url, async () => url)

// Firefox draws nothing for an SVG without intrinsic size, so give it one.
export const loadIcon = (url: string) =>
  load(url, async () => {
    const svg = await (await fetch(url)).text()
    const sized = svg.replace(/<svg\b([^>]*)>/, (_, attrs: string) => `<svg${attrs.replace(/\s(width|height)="[^"]*"/g, '')} width="256" height="256">`)
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized)
  })

// The icon drawn `size` wide, centred on the element it replaces.
export function sampleIcon(img: HTMLImageElement, box: { width: number; height: number }, size: number, max: number, minStep: number): Sample {
  const s = sample(size, size, (ctx) => ctx.drawImage(img, 0, 0, size, size), max, minStep)
  return shift(s, (box.width - size) / 2, (box.height - size) / 2)
}
