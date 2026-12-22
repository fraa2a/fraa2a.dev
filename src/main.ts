import { mount } from 'svelte'
import App from './App.svelte'

const target = document.getElementById('app')

if (!target) {
  throw new Error('The portfolio mount point is missing.')
}

// Preloaded, so usually here before this script: lines that wrap differently would move the page.
const fonts = Promise.all(['16px Geist', '16px "JetBrains Mono"'].map((font) => document.fonts.load(font)))
await Promise.race([fonts, new Promise((done) => setTimeout(done, 1000))]).catch(() => {})

mount(App, { target })
