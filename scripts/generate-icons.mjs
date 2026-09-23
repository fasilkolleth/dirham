// Generates the favicon + PWA / iOS home-screen PNG icons from the app mark.
// Run with:  npm run icons   (requires the `sharp` devDependency)
// Keep the glyph/gradient in sync with src/components/shared/LogoMark.jsx
import sharp from 'sharp'
import { mkdir, writeFile } from 'node:fs/promises'

const GRAD = `<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#7B7FFF"/>
    <stop offset="1" stop-color="#4A4EDB"/>
  </linearGradient>`

// Nest mark — a simple house/roof glyph. Bounding box is a square (320×320)
// centered with an equal 96px margin on all sides so it reads correctly once
// iOS applies its own (tighter) squircle mask on top — asymmetric margins are
// what made the roof look "stretched" wide on the home screen.
const GLYPH = `<g fill="none" stroke="#FFFFFF" stroke-width="44" stroke-linecap="round" stroke-linejoin="round">
    <path d="M96,416 V256 L256,96 L416,256 V416"/>
    <path d="M201,416 V280 H311 V416"/>
  </g>`

// Full-bleed: corners filled edge-to-edge (platforms apply their own mask/rounding).
const fullBleed = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>${GRAD}</defs>
  <rect width="512" height="512" fill="url(#g)"/>
  ${GLYPH}
</svg>`

// Rounded squircle (~22%): for the favicon / "any" icons shown un-masked.
const rounded = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>${GRAD}</defs>
  <rect width="512" height="512" rx="112" fill="url(#g)"/>
  ${GLYPH}
</svg>`

const png = (svg, size, file) => sharp(Buffer.from(svg)).resize(size, size).png().toFile(file)

await mkdir('public/icons', { recursive: true })

// PWA "any" icons + favicon → rounded
await png(rounded, 192, 'public/icons/icon-192.png')
await png(rounded, 512, 'public/icons/icon-512.png')
await png(rounded, 32, 'public/favicon-32.png')

// Maskable (Android) + apple-touch (iOS home screen) → full-bleed, opaque
await png(fullBleed, 512, 'public/icons/maskable-512.png')
await png(fullBleed, 180, 'public/apple-touch-icon.png')

// Vector favicon (rounded)
await writeFile('public/favicon.svg', rounded.trimStart() + '\n')

console.log('✓ icons generated')
