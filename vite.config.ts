import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig } from 'vite'
import { intro } from './plugins/intro.ts'

export default defineConfig({
  plugins: [svelte(), intro()],
})
