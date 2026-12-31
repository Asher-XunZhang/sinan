import React from 'react'
export function Waves() {
  return (
    <svg aria-hidden="true" className="scenery" viewBox="0 0 600 230" preserveAspectRatio="xMaxYMid meet">
      <defs>
        <linearGradient id="wash" x1="0" y1="0" x2="1" y2=".4">
          <stop stopColor="#e1f3ed" />
          <stop offset=".58" stopColor="#c9efe3" />
          <stop offset="1" stopColor="#a3ddda" />
        </linearGradient>
        <linearGradient id="roll" x1="0" y1=".8" x2=".26" y2=".1">
          <stop stopColor="#007d78" />
          <stop offset=".6" stopColor="#16b09a" />
          <stop offset="1" stopColor="#61d5bc" />
        </linearGradient>
        <linearGradient id="fin" x1="0" y1=".2" x2=".8" y2=".5">
          <stop stopColor="#ffcc76" />
          <stop offset="1" stopColor="#ff8651" />
        </linearGradient>
      </defs>
      <rect fill="url(#wash)" width="600" height="230" />
      <g fill="none" stroke="#ffffff85">
        {Array.from({ length: 33 }, (_, i) => (
          <path
            key={i}
            d={
              'M40 ' +
              (70 + i * 6) +
              ' Q220 ' +
              (-15 + i * 3) +
              ' 390 ' +
              (25 + i * 4) +
              'T690 ' +
              (-95 + i * 5)
            }
          />
        ))}
      </g>
      <path d="M0 187 C194 234 201 66 401 114 S562 55 630 48V260H0" fill="#fff" opacity=".54" />
      <path d="M-20 170 C195 309 190 58 433 144 Q518 164 620 54V250H-20" fill="url(#roll)" opacity=".86" />
      <path d="M30 231 C265 235 250 94 455 170 Q530 202 630 130V270H30" fill="#087f81" />
      {Array.from({ length: 32 }, (_, i) => (
        <path
          key={i}
          d={
            'M-10 ' +
            (192 + i * 3) +
            ' C202 ' +
            (312 + i * 2) +
            ' 199 ' +
            (67 + i * 2.3) +
            ' 426 ' +
            (149 + i * 3) +
            ' Q539 ' +
            (185 + i * 3) +
            ' 616 ' +
            (76 + i * 5.8)
          }
          stroke="#ffffff75"
          strokeWidth=".8"
          fill="none"
        />
      ))}
      <path
        d="M195 170 C218 60 257 158 292 83 S178 91 279 104 Q330 112 370 80"
        stroke="#007969"
        strokeWidth="1.4"
        strokeDasharray="5 5"
        fill="none"
      />
      <g
        transform="translate(350 47) scale(.86) rotate(-7 70 56)"
        style={{ filter: 'drop-shadow(0 10px 8px #12584938)' }}
      >
        <path fill="white" d="M0 36L161 0L78 69Z" />
        <path fill="#e9944c" d="M56 60L161 0L63 102Z" />
        <path fill="url(#fin)" d="M63 102L81 67L161 0Z" />
        <path fill="#fffaf2" d="M72 69L161 0L112 105Z" />
      </g>
    </svg>
  )
}
export function Mountain() {
  let z = 43
  const rand = () => (z = (z * 16807) % 2147483647) / 2147483647
  return (
    <svg aria-hidden="true" className="ink" viewBox="0 0 1500 580" preserveAspectRatio="xMidYMid slice">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#ede5cf" />
          <stop offset=".54" stopColor="#f7e8ca" />
          <stop offset="1" stopColor="#f8f6ee" />
        </linearGradient>
        <filter id="grain">
          <feTurbulence type="fractalNoise" baseFrequency=".61" numOctaves="3" stitchTiles="stitch" />
        </filter>
        <linearGradient id="mist" x2="0" y2="1">
          <stop stopColor="#faf7ef" stopOpacity="0" />
          <stop offset="1" stopColor="#faf7ef" />
        </linearGradient>
      </defs>
      <rect width="1500" height="580" fill="url(#sky)" />
      <circle cx="1095" cy="134" r="55" fill="#ec7950" opacity=".86" />
      {['#dbb89e', '#ccac92', '#b4a494', '#91a19a', '#698e88', '#406f70', '#285960', '#1c4245'].map(
        (fill, j) => {
          let y = 0,
            arr = Array.from({ length: 761 }, (_, k) => {
              y = y * 0.95 + (rand() - 0.5) * 5
              let x = k * 2,
                edge = Math.abs(x - 760) / 760
              return (
                x +
                ',' +
                Math.round(
                  260 +
                    j * 37 -
                    150 * edge -
                    46 * Math.cos(0.012 * x + j * 1.36) -
                    15 * Math.sin(x * 0.017 - j * 2.6) -
                    8 * Math.cos(x * 0.048 + j) -
                    y -
                    (j > 4 && edge > 0.68 ? rand() ** 4 * 18 : 0),
                )
              )
            })
          return (
            <g key={j} className="ridge" style={{ '--d': j + 1 }}>
              <polygon points={'0,600 ' + arr.join(' ') + ' 1520,600'} fill={fill} />
              <rect width="1500" y={155 + j * 36} height={160} fill="url(#mist)" opacity=".67" />
            </g>
          )
        },
      )}
      <rect
        width="1500"
        height="580"
        filter="url(#grain)"
        opacity=".13"
        style={{ mixBlendMode: 'multiply' }}
      />
      {[
        [321, 124],
        [355, 116],
        [380, 90],
        [307, 89],
        [339, 136],
      ].map(([x, y], i) => (
        <path
          key={i}
          d={'M' + x + ' ' + y + 'q6 -1 11 4 q4 -6 10 -6'}
          stroke="#243839"
          strokeWidth={1.8 - i * 0.2}
          fill="none"
        />
      ))}
      <rect width="1500" y="365" height="215" fill="url(#mist)" />
    </svg>
  )
}
