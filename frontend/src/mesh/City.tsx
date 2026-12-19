const towers = [
  [0, 41, 17],
  [18, 65, 13],
  [34, 40, 10],
  [47, 81, 17],
  [66, 49, 21],
  [88, 64, 11],
  [106, 32, 18],
  [125, 51, 16],
  [143, 37, 9],
  [154, 73, 14],
  [169, 48, 11],
  [182, 32, 14],
  [197, 44, 11],
  [210, 25, 10],
  [222, 17, 13],
]

export default function City() {
  return (
    <svg className="city" viewBox="0 0 700 178" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="glass" x2="0" y2="1">
          <stop stopColor="#108fd0" stopOpacity=".5" />
          <stop offset="1" stopColor="#082452" />
        </linearGradient>
        <pattern id="windows" width="5" height="6" patternUnits="userSpaceOnUse">
          <path d="M1 1h2v2H1z" fill="#44c9ff" opacity=".54" />
        </pattern>
        <g id="skyline">
          {towers.map(([x, h, w]) => (
            <g key={x} transform={`translate(${x},${152 - h})`}>
              <path
                d={`M0 ${h}V4h${w / 3}V0h${(w * 2) / 3}v${h}`}
                fill="url(#glass)"
                stroke="#1484bf"
                strokeWidth=".7"
              />
              <rect y="6" width={w} height={h - 6} fill="url(#windows)" />
            </g>
          ))}
        </g>
      </defs>
      {[0, 1].map((i) => (
        <g key={i} transform={i ? 'translate(700 0) scale(-1 1)' : ''}>
          <use href="#skyline" transform="translate(56 47) scale(.94 .68)" opacity=".4" />
          <use href="#skyline" />
        </g>
      ))}
      <g stroke="#32c7fe" strokeWidth="1" fill="#07538b">
        <path d="M98 152V119L103 114V91L107 86V66L111 61V45H114L116 21L118 56H121V74L125 78V98L129 102V126L134 131V152Z" />
        <path d="M116 25V9M115 46V151M111 64V152M120 73V152M107 99V152M125 105V152M103 121V152" />
        <path d="M33 152Q40 108 71 86L66 152Z" />
        <path d="M66 92V79M65 96L43 144M49 131H67M55 117H67M61 104H67" />
        <g transform="translate(525 0)">
          <path
            d="M0 152V96H12V101H25V88H75V101H88V96H100V152H65V133Q64 120 50 114Q36 120 35 133V152Z"
            fill="#07457b"
          />
          {[0, 25, 64, 88].map((x) => (
            <g key={x} transform={`translate(${x} ${x === 25 || x === 64 ? -9 : 0})`}>
              <path d="M0 150V96H12V150M-2 96H14L12 93V87Q13 82 6 78Q-1 82 0 87V93ZM6 79V73M0 87H12M0 93H12M3 96V86M9 96V86M4 104V137M8 104V137" />
            </g>
          ))}
          <path d="M36 89H64M37 95H64M12 108H88M14 152V132Q18 119 23 132V152M78 152V132Q82 119 86 132V152M39 100H61" />
        </g>
      </g>
      <path d="M0 153H700" stroke="#168dd1" />
      {Array.from({ length: 100 }, (_, i) => (
        <path
          key={i}
          d={`M${(i * 97) % 700} ${156 + ((i * 7) % 21) + (i % 3)}h${4 + (i % 17)}`}
          stroke="#29afff"
          opacity={0.08 + (i % 5) / 16}
        />
      ))}
      <g fill="none" stroke="#36d9ff" strokeWidth="1.8" strokeDasharray="5 6" className="routes">
        <path d="M185 98Q342 -6 515 98" />
        <path d="M515 105Q342 190 185 105" />
      </g>
      <path
        d="M260 55l10 2-7 7M441 135l-11 -2 6-7"
        fill="none"
        stroke="#64eaff"
        strokeWidth="2.5"
      />
      {[185, 515].map((x) => (
        <g key={x}>
          <circle cx={x} cy="101" r="12" fill="#00bdff" opacity=".24" />
          <circle cx={x} cy="101" r="5" fill="#62ebff" stroke="white" />
        </g>
      ))}
    </svg>
  )
}
