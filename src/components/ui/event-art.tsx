export type EventKind = 'festive' | 'party' | 'film' | 'food' | 'plan';

const kinds: [EventKind, RegExp][] = [
  [
    'festive',
    /navidad|nochebuena|nochevieja|reyes magos|amigo invisible|christmas|xmas|new year|🎄|🎅/iu,
  ],
  ['party', /fiesta|cumplea|cumple\b|party|birthday|🎉|🎂/iu],
  ['film', /\bpelis?\b|pel[ií]cula|\bcine\b|movie|film|🎬|🍿/iu],
  ['food', /\bcenas?\b|comida|almuerzo|barbacoa|paella|dinner|lunch|brunch|barbecue|🍕|🥘/iu],
];

/** Look of the next plan, taken from its own title. */
export function eventKind(title: string): EventKind {
  return kinds.find(([, words]) => words.test(title))?.[0] ?? 'plan';
}

const lights = ['#f7c062', '#fb7185', '#57e8b2', '#7cd4fd', '#c7a8ff'];

const swag = 104;
const swags = Array.from({ length: 12 }, (_, i) => i * swag);

/** String of lights along the whole top edge, whatever the card width. */
export function FestiveLights() {
  return (
    <svg
      className="event-lights"
      width={swag * swags.length}
      height={34}
      aria-hidden="true"
      focusable="false"
    >
      {swags.map((x, n) => (
        <g key={x} transform={`translate(${x} 0)`}>
          <path d="M0 2Q52 36 104 2" fill="none" stroke="#071c17" strokeWidth={2} />
          {[
            [14, 13],
            [39, 21],
            [65, 21],
            [90, 13],
          ].map(([cx, cy], i) => (
            <circle
              className="event-light"
              key={cx}
              cx={cx}
              cy={cy}
              r={4}
              fill={lights[(n * 4 + i) % lights.length]}
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

/** Snowy night with the flat lit up. Decorative: the card text says everything. */
export function FestiveArt() {
  const windows = [
    [232, 92, 1],
    [254, 92, 0],
    [276, 92, 1],
    [232, 118, 0],
    [254, 118, 1],
    [276, 118, 1],
    [232, 144, 1],
    [276, 144, 0],
  ];
  const snow = [
    [24, 62, 1.6],
    [58, 96, 2.2],
    [92, 54, 1.4],
    [126, 82, 2],
    [158, 48, 1.5],
    [186, 104, 1.8],
    [206, 60, 1.3],
    [318, 58, 2],
    [342, 100, 1.5],
    [382, 70, 2.2],
    [300, 42, 1.3],
    [72, 130, 1.4],
  ];
  const tree = (x: number, y: number, size: number, color: string) => (
    <g transform={`translate(${x} ${y}) scale(${size})`} key={`${x}-${y}`}>
      <rect x={-3} y={-6} width={6} height={12} fill="#5b3a21" />
      <path d="M0-62 20-34H11L26-16H15L32 0H-32L-15-16H-26L-11-34H-20Z" fill={color} />
      <path d="M0-62 9-49Q0-43-9-49Z" fill="#f4fbf8" />
    </g>
  );
  return (
    <svg
      className="event-art"
      viewBox="0 26 400 174"
      preserveAspectRatio="xMaxYMax meet"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M352 36a18 18 0 1 0 14 28 15 15 0 0 1-14-28Z" fill="#fdf1cf" />
      {snow.map(([cx, cy, r]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill="#fff" opacity={0.75} />
      ))}
      <path d="M0 200Q90 138 190 158T400 146V200Z" fill="#2c6f5f" />
      {tree(150, 168, 0.62, '#1f7a5c')}
      {tree(360, 168, 0.75, '#1f7a5c')}
      <rect x={220} y={78} width={82} height={100} rx={3} fill="#b4533f" />
      <path d="M212 80 261 52 310 80Z" fill="#f4fbf8" />
      <rect x={286} y={50} width={9} height={20} fill="#8f3f30" />
      {windows.map(([x, y, on]) => (
        <rect
          key={`${x}-${y}`}
          x={x}
          y={y}
          width={14}
          height={16}
          rx={2}
          fill={on ? '#ffd97a' : '#6f3024'}
        />
      ))}
      <path d="M253 178V152a8 8 0 0 1 16 0V178Z" fill="#0d6847" />
      <circle cx={261} cy={155} r={4.5} fill="none" stroke="#57e8b2" strokeWidth={2.5} />
      {tree(192, 182, 1, '#2f9e78')}
      {[
        [182, 160, 0],
        [196, 150, 1],
        [203, 172, 3],
        [186, 176, 4],
        [192, 138, 1],
      ].map(([cx, cy, i]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={2.6} fill={lights[i]} />
      ))}
      <path
        d="m192 111 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8Z"
        fill="#f7c062"
      />
      <path d="M0 200Q110 168 210 178T400 170V200Z" fill="#f4fbf8" />
    </svg>
  );
}
