<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { describeDay, parseDay, summarize, type Day } from './days.ts'
  import type { Pick } from './sky/sky.ts'
  import Split from './Split.svelte'

  let {
    handle,
    fallback,
    pick = null,
    ondays,
    oncursor,
  }: {
    handle: string
    fallback: string
    pick?: Pick
    ondays: (days: (Day | null)[]) => void
    oncursor: (index: number) => void
  } = $props()

  let days: (Day | null)[] = $state([])
  let total = $state(0)
  let failed = $state(false)
  let tip: { text: string; x: number; y: number } | null = $state(null)
  let box: HTMLDivElement | undefined = $state()
  let scroller: HTMLDivElement | undefined = $state()
  let cursor = -1

  const monthFmt = new Intl.DateTimeFormat('en', { month: 'short' })

  // a month label sits on the week column where that month starts
  let months = $derived(
    days.flatMap((d, i) =>
      d?.date.endsWith('-01') ? [{ label: monthFmt.format(parseDay(d.date)), col: Math.floor(i / 7) + 1 }] : [],
    ),
  )
  let stats = $derived(summarize(days))
  let count = $derived(days.filter(Boolean).length)

  onMount(async () => {
    try {
      const res = await fetch(`https://github-contributions-api.jogruber.de/v4/${handle}?y=last`)
      if (!res.ok) throw new Error(String(res.status))
      const data: { total: { lastYear: number }; contributions: Day[] } = await res.json()
      // pad the first week so every column starts on Sunday
      days = [...Array(parseDay(data.contributions[0].date).getDay()).fill(null), ...data.contributions]
      total = data.total.lastYear
      // on narrow screens the flat graph scrolls: start from the most recent weeks
      await tick()
      scroller?.scrollTo({ left: scroller.scrollWidth })
      ondays($state.snapshot(days))
    } catch {
      failed = true
    }
  })

  function show(event: MouseEvent) {
    const cell = event.target as HTMLElement
    const day = cell.dataset.i === undefined ? null : days[+cell.dataset.i]
    if (!day || !box) return
    const c = cell.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    tip = {
      text: describeDay(day),
      // keep the ~200px tooltip inside the graph near its edges
      x: Math.min(Math.max(c.left - b.left + c.width / 2, 100), b.width - 100),
      y: c.top - b.top,
    }
  }

  // arrows walk the landscape: up and down by a day, left and right by a week
  function walk(event: KeyboardEvent) {
    const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key]
    if (event.key === 'Escape') cursor = -1
    else if (step === undefined || !count) return
    else {
      event.preventDefault()
      cursor = cursor < 0 ? count - 1 : Math.min(count - 1, Math.max(0, cursor + step))
    }
    oncursor(cursor)
  }

  function leave() {
    cursor = -1
    oncursor(cursor)
  }

  let stageWidth = $state(0)
  let pickX = $derived(pick ? Math.min(Math.max(pick.x, 116), stageWidth - 116) : 0)
</script>

<section class="year" class:failed id="contributions" tabindex="-1" aria-labelledby="year-title" data-slot="relief-section">
  <div class="year-view">
    <header class="year-head">
      <h2 class="title" id="year-title"><Split text="contributions" /></h2>
      <p class="year-total">
        {#if total}
          <strong>{total.toLocaleString('en')}</strong> contributions in the last year
        {:else if !failed}
          reading github.com/{handle}
        {/if}
      </p>
      <p class="year-note">Commits, pull requests, issues and reviews.</p>
    </header>

    {#if failed}
      <img class="graph" src={fallback} alt="GitHub contribution graph for {handle}" width="663" height="104" loading="lazy" />
    {:else}
      <!-- focusable so the arrow keys can read single days -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="stage"
        role="application"
        tabindex="0"
        aria-label="Contribution landscape for {handle}. Arrow keys read single days."
        data-slot="relief"
        bind:clientWidth={stageWidth}
        onkeydown={walk}
        onblur={leave}
      >
        {#each months as m}
          <span class="month" data-week={m.col - 1} aria-hidden="true">{m.label}</span>
        {/each}
        {#if pick}
          <div class="contrib-tip" style="left: {pickX}px; top: {pick.y}px">{describeDay(pick.day)}</div>
        {/if}
      </div>
      <p class="sr-only" aria-live="polite">{pick ? describeDay(pick.day) : ''}</p>

      <div class="contrib" bind:this={box} style="--weeks: {Math.ceil(days.length / 7) || 53}">
        <div class="contrib-scroll" bind:this={scroller}>
          <div class="contrib-months" aria-hidden="true">
            {#each months as m}
              <span style="grid-column: {m.col}">{m.label}</span>
            {/each}
          </div>
          <!-- tooltip is a mouse extra; the totals are in the aria-label -->
          <!-- svelte-ignore a11y_mouse_events_have_key_events -->
          <div
            class="contrib-grid"
            role="img"
            aria-label="GitHub contributions for {handle}: {total} in the last year"
            onmouseover={show}
            onmouseleave={() => (tip = null)}
          >
            {#each days as d, i}
              <span class="cell" class:empty={!d} data-i={d ? i : undefined} data-level={d?.level}></span>
            {/each}
          </div>
        </div>
        {#if tip}
          <div class="contrib-tip" style="left: {tip.x}px; top: {tip.y}px">{tip.text}</div>
        {/if}
      </div>

      <div class="year-foot">
        {#if stats.best}
          <dl class="stats">
            <div>
              <dt>active days</dt>
              <dd><strong>{stats.active}</strong> of {count} days</dd>
            </div>
            <div>
              <dt>longest streak</dt>
              <dd><strong>{stats.longest}</strong> days</dd>
            </div>
            <div>
              <dt>busiest day</dt>
              <dd><strong>{stats.best.count}</strong> contributions</dd>
            </div>
          </dl>
          <p class="legend">
            <span class="legend-height">height = contributions per day</span>
            <span aria-hidden="true">less <i data-level="0"></i><i data-level="1"></i><i data-level="2"></i><i data-level="3"></i><i data-level="4"></i> more</span>
          </p>
        {/if}
      </div>
    {/if}
  </div>
</section>
