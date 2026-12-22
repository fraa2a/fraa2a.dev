// The opening screen: the giant name waits for the first gesture, then flies into the top bar.
import gsap from 'gsap'
import type Lenis from 'lenis'

const FLIGHT = 1.2

export function shouldPlayIntro() {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  const play =
    !sessionStorage.getItem('intro') &&
    !location.hash &&
    !window.scrollY &&
    entry?.type !== 'back_forward' &&
    !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  // once per session: a skipped intro counts too
  if (!play) sessionStorage.setItem('intro', '1')
  return play
}

/** Returns the function that drops the intro at once. `land` runs when the page takes over. */
export function startIntro(screen: HTMLElement, root: HTMLElement, lenis: Lenis, land: () => void) {
  const one = (from: ParentNode, selector: string) => from.querySelector<HTMLElement>(selector)!
  const all = (from: ParentNode, selector: string) => [...from.querySelectorAll<HTMLElement>(selector)]
  const main = one(root, 'main')
  const footer = one(root, 'footer')
  const links = all(root, '.nav-links .gl')
  const input = new AbortController()
  const listen = { signal: input.signal, passive: false }
  let flight: gsap.core.Timeline | null = null
  let landed = false
  let quiet = 0
  let cap = 0
  let dropped = false

  lenis.stop()
  // far enough to leave the 44px tall link, not only the line
  gsap.set(links, { yPercent: 230 })
  const letters = all(screen, '.mega .gl')
  const extras = all(screen, '.intro-foot > *')
  gsap.set([...letters, ...extras], { opacity: 0 })

  let entrance: gsap.core.Timeline | null = null
  function enter() {
    if (entrance || dropped) return
    entrance = gsap
      .timeline()
      .fromTo(
        letters,
        { yPercent: 45, scaleY: 2.1, opacity: 0, transformOrigin: '50% 100%' },
        { yPercent: 0, scaleY: 1, opacity: 1, duration: 1.1, ease: 'expo.out', stagger: 0.08 },
      )
      .fromTo(extras, { y: 18 }, { y: 0, opacity: 1, duration: 0.8, ease: 'power3.out', stagger: 0.1 }, 0.5)
  }
  // the giant name must not flash in the fallback font
  Promise.race([document.fonts.load('700 100px "JetBrains Mono"'), new Promise((done) => setTimeout(done, 700))]).then(enter, enter)

  function release() {
    input.abort()
    clearTimeout(quiet)
    clearTimeout(cap)
    lenis.start()
  }

  function drop() {
    if (dropped) return
    dropped = true
    entrance?.kill()
    flight?.kill()
    gsap.set([main, footer, ...links], { clearProps: 'all' })
    document.documentElement.classList.remove('intro')
    land()
  }

  function finish() {
    landed = true
    lenis.scrollTo(0, { immediate: true, force: true })
    drop()
    // trackpad momentum outlives the flight: hand the wheel back once it goes quiet
    quiet = window.setTimeout(release, 160)
    cap = window.setTimeout(release, 900)
  }

  function play() {
    if (flight || dropped) return
    sessionStorage.setItem('intro', '1')
    enter()
    entrance!.progress(1)
    screen.classList.add('playing')

    const slots = all(root, '.brand .slot')
    const indicator = one(root, '.indicator')
    const first = one(root, '.nav-links a').getBoundingClientRect()
    const mega = one(screen, '.mega')
    const scale = parseFloat(getComputedStyle(slots[0]).fontSize) / parseFloat(getComputedStyle(mega).fontSize)
    const gap = 0.09
    // phones have no section links, so the caret has no indicator to become
    const linked = first.width > 0
    const lastSlot = slots[slots.length - 1].getBoundingClientRect()

    flight = gsap.timeline({ paused: true, defaults: { duration: 1 }, onComplete: finish })
    const chars = all(screen, '.mega .ch')
    const lastLetter = chars[chars.length - 2].getBoundingClientRect()
    chars.forEach((letter, i) => {
      const caret = letter.classList.contains('ch-caret')
      const box = letter.getBoundingClientRect()
      let to: { left: number; top: number; sx: number; sy: number }
      if (!caret) {
        const slot = slots[i].getBoundingClientRect()
        to = { left: slot.left, top: slot.top, sx: scale, sy: scale }
      } else if (linked) {
        to = { left: first.left, top: indicator.getBoundingClientRect().top, sx: first.width / box.width, sy: indicator.offsetHeight / box.height }
      } else {
        // it lands as the caret after the name, keeping its place in the lockup, then blinks out
        const left = lastSlot.right + (box.left - lastLetter.right) * scale
        to = { left, top: lastSlot.top + (box.top - lastLetter.top) * scale, sx: scale, sy: scale }
      }
      const at = i * gap
      const turn = [-14, 11, -9, 13, 0][i] ?? 0
      gsap.set(letter, { transformOrigin: '0 0' })
      flight!
        .to(letter, { x: to.left - box.left, ease: 'power2.inOut' }, at)
        .to(letter, { y: to.top - box.top, ease: 'power3.out' }, at)
        .to(letter, { scaleX: to.sx, scaleY: to.sy, ease: 'power1.inOut' }, at)
        .to(letter, { rotation: turn, duration: 0.45, ease: 'sine.out' }, at)
        .to(letter, { rotation: 0, duration: 0.55, ease: 'sine.inOut' }, at + 0.45)
    })
    if (!linked) flight.to(chars[chars.length - 1], { opacity: 0, duration: 0.3, ease: 'steps(1)' }, flight.duration())
    flight
      .to(extras, { opacity: 0, y: -40, duration: 0.55 }, 0)
      .to(links, { yPercent: 0, duration: 0.5, stagger: 0.022, ease: 'power3.out' }, 3 * gap + 0.45)
      .fromTo([main, footer], { opacity: 0 }, { opacity: 1, duration: 0.7, ease: 'power1.out' }, 0.6)
    flight.timeScale(flight.duration() / FLIGHT).play()
  }

  // wheel and touch must not scroll the page hidden behind the intro
  function hold(event: Event) {
    if (landed) {
      clearTimeout(quiet)
      quiet = window.setTimeout(release, 160)
      return
    }
    if (event.cancelable) event.preventDefault()
    play()
  }
  window.addEventListener('wheel', hold, listen)
  window.addEventListener('touchmove', hold, listen)
  window.addEventListener('touchstart', () => !landed && play(), { signal: input.signal, passive: true })
  screen.addEventListener('click', play, listen)
  window.addEventListener(
    'keydown',
    (event) => {
      if (landed || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
      // Tab and Enter keep their job, scroll keys only start the flight
      if ([' ', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) event.preventDefault()
      play()
    },
    listen,
  )
  // the scrollbar, find-in-page or assistive tech moved the page: get out of the way
  window.addEventListener('scroll', () => !landed && window.scrollY > 2 && (drop(), release()), { signal: input.signal, passive: true })

  return () => {
    drop()
    release()
  }
}
