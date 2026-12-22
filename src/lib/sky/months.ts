// The months' names in front of the year. Drawn, because moving a dozen elements costs a style pass every frame.
export type Label = { text: string; x: number; y: number }

// how far the canvas reaches past the stage: labels stand in front of the year
const MARGIN = 40

// From the middle of a line of text to its baseline: each browser rounds it its own way.
function measureBaseline(font: string, parent: HTMLElement) {
  const line = document.createElement('div')
  const mark = document.createElement('span')
  line.style.cssText = `position: absolute; font: ${font}; line-height: inherit`
  mark.style.display = 'inline-block'
  line.append('x', mark)
  parent.append(line)
  const box = line.getBoundingClientRect()
  const baseline = mark.getBoundingClientRect().bottom - box.top - box.height / 2
  line.remove()
  return baseline
}

export function createMonths(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!
  let shown = ''
  let placed = ''
  let baseline = 0
  return {
    /** `labels` are placed in the stage. */
    draw(labels: Label[], stage: DOMRect, visible: boolean) {
      const opacity = visible ? '1' : '0'
      if (canvas.style.opacity !== opacity) canvas.style.opacity = opacity
      const ratio = window.devicePixelRatio || 1
      // browsers move a canvas to whole pixels and leave text where it is, so this one starts on them
      const x0 = Math.floor(stage.left)
      const y0 = Math.floor(stage.top) - MARGIN
      const w = Math.ceil(stage.right) - x0
      const h = Math.ceil(stage.bottom) + MARGIN - y0
      const left = stage.left - x0
      const top = stage.top - y0
      const box = `left: ${-left}px; top: ${-top}px; width: ${w}px; height: ${h}px`
      const key = [box, ratio, ...labels.map(({ x, y }) => `${x},${y}`)].join(' ')
      if (key === shown) return
      shown = key
      if (box !== placed || canvas.width !== Math.round(w * ratio)) {
        placed = box
        canvas.style.cssText = `${box}; opacity: ${opacity}`
        canvas.width = Math.round(w * ratio)
        canvas.height = Math.round(h * ratio)
        const { color, fontSize, fontFamily } = getComputedStyle(canvas)
        ctx.scale(ratio, ratio)
        ctx.font = `${fontSize} ${fontFamily}`
        ctx.fillStyle = color
        baseline = measureBaseline(ctx.font, canvas.parentElement!)
      }
      ctx.clearRect(0, 0, w, h)
      for (const { text, x, y } of labels) ctx.fillText(text, left + x - ctx.measureText(text).width / 2, top + y + baseline)
    },
  }
}
