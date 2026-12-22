<script lang="ts">
  import { onMount } from 'svelte'
  import gsap from 'gsap'
  import { profile, tools, projects, sites } from './data.ts'
  import { createGpuPainter, createStillPainter } from './backdrop.ts'

  // the texture is set from the site's own words
  const names = [...tools.flat(), ...projects, ...sites].map((item) => item.name.toLowerCase())
  const line = [profile.handle, ...names].join('  ') + '  '

  let canvas: HTMLCanvasElement

  onMount(() => {
    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    const gpu = createGpuPainter(canvas, line, names, () => paint())
    const painter = gpu ?? createStillPainter(canvas, line, names)
    if (!painter) return

    let width = 0
    let height = 0
    let ratio = 0
    let pointer: { x: number; y: number } | null = null
    // the light follows the pointer, and fades where it is when the pointer goes
    let x = 0
    let y = 0
    let light = 0

    // without WebGL the backdrop holds still too
    const frozen = () => !gpu || still.matches

    function paint() {
      painter!.draw({ time: frozen() ? 4 : gsap.ticker.time, scroll: frozen() ? 0 : window.scrollY, x, y, light: frozen() ? 0 : light })
    }

    // GSAP's ticker is the page's only loop; it stops while the tab is hidden
    function tick(_time: number, delta: number) {
      // the same easing at any refresh rate
      const ease = 1 - Math.pow(0.86, Math.min(delta, 100) * 0.03)
      if (pointer) {
        // an unlit light appears under the pointer instead of flying to it
        const snap = light < 0.02 ? 1 : ease
        x += (pointer.x - x) * snap
        y += (pointer.y - y) * snap
      }
      light += ((pointer ? 1 : 0) - light) * ease
      paint()
    }

    function sync() {
      gsap.ticker.remove(tick)
      if (frozen()) paint()
      else gsap.ticker.add(tick)
    }

    function resize(force = false) {
      const small = canvas.clientWidth < 700
      const next = Math.min(window.devicePixelRatio || 1, small ? 1.25 : 1.5)
      // phone toolbars fire resize while scrolling without changing the canvas
      if (!force && canvas.clientWidth === width && canvas.clientHeight === height && next === ratio) return
      width = canvas.clientWidth
      height = canvas.clientHeight
      ratio = next
      painter!.resize({ width, height, ratio, cellW: small ? 12 : 14, cellH: small ? 40 : 38, size: small ? 13 : 15 })
      paint()
    }

    function move(event: PointerEvent) {
      pointer = { x: event.clientX, y: event.clientY }
    }

    // a finger leaves when it lifts; a mouse only when it leaves the window
    function lift(event: PointerEvent) {
      if (event.pointerType === 'touch') pointer = null
    }

    function leave() {
      pointer = null
    }

    resize()
    sync()
    // not the window's resize: WebKit can run this script before the stylesheet has sized the canvas
    const sizes = new ResizeObserver(() => resize())
    sizes.observe(canvas)
    // draw the words again in the real font; asked before `load`, WebKit may not know the font yet
    const redraw = () => document.fonts.load('800 16px "JetBrains Mono"').then(() => resize(true))
    if (document.readyState === 'complete') redraw()
    else window.addEventListener('load', redraw, { once: true })
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerup', lift)
    window.addEventListener('pointercancel', lift)
    document.documentElement.addEventListener('pointerleave', leave)
    still.addEventListener('change', sync)

    return () => {
      gsap.ticker.remove(tick)
      painter.destroy()
      sizes.disconnect()
      window.removeEventListener('load', redraw)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', lift)
      window.removeEventListener('pointercancel', lift)
      document.documentElement.removeEventListener('pointerleave', leave)
      still.removeEventListener('change', sync)
    }
  })
</script>

<canvas class="backdrop" bind:this={canvas} aria-hidden="true"></canvas>
