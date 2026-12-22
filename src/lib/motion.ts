// Smooth scroll, section marker, titles, the intro and the particle sky, all on GSAP's ticker.
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { startIntro } from './intro.ts'
import { createSky, type Pick, type Sky } from './sky/sky.ts'

gsap.registerPlugin(ScrollTrigger)
// phone toolbars resize the viewport while scrolling: heights are in svh, nothing to recompute
ScrollTrigger.config({ ignoreMobileResize: true })

type Hooks = {
  screen: HTMLElement | null
  onLand: () => void
  onPick: (pick: Pick) => void
  onSky: (sky: Sky | null) => void
}

// the caret under the top bar marks the section being read
function markSections(root: HTMLElement) {
  const links = [...root.querySelectorAll<HTMLAnchorElement>('.nav-links a')]
  const indicator = root.querySelector<HTMLElement>('.indicator')!
  let current = -1
  function mark(index: number) {
    current = index
    links.forEach((link, i) => {
      if (i === index) link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    })
    const link = links[Math.max(0, index)]
    indicator.style.translate = `${link.offsetLeft}px`
    indicator.style.scale = `${link.offsetWidth / 100} 1`
  }
  mark(0)
  const triggers = links.map((link, i) =>
    ScrollTrigger.create({
      trigger: link.hash,
      start: 'top 40%',
      end: i === links.length - 1 ? 'max' : 'bottom 40%',
      onToggle: (self) => self.isActive && mark(i),
    }),
  )
  const settle = () => mark(current)
  ScrollTrigger.addEventListener('refresh', settle)
  return () => {
    triggers.forEach((trigger) => trigger.kill())
    ScrollTrigger.removeEventListener('refresh', settle)
    indicator.removeAttribute('style')
  }
}

function animate(root: HTMLElement, canvas: HTMLCanvasElement, hooks: Hooks) {
  const html = document.documentElement

  const lenis = new Lenis()
  lenis.on('scroll', ScrollTrigger.update)
  const raf = (time: number) => lenis.raf(time * 1000)
  gsap.ticker.add(raf)
  gsap.ticker.lagSmoothing(0)

  // nav anchors: scroll with Lenis, then move focus there for keyboard users
  function follow(event: MouseEvent) {
    const link = (event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]')
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return
    const target = document.getElementById(link.hash.slice(1))
    if (!target) return
    event.preventDefault()
    history.pushState(null, '', link.hash)
    target.focus({ preventScroll: true })
    lenis.scrollTo(link.hash === '#home' ? 0 : target, { duration: 1.4 })
  }
  root.addEventListener('click', follow)

  // section titles rise out of their line, once
  const raiseTitle = (title: HTMLElement) =>
    gsap.from(title.querySelectorAll('.gl'), {
      yPercent: 110,
      duration: 0.9,
      ease: 'power4.out',
      stagger: 0.035,
      scrollTrigger: { trigger: title, start: 'top 90%', once: true },
    })
  root.querySelectorAll<HTMLElement>('.title:not([data-slot])').forEach(raiseTitle)

  // Only text that holds no particle slot moves, so the sky measures final positions.
  const hidden = gsap.utils.toArray<HTMLElement>('[data-reveal]', root)
  gsap.set(hidden, { opacity: 0, y: 18 })
  ScrollTrigger.batch(hidden, {
    start: 'top 94%',
    once: true,
    onEnter: (batch) => gsap.to(batch, { opacity: 1, y: 0, duration: 0.8, ease: 'power3.out', stagger: 0.07, clearProps: 'transform' }),
  })

  let sky: Sky | null = null
  let rise: gsap.core.Tween | null = null
  let landed = false
  function raiseSky() {
    // the class changes the layout, so it must be set before the sky measures it
    html.classList.add('sky')
    sky = createSky(canvas, root, {
      onPick: hooks.onPick,
      onDraw: () => html.classList.add('dots'),
      onFail: () => loseSky(),
    })
    if (!sky) {
      html.classList.remove('sky')
      return
    }
    // the landscape rises with the scroll
    rise = gsap.to(sky.state, {
      relief: 1,
      ease: 'none',
      scrollTrigger: { trigger: '[data-slot="relief-section"]', start: 'top top', end: 'bottom bottom', scrub: 0.6 },
    })
    if (landed) sky.start()
    hooks.onSky(sky)
  }
  function dropSky() {
    hooks.onSky(null)
    rise?.scrollTrigger?.kill()
    rise?.kill()
    sky?.destroy()
    sky = null
    html.classList.remove('sky', 'dots')
  }
  // the year is much shorter in the plain page: stay at the same point of the section being read
  function keepPlace(change: () => void) {
    const line = window.innerHeight / 2
    const section = [...root.querySelectorAll('section')].findLast((el) => el.getBoundingClientRect().top <= line)
    const before = section?.getBoundingClientRect()
    change()
    ScrollTrigger.refresh()
    if (!section || !before) return
    const after = section.getBoundingClientRect()
    const read = (line - before.top) / before.height
    lenis.scrollTo(window.scrollY + after.top + read * after.height - line, { immediate: true, force: true })
  }
  // the plain page takes over until the browser gives the context back
  function loseSky(event?: Event) {
    event?.preventDefault()
    if (!sky) return
    keepPlace(dropSky)
  }
  const regainSky = () => keepPlace(raiseSky)
  raiseSky()
  // the sky writes these titles in dots
  if (!sky) root.querySelectorAll<HTMLElement>('.title[data-slot]').forEach(raiseTitle)
  canvas.addEventListener('webglcontextlost', loseSky)
  canvas.addEventListener('webglcontextrestored', regainSky)

  // particles wait for the page: at once, or when the intro lands
  const land = () => {
    landed = true
    sky?.start()
    hooks.onLand()
  }
  let dropIntro: (() => void) | undefined
  if (hooks.screen && html.classList.contains('intro')) dropIntro = startIntro(hooks.screen, root, lenis, land)
  else land()

  return () => {
    dropIntro?.()
    root.removeEventListener('click', follow)
    canvas.removeEventListener('webglcontextlost', loseSky)
    canvas.removeEventListener('webglcontextrestored', regainSky)
    dropSky()
    gsap.ticker.remove(raf)
    lenis.destroy()
  }
}

/** Starts every scroll effect. Returns the function that removes them all. */
export function startMotion(root: HTMLElement, canvas: HTMLCanvasElement, hooks: Hooks): () => void {
  const media = gsap.matchMedia()
  // reduced motion keeps the plain page: flat graph, crisp text, a still backdrop
  media.add('(prefers-reduced-motion: no-preference)', () => animate(root, canvas, hooks))
  const unmark = markSections(root)
  // a deep link lands again once the fonts have set the final heights
  document.fonts.ready.then(() => {
    ScrollTrigger.refresh()
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView()
  })
  return () => {
    unmark()
    media.revert()
  }
}
