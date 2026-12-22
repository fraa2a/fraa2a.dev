# fraa™ portfolio

A personal portfolio for Francesco, with a restrained dark interface, subtle translucent surfaces, and a violet accent.

## Tech Stack

* Svelte 5
* TypeScript
* Vite
* CSS
* GSAP, ScrollTrigger and Lenis

Geist and JetBrains Mono are hosted with the site (`src/assets/fonts/`), in the Latin and Latin Extended subsets and the weights in use, under the SIL Open Font License.

## The page

Once per browser session the page opens on the giant name, which flies into the top bar on the first wheel, touch, key or click. The build writes that screen into `index.html` from `src/lib/data.ts` (`plugins/intro.ts`), with the styles and a font of just its letters, so it shows before the script arrives. Behind everything, words taken from `src/lib/data.ts` drift on a canvas. Particles (plain WebGL2, computed on the GPU, `src/lib/sky/`) form the tool icons and the closing handle, and turn the last year of GitHub contributions into a 3D landscape. Scroll is smoothed with Lenis and drives the landscape through GSAP ScrollTrigger, on one ticker. With reduced motion the page is static; without WebGL2 or with reduced motion it shows the flat contribution graph. If the browser takes the graphics context away, the page falls back to that version until it gets it back.

## Development

Install dependencies:

```bash
bun install
```

Start the development server:

```bash
bun dev
```

Build for production:

```bash
bun run build
```

Preview the production build:

```bash
bun run preview
```

## License

The source code of this website is licensed under the MIT License. The fonts keep their own licence, next to the files.

Personal content, branding, text, images, logos and the name `fraa™` are not covered by the MIT License and may not be reused without permission.
