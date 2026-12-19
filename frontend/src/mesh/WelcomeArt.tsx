const buildings = [82, 106, 62, 98, 132, 83, 67, 112, 72, 52, 90, 61, 40, 75, 55, 29, 42]

export function Skyline({ india = false }: { india?: boolean }) {
  return (
    <svg aria-hidden="true" className={`shore ${india ? 'east' : 'west'}`} viewBox="0 0 380 280">
      <g transform={india ? 'translate(380 0) scale(-1 1)' : ''}>
        {[0, 1].map((layer) => (
          <g
            key={layer}
            opacity={layer ? 0.75 : 0.35}
            transform={layer ? 'translate(-10 0)' : 'translate(8 -22)'}
          >
            {buildings.map((h, i) => (
              <g transform={`translate(${i * 21} ${242 - h})`} key={i}>
                <path fill="#a9dafa" d={`M0 ${h}V0H18V${h}`} />
                <path fill="#76bced" d={`M13 0H18V${h}H13Z`} />
                {Array.from({ length: Math.floor(h / 9) }, (_, k) => (
                  <path key={k} stroke="#e6f7ff" strokeWidth="3" d={`M2 ${6 + k * 9}h9`} />
                ))}
              </g>
            ))}{' '}
          </g>
        ))}
        <g stroke="#b4e1ff" fill="#60ade4" strokeWidth="2">
          {india ? (
            <g transform="translate(75 5)">
              <path
                fill="#87c6f1"
                d="M0 237V136H44V117H124V136H168V237H109V204Q109 181 84 166Q59 181 59 204V237ZM22 236V201Q29 184 36 201V236ZM132 236V201Q139 184 146 201V236Z"
              />
              <path
                d="M0 146H168M0 154H168M42 124H126M42 114H126M45 236V194Q45 174 84 156Q123 174 123 194V236"
                fill="none"
              />
              {[0, 40, 108, 148].map((x) => (
                <g key={x} transform={`translate(${x} ${x === 40 || x === 108 ? -17 : 0})`}>
                  <path d="M0 248V123H20V248M-3 126H23L20 121V109Q20 101 10 94Q0 101 0 109V121ZM10 95V87M0 109H20M0 121H20M6 121V108M14 121V108M5 140V230M15 140V230" />
                </g>
              ))}
            </g>
          ) : (
            <>
              <path d="M20 242Q24 152 89 113L81 242Z" />
              <path d="M81 129V98M75 130L34 232M42 205H84M49 184H84M60 164H84M66 146H84" />
              <path d="M119 242V190L127 182V153L133 147V121L138 115V93L144 89V69H149L152 33L155 89H160V113L166 118V151L173 158V191L182 200V242Z" />
              <path
                d="M152 48V15M149 73V240M144 94V242M155 103V242M160 133V242M138 125V242M133 161V242M166 164V242M173 204V242M127 192V242"
                strokeWidth="1.5"
              />
              <path d="M199 241V144L213 125L227 144V241M213 125V107M206 149V235M219 149V235" />
            </>
          )}
        </g>
        <path d="M0 234L350 243H0Z" fill="#65b5ed" />
        {Array.from({ length: 46 }, (_, i) => (
          <path
            key={i}
            strokeWidth="2"
            stroke="#7cc4ed"
            d={`M${(i * 71) % 335} ${247 + ((i * 7) % 31)}h${(i % 31) + 12}`}
          />
        ))}
        <path
          d="M18 89q7 -5 14 1q4 -9 12 -9M246 94q7 -5 15 1q4 -9 12 -9M275 70q5 -3 10 1q3 -6 9 -6"
          fill="none"
          stroke="#67b1df"
          strokeWidth="2"
        />
      </g>
    </svg>
  )
}

