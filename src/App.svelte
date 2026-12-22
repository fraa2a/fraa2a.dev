<script lang="ts">
  import { onMount } from 'svelte'
  import { ScrollTrigger } from 'gsap/ScrollTrigger'
  import { profile, tools, projects, sites } from './lib/data.ts'
  import Contributions from './lib/Contributions.svelte'
  import Backdrop from './lib/Backdrop.svelte'
  import Split from './lib/Split.svelte'
  import type { Day } from './lib/days.ts'
  import { shouldPlayIntro } from './lib/intro.ts'
  import { startMotion } from './lib/motion.ts'
  import type { Pick, Sky } from './lib/sky/sky.ts'

  let overcharged = $state(false)
  let pick: Pick = $state(null)
  let root: HTMLElement
  let live: HTMLCanvasElement
  let screen: HTMLElement | undefined = $state()
  const sections = ['about', 'tools', 'contributions', 'projects', 'web']
  // decided before the first render, so the page never flashes behind the intro
  let intro = $state(shouldPlayIntro())
  document.documentElement.classList.toggle('intro', intro)
  let sky: Sky | null = null
  let days: (Day | null)[] = []

  function showDays(next: (Day | null)[]) {
    days = next
    // the landscape section changes height once it has data
    sky?.setDays(days).then(() => ScrollTrigger.refresh())
  }

  function stopOvercharge() {
    overcharged = false
    document.documentElement.classList.remove('overcharged')
  }

  function startOvercharge() {
    overcharged = true
    document.documentElement.classList.add('overcharged')
  }

  onMount(() => {
    const secretCode = [
      'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown',
      'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a',
    ]
    let position = 0
    const stopMotion = startMotion(root, live, {
      screen: screen ?? null,
      onLand: () => (intro = false),
      onPick: (next) => (pick = next),
      onSky: (next) => {
        sky = next
        if (sky && days.length) showDays(days)
      },
    })

    function handleKeydown(event: KeyboardEvent) {
      if (event.key === 'Escape' && overcharged) {
        stopOvercharge()
        return
      }

      if (event.key === secretCode[position]) {
        position += 1
      } else {
        position = event.key === secretCode[0] ? 1 : 0
      }

      if (position === secretCode.length) {
        position = 0
        startOvercharge()
      }
    }

    window.addEventListener('keydown', handleKeydown)
    return () => {
      window.removeEventListener('keydown', handleKeydown)
      stopMotion()
      document.documentElement.classList.remove('overcharged', 'intro')
    }
  })
</script>

<Backdrop />
<canvas class="sky-canvas" bind:this={live} aria-hidden="true"></canvas>

<div class="page" id="home" bind:this={root}>
  <a class="skip" href="#about">Skip to content</a>

  <header class="nav">
    <a class="brand" href="#home" aria-label="{profile.name}, back to top">
      {#each [...profile.name] as char}<span class="slot" aria-hidden="true">{char}</span>{/each}
    </a>
    <nav class="nav-links" aria-label="Sections">
      {#each sections as section}
        <a href="#{section}">
          <span class="sr-only">{section}</span><span aria-hidden="true">{#each [...section] as char}<span class="gl">{char}</span>{/each}</span>
        </a>
      {/each}
      <span class="indicator" aria-hidden="true"></span>
    </nav>
  </header>

  <main>
    <h1 class="sr-only">{profile.name}</h1>

    <section class="about" id="about" tabindex="-1" aria-label="About">
      <div class="side">
        <img class="avatar" data-slot="avatar" src="/avatar.jpg" alt="Portrait of {profile.name}" width="300" height="300" />
        <ul class="info">
          <li><span class="ico ico-github" aria-hidden="true"></span><a href={profile.github} target="_blank" rel="noreferrer">@{profile.handle}</a></li>
          <li><span class="ico ico-location" aria-hidden="true"></span>{profile.location}</li>
          <li><span class="ico ico-mail" aria-hidden="true"></span><a href="mailto:{profile.email}">{profile.email}</a></li>
          <li><span class="ico ico-discord" aria-hidden="true"></span><span><span class="sr-only">Discord: </span>@{profile.handle}</span></li>
        </ul>
      </div>

      <div class="bio">
        {#each profile.bio as paragraph}
          <p>{paragraph}</p>
        {/each}
      </div>
    </section>

    <section class="block" id="tools" tabindex="-1" aria-labelledby="tools-title" data-slot="tool-section">
      <h2 class="title" id="tools-title"><Split text="tools" /></h2>
      {#each tools as row}
        <ul class="tools">
          {#each row as tool}
            <li data-hover style={`--tool-color: ${tool.color}; --icon: url(/icons/tools/${tool.icon}.svg)`}>
              <span class="tool-ico" aria-hidden="true" data-slot="tool" data-icon="/icons/tools/{tool.icon}.svg" data-color={tool.color}></span>
              <span class="tool-name">{tool.name}</span>
            </li>
          {/each}
        </ul>
      {/each}
    </section>

    <Contributions
      handle={profile.handle}
      fallback={profile.contributions}
      {pick}
      ondays={showDays}
      oncursor={(index) => sky?.setCursor(index)}
    />

    <section class="block" id="projects" tabindex="-1" aria-labelledby="projects-title" data-section="projects">
      <h2 class="title" id="projects-title" data-slot="title"><Split text="projects" /></h2>
      <ul class="projects">
        {#each projects as project (project.name)}
          <li>
            {#if project.href}
              <a class="project" href={project.href} target="_blank" rel="noreferrer">
                <span class="project-name">{project.name}</span>
                <span class="project-description" data-reveal>{project.description}</span>
              </a>
            {:else}
              <div class="project">
                <span class="project-name">{project.name}</span>
                <span class="project-description" data-reveal>{project.description}<span class="tag">private</span></span>
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    </section>

    <section class="block" id="web" tabindex="-1" aria-labelledby="web-title" data-section="web">
      <h2 class="title" id="web-title" data-slot="title"><Split text="web" /></h2>
      <ul class="projects">
        {#each sites as site (site.name)}
          <li>
            <a class="project" href={site.href} target="_blank" rel="noreferrer">
              <span class="project-name">{site.name}</span>
              <span class="project-description" data-reveal>{site.description}<span class="domain">{new URL(site.href).hostname.replace(/^www\./, '')}</span></span>
            </a>
          </li>
        {/each}
      </ul>
    </section>

    <div class="mark"><span data-slot="mark">@{profile.handle}</span></div>
  </main>

  <footer class="footer">
    <span>fraa™</span>
    <a href={profile.github} target="_blank" rel="noreferrer">github.com/{profile.handle}</a>
  </footer>
</div>

{#if intro}
  <div class="intro-screen" bind:this={screen}>
    <div class="mega" aria-hidden="true">
      <span class="letters">
        {#each [...profile.name] as char}<span class="ch"><span class="gl">{char}</span></span>{/each}<span class="ch ch-caret"><span class="gl"></span></span>
      </span>
    </div>
    <div class="intro-foot">
      <p>@{profile.handle}</p>
      <p>{profile.location}</p>
      <button class="cue" type="button">scroll</button>
    </div>
  </div>
{/if}

{#if overcharged}
  <div class="overcharge-toast" role="status" aria-live="polite">
    <div class="overcharge-copy">
      <strong>OVERCHARGED</strong>
      <span>Press Esc or close this notice to cool down.</span>
    </div>
    <button type="button" onclick={stopOvercharge} aria-label="Power down overcharged mode"><span>×</span></button>
  </div>
{/if}
