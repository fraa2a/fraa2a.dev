// Puts the opening screen in index.html, so it shows with the first response and does not wait for the script.
import { readFile } from 'node:fs/promises'
import subsetFont from 'subset-font'
import type { Plugin } from 'vite'
import { profile } from '../src/lib/data.ts'

const FONT = new URL('../src/assets/fonts/jetbrains-mono-latin.woff2', import.meta.url)
const CUE = 'scroll'
const handle = `@${profile.handle}`

const escape = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`)

// `--i` is the turn of each piece in the entrance
function createMarkup() {
  const letters = [...profile.name]
    .map((char, i) => `<span class="ch"><span class="gl" style="--i: ${i}">${escape(char)}</span></span>`)
    .join('')
  return `<div class="intro-screen">
      <div class="mega" aria-hidden="true">
        <span class="letters">${letters}<span class="ch ch-caret"><span class="gl" style="--i: ${profile.name.length}"></span></span></span>
      </div>
      <div class="intro-foot">
        <p style="--i: 0">${escape(handle)}</p>
        <p style="--i: 1">${escape(profile.location)}</p>
        <button class="cue" type="button" style="--i: 2">${CUE}</button>
      </div>
    </div>`
}

// only the letters on the screen, small enough to travel inside the page
async function createFont() {
  const text = profile.name + handle + profile.location + CUE
  const font = await subsetFont(await readFile(FONT), text, { targetFormat: 'woff2' })
  return `<style>@font-face{font-family:Intro;font-weight:100 800;src:url(data:font/woff2;base64,${font.toString('base64')})format("woff2")}</style>`
}

export function intro(): Plugin {
  let font: Promise<string> | undefined
  return {
    name: 'intro',
    transformIndexHtml: {
      order: 'post',
      async handler(html, { bundle }) {
        font ??= createFont()
        const page = html.replace('<!--intro-->', createMarkup).replace('</head>', `${await font}\n  </head>`)
        if (!bundle) return page
        // the stylesheet travels with the page too
        return page.replace(/<link rel="stylesheet"[^>]*href="\/([^"]+)"[^>]*>/g, (link, name: string) => {
          const file = bundle[name]
          if (file?.type !== 'asset') return link
          delete bundle[name]
          return `<style>${file.source}</style>`
        })
      },
    },
  }
}
