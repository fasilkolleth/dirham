/* Circular country-flag badge for a currency — CSS bands, no image assets/deps */
export function CountryFlag({ currency, size = 20 }) {
  const band = { position: 'absolute', left: 0, width: '100%' }
  return (
    <span style={{ width: size, height: size, borderRadius: '50%', overflow: 'hidden', position: 'relative', flexShrink: 0, boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.25)' }}>
      {currency === 'INR' ? (
        <>
          <span style={{ ...band, top: 0,        height: '34%', background: '#FF9933' }} />
          <span style={{ ...band, top: '33%',    height: '34%', background: '#F5F5F5' }} />
          <span style={{ ...band, top: '66%',    height: '34%', background: '#138808' }} />
          <span style={{ position: 'absolute', top: '50%', left: '50%', width: size * 0.16, height: size * 0.16, borderRadius: '50%', background: '#0A3161', transform: 'translate(-50%, -50%)' }} />
        </>
      ) : (
        <>
          <span style={{ ...band, top: 0,     height: '33.4%', background: '#00732F' }} />
          <span style={{ ...band, top: '33.3%', height: '33.4%', background: '#F5F5F5' }} />
          <span style={{ ...band, top: '66.6%', height: '33.4%', background: '#000' }} />
          <span style={{ position: 'absolute', top: 0, left: 0, width: '30%', height: '100%', background: '#EF3340' }} />
        </>
      )}
    </span>
  )
}