function Coin({ x, y, r = 1 }: { x: number; y: number; r?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${r}) rotate(12)`}>
      <circle r="27" cy="3" fill="#e9870b" />
      <circle r="27" fill="url(#gold)" stroke="#ffe884" strokeWidth="2" />
      <circle r="21" fill="none" stroke="#e98c08" strokeWidth="2" />
      <path
        d="M-9 -11H9M-9 -5H9M-5 -11C6 -11 7 1 -7 1L4 13"
        stroke="#fff9d4"
        strokeWidth="3.6"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  )
}

export default function WelcomeArt({ index }: { index: number }) {
  return (
    <svg className="choiceArt" viewBox="0 0 240 160" aria-hidden="true">
      {index !== 2 && <ellipse cx="120" cy="143" rx="91" ry="10" fill="url(#shadow)" />}
      {index === 0 ? (
        <>
          <path
            d="M17 119C100 159 83 78 55 108C31 135 108 144 141 90"
            fill="none"
            stroke="#4dbbf1"
            strokeWidth="2"
            strokeDasharray="5 5"
          />
          <g transform="rotate(-6 123 76)" strokeLinejoin="round">
            <path d="M49 55L193 21L97 83Z" fill="url(#ice)" stroke="#66dafe" strokeWidth="2" />
            <path d="M97 83L193 21L106 119Z" fill="url(#fold)" />
            <path d="M106 119L116 87L146 94Z" fill="#039def" />
            <path d="M114 85L193 21L163 119Z" fill="url(#blue)" stroke="#009dec" strokeWidth="2" />
            <path d="M52 55L193 21L115 85" fill="none" stroke="#8aeaff" strokeWidth="2" />
          </g>
          <Coin x={175} y={107} r={0.97} />
        </>
      ) : index === 1 ? (
        <>
          <g transform="rotate(-10 115 75)">
            <path
              d="M72 129V28Q72 17 83 17H135L159 41V129Q159 139 149 139H82Q72 139 72 129Z"
              fill="url(#fold)"
            />
            <path
              d="M80 119V22Q80 12 90 12H139L164 37V119Q164 129 154 129H90Q80 129 80 119Z"
              fill="url(#sheet)"
              stroke="#8ad2fb"
              strokeWidth="2"
            />
            <path d="M139 12V30Q139 37 146 37H164" fill="url(#blue)" />
            <path
              d="M96 33H115M96 39H115M100 33C113 33 114 46 98 46L110 59"
              stroke="#058cdd"
              strokeWidth="4"
              fill="none"
              strokeLinecap="round"
            />
            <path
              d="M97 75H145M97 88H145M97 101H124"
              stroke="#6ebaff"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </g>
          <Coin x={71} y={115} r={0.82} />
          <circle cx="161" cy="108" r="28" fill="#009e90" />
          <circle cx="161" cy="105" r="27" fill="#00d8b6" stroke="#73f4d3" strokeWidth="2" />
          <path
            d="M149 105l8 8 16 -17"
            fill="none"
            stroke="white"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <ellipse cx="120" cy="80" rx="115" ry="79" fill="url(#aura)" />
          {[1, -1].map((sign) => (
            <g key={sign} transform={`rotate(${sign * 21} 120 80)`}>
              <ellipse
                cx="120"
                cy="80"
                rx="109"
                ry="36"
                fill="none"
                stroke="#14bcfb"
                strokeWidth="1.5"
              />
              <circle
                cx={sign === 1 ? 33 : 207}
                cy="58"
                r="5"
                fill="#77faff"
                stroke="#00aaff"
                strokeWidth="3"
              />
            </g>
          ))}
          <circle
            cx="120"
            cy="80"
            r="60"
            fill="#0074d3"
            fillOpacity=".28"
            stroke="#00baf2"
            strokeDasharray="3 5"
          />
          <circle cx="120" cy="83" r="48" fill="#0359c3" />
          <circle cx="120" cy="79" r="48" fill="url(#blue)" stroke="#78ecff" strokeWidth="2" />
          <circle cx="120" cy="79" r="40" stroke="#affbff" strokeOpacity=".55" fill="none" />
          <path
            d="M109 60L139 79L109 98Z"
            stroke="white"
            strokeWidth="7"
            strokeLinejoin="round"
            fill="white"
          />
        </>
      )}
      {[
        [38, 53, 1],
        [201, 71, 0.7],
        [59, 24, 0.5],
        [198, 135, 0.6],
      ].map(([x, y, s]) => (
        <path
          key={x}
          transform={`translate(${x} ${y}) scale(${s})`}
          d="M0 -9Q1 0 9 0Q0 1 0 9Q-1 0 -9 0Q0 -1 0 -9"
          fill={index === 2 ? '#70f3ff' : '#2cbbff'}
        />
      ))}
    </svg>
  )
}

export function ArtPalette() {
  return (
    <svg width="0" height="0" aria-hidden="true" className="absolute">
      <defs>
        {[
          ['gold', '#fff4a6', '#ffb016'],
          ['ice', '#e4fdff', '#4cd7ff'],
          ['blue', '#35dcff', '#0070e9'],
          ['fold', '#117bea', '#00368f'],
          ['sheet', '#fff', '#cbeaff'],
        ].map(([id, a, b]) => (
          <linearGradient key={id} id={id} x2=".45" y2="1">
            <stop stopColor={a} />
            <stop offset="1" stopColor={b} />
          </linearGradient>
        ))}
        <radialGradient id="shadow">
          <stop stopColor="#0765b7" stopOpacity=".24" />
          <stop offset="1" stopColor="#238bda" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="aura">
          <stop stopColor="#00caff" stopOpacity=".55" />
          <stop offset="1" stopColor="#00caff" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  )
}
