import { useId } from 'react'

// The app mark: brand-gradient squircle with an upward "growth" trend glyph.
// Keep this in sync with scripts/generate-icons.mjs (favicon + PWA/home-screen icons).
export function LogoMark({ size = 36, className }) {
  const id = useId()
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" className={className} role="img" aria-label="App logo">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7B7FFF" />
          <stop offset="1" stopColor="#4A4EDB" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="112" fill={`url(#${id})`} />
      {/* Nest mark — a simple house/roof glyph, square bounding box, equal margins */}
      <g fill="none" stroke="#fff" strokeWidth="44" strokeLinecap="round" strokeLinejoin="round">
        <path d="M96,416 V256 L256,96 L416,256 V416" />
        <path d="M201,416 V280 H311 V416" />
      </g>
    </svg>
  )
}
