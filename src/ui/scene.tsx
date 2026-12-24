import { Fragment, memo, type ReactNode } from 'react';
import type { Topic } from '../shared/topics.ts';

// The forest behind the lesson path. Each unit has its own time of year and a
// clearing with something from its topic. It is all drawn from a few numbers.

const [W, H] = [1072, 860];

const SEASONS = [
  { sky: ['#0d1f1c', '#17413a', '#3b7a5d'], hills: ['#2f6a55', '#225141', '#173b2f', '#0e271e'], moon: '#f7efc4', specks: '#ffe28a' }, // Summer night with fireflies
  { sky: ['#1a1614', '#4a2c26', '#a45a37'], hills: ['#78442a', '#553020', '#372017', '#21140f'], moon: '#ffe0b0', specks: '#ffa14f' }, // Autumn
  { sky: ['#131b1e', '#2c4346', '#6f9290'], hills: ['#4a6a69', '#344f4e', '#213837', '#132423'], moon: '#f4f6ee', specks: '#ffffff' }, // Snow
  { sky: ['#1b1a21', '#4c3a4c', '#b57d80'], hills: ['#5d6f57', '#3f5643', '#293f31', '#182a20'], moon: '#ffe9dc', specks: '#ffc4d0' }, // Blossom at dawn
];

/** Always the same numbers for the same seed, so the trees do not move between visits. */
function numbers(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const pine = (x: number, y: number, s: number) =>
  `M${x} ${y - s}l${s * 0.2} ${s * 0.34}h-${s * 0.08}l${s * 0.18} ${s * 0.3}h-${s * 0.09}l${s * 0.2} ${s * 0.36}h-${s * 0.82}l${s * 0.2}-${s * 0.36}h-${s * 0.09}l${s * 0.18}-${s * 0.3}h-${s * 0.08}z`;

// ---- What stands in the clearing -------------------------------------------
// Each drawing is 260 wide and stands on y = 0. Walls are dark and windows are lit.

const WALL = '#0a1712';
const WALL2 = '#12271f';
const LIT = '#ffd98a';
const GLOW = '#ffb35c';

const box = (x: number, y: number, w: number, h: number, fill = WALL, r = 0) => <rect x={x} y={y} width={w} height={h} rx={r} fill={fill} />;
const shape = (d: string, fill = WALL) => <path d={d} fill={fill} />;
const stroke = (d: string, color = WALL, width = 4) => <path d={d} fill="none" stroke={color} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />;
const dot = (x: number, y: number, r: number, fill = LIT) => <circle cx={x} cy={y} r={r} fill={fill} />;
/** A grid of windows, some of them dark. */
const windows = (x: number, y: number, columns: number, rows: number, gap = 16, size = 8) =>
  Array.from({ length: columns * rows }, (_, i) => (i * 7 + columns) % 5 === 0 ? null : <rect key={i} x={x + (i % columns) * gap} y={y + Math.floor(i / columns) * (gap + 2)} width={size} height={size + 2} fill={LIT} />);
const person = (x: number, h: number, fill = WALL) => <g fill={fill}><circle cx={x} cy={-h + 7} r="8" /><path d={`M${x - 11} 0L${x - 9} ${-h + 28}Q${x} ${-h + 10} ${x + 9} ${-h + 28}L${x + 11} 0Z`} /></g>;
const string = (x1: number, x2: number, y: number) => <>{stroke(`M${x1} ${y}Q${(x1 + x2) / 2} ${y + 36} ${x2} ${y}`, WALL, 2)}{[0.2, 0.4, 0.6, 0.8].map((t) => <g key={t}>{dot(x1 + (x2 - x1) * t, y + 72 * t * (1 - t) + 7, 7, GLOW)}</g>)}</>;

const PLACES: Record<Topic, ReactNode> = {
  // Friends around a fire, under lanterns
  people: <>{box(18, -150, 6, 150)}{box(236, -150, 6, 150)}{string(20, 240, -146)}{dot(130, -18, 46, '#ffb35c30')}{shape('M130 -62Q160 -26 146 -4H114Q100 -26 130 -62Z', '#ff8a3c')}{shape('M130 -40Q146 -18 139 -4H121Q114 -18 130 -40Z', '#ffe08a')}{stroke('M104 -2L156 -10M104 -10L156 -2', '#3a2116', 7)}{person(62, 66)}{person(88, 52)}{person(178, 70)}{person(206, 58)}</>,
  // A cottage with smoke from the chimney
  home: <>{stroke('M186 -150Q176 -172 190 -186T184 -218', '#ffffff30', 9)}{box(176, -150, 20, 50)}{box(50, -86, 160, 86, WALL2)}{shape('M32 -80L130 -154L228 -80Z')}{box(114, -56, 32, 56, '#5a3a1e', 3)}{dot(139, -28, 2.5)}{box(68, -64, 30, 30, LIT, 2)}{box(162, -64, 30, 30, LIT, 2)}{stroke('M83 -64V-34M68 -49H98M177 -64V-34M162 -49H192', WALL2, 3)}{dot(130, -108, 9)}{stroke('M4 -22H46M12 -32V0M28 -32V0M44 -32V0M214 -22H256M220 -32V0M236 -32V0M252 -32V0', WALL, 5)}</>,
  // A tea house with a striped awning
  food: <>{box(36, -126, 188, 126, WALL2)}{shape('M22 -126Q130 -150 238 -126L224 -150Q130 -178 36 -150Z')}{box(52, -78, 100, 46, LIT, 3)}{stroke('M85 -78V-32M118 -78V-32', WALL2, 3)}{box(168, -78, 38, 78, '#5a3a1e', 3)}{Array.from({ length: 9 }, (_, i) => <path key={i} d={`M${40 + i * 20} -106h20v16q-10 10 -20 0z`} fill={i % 2 ? '#f3e6c8' : '#c9503a'} />)}{dot(34, -92, 13, '#e8563c')}{dot(226, -92, 13, '#e8563c')}{shape('M112 -34h22v-8q0 -6 -6 -6h-10q-6 0 -6 6z', WALL)}{stroke('M116 -56q-4 -6 0 -12M126 -56q-4 -6 0 -12', '#ffffff80', 2.5)}{box(20, -30, 24, 30, '#3a2718', 3)}</>,
  // Tall houses and a street lamp
  city: <>{box(20, -140, 54, 140)}{box(78, -206, 58, 206, WALL2)}{box(140, -166, 48, 166)}{box(192, -110, 50, 110, WALL2)}{shape('M78 -206L107 -238L136 -206Z', WALL2)}{windows(30, -126, 2, 6, 20)}{windows(90, -192, 2, 9, 20)}{windows(150, -152, 2, 7, 18)}{windows(202, -96, 2, 4, 20)}{stroke('M254 0V-74Q254 -88 240 -88', '#050d0a', 5)}{dot(238, -84, 7)}{dot(238, -84, 20, '#ffd98a30')}</>,
  // A night train on a bridge
  travel: <>{box(-10, -66, 290, 9)}{[20, 90, 160, 230].map((x) => <path key={x} d={`M${x - 26} -57Q${x} -20 ${x} 0h12Q${x + 12} -20 ${x + 38} -57Z`} fill={WALL} />)}{shape('M12 -70V-112H196Q232 -112 246 -78V-70Z', '#7d2f2a')}{box(12, -84, 230, 5, '#e6c178')}{Array.from({ length: 7 }, (_, i) => <g key={i}>{box(22 + i * 24, -106, 16, 14, LIT, 2)}</g>)}{shape('M200 -106H206Q222 -104 230 -92H200Z', '#cfe9ef')}{shape('M244 -80L300 -104V-56Z', '#ffe9a828')}{dot(243, -78, 4)}{[30, 58, 100, 128, 170, 198].map((x) => <g key={x}>{dot(x, -68, 6, '#050d0a')}</g>)}</>,
  // A deer by a lake
  nature: <>{<ellipse cx="150" cy="4" rx="130" ry="16" fill="#8fd0c455" />}{stroke('M80 4h50M150 9h60', '#ffffff50', 2.5)}<g transform="translate(6 0)">{shape('M52 -62Q86 -74 112 -64Q124 -90 132 -98L150 -96Q156 -90 144 -86L138 -84Q134 -60 122 -46L120 0H113L110 -38H72L68 0H61L60 -40Q48 -46 52 -62Z', '#0a1712')}{stroke('M134 -98Q124 -116 130 -134M128 -118L116 -128M140 -97Q148 -112 160 -118M147 -110L150 -126', WALL, 4)}</g>{stroke('M206 0Q206 -30 198 -46M212 0Q214 -30 224 -50M218 0Q222 -20 236 -30', WALL, 3)}{dot(198, -48, 5, '#e9b9d0')}{dot(225, -53, 5, '#ffe08a')}</>,
  // A schoolhouse with a bell and a flag
  school: <>{box(24, -92, 212, 92, WALL2)}{shape('M12 -88L38 -124H222L248 -88Z')}{box(100, -150, 60, 150, WALL2)}{shape('M90 -146L130 -184L170 -146Z')}{shape('M120 -118Q120 -134 130 -134Q140 -134 140 -118L145 -112H115Z', '#e0a93e')}{box(116, -52, 28, 52, '#5a3a1e', 3)}{[38, 68, 172, 202].map((x) => <g key={x}>{box(x, -70, 20, 30, LIT, 2)}</g>)}{stroke('M130 -184V-226', WALL, 3)}{shape('M131 -226L162 -217L131 -206Z', '#c9503a')}{dot(130, -92, 10, '#f3e6c8')}{stroke('M130 -92V-98M130 -92H134', WALL, 2)}</>,
  // An office with the lights still on
  work: <>{box(40, -200, 96, 200, WALL2)}{windows(52, -186, 5, 9, 16)}{box(136, -128, 92, 128)}{windows(148, -114, 5, 5, 16)}{box(76, -30, 26, 30, LIT, 2)}{stroke('M89 -30V0', WALL2, 2.5)}{stroke('M66 -200V-228', WALL, 3)}{dot(66, -230, 4, '#ff6f5a')}{person(166, 52, '#050d0a')}{box(177, -20, 18, 13, '#6e4526', 2)}</>,
  // Market stalls
  shopping: <>{string(6, 254, -140)}{box(4, -142, 5, 142)}{box(251, -142, 5, 142)}{[[18, '#c9503a'], [140, '#2f8f74']].map(([x, c]) => <g key={x} transform={`translate(${x} 0)`}>{box(4, -84, 4, 84)}{box(94, -84, 4, 84)}{Array.from({ length: 5 }, (_, i) => <path key={i} d={`M${i * 20.4} -96h20.4v14q-10 10 -20.4 0z`} fill={i % 2 ? '#f3e6c8' : String(c)} />)}{box(0, -34, 102, 34, '#4a2f1c', 2)}</g>)}{[30, 44, 58, 72, 86].map((x, i) => <g key={x}>{dot(x + 4, -40, 7, ['#e8563c', '#ffb84d', '#8cc152'][i % 3])}</g>)}{shape('M158 -72l9 -6q7 6 14 0l9 6l-4 11l-5 -2v23h-14v-23l-5 2z', '#7cc7f2')}{shape('M200 -72l9 -6q7 6 14 0l9 6l-4 11l-5 -2v23h-14v-23l-5 2z', '#e9b9d0')}</>,
  // A small clinic
  health: <>{box(34, -118, 192, 118, '#dfe9df')}{box(26, -128, 208, 14, '#9db7a8')}{box(108, -56, 44, 56, '#35594b')}{stroke('M130 -56V0', '#dfe9df', 2.5)}{shape('M121 -104h18v-0h0v12h12v14h-12v12h-18v-12h-12v-14h12z', '#d64a3c')}{[50, 172].map((x) => <g key={x}>{box(x, -92, 36, 28, LIT, 2)}{box(x, -46, 36, 26, LIT, 2)}</g>)}{person(238, 58)}{person(14, 50)}</>,
  // A clock tower
  time: <>{box(92, -196, 76, 196, WALL2)}{shape('M80 -192L130 -250L180 -192Z')}{box(84, -130, 92, 7)}{dot(130, -160, 29, '#f7efc4')}{dot(130, -160, 25, '#fffbe6')}{stroke('M130 -160V-178M130 -160L143 -152', WALL, 4)}{[0, 90, 180, 270].map((a) => <path key={a} transform={`rotate(${a} 130 -160)`} d="M130 -183V-179" stroke={WALL} strokeWidth="3" />)}{box(122, -104, 16, 24, LIT, 8)}{box(122, -66, 16, 24, LIT, 8)}{box(38, -62, 54, 62)}{box(168, -62, 54, 62)}{windows(50, -48, 2, 2, 20)}{windows(180, -48, 2, 2, 20)}</>,
  // A fair with a big wheel
  fun: <>{stroke('M130 -128L88 0M130 -128L172 0', WALL, 7)}<circle cx="130" cy="-128" r="84" fill="none" stroke="#0a1712" strokeWidth="6" />{Array.from({ length: 6 }, (_, i) => <path key={i} transform={`rotate(${i * 30} 130 -128)`} d="M130 -212V-44" stroke={WALL} strokeWidth="2.5" />)}{Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6; return <circle key={i} cx={130 + 84 * Math.cos(a)} cy={-128 + 84 * Math.sin(a)} r="9" fill={['#e8563c', '#ffd166', '#7cc7f2', '#e9b9d0'][i % 4]} />; })}{dot(130, -128, 9, '#ffd166')}{shape('M196 -46L226 -78L256 -46Z', '#c9503a')}{box(202, -46, 48, 46, '#f3e6c8')}{box(218, -30, 16, 30, WALL2)}</>,
  // A hall with columns
  society: <>{box(20, -14, 220, 14, '#93a89a')}{box(32, -26, 196, 12, '#b5c6b8')}{[44, 80, 116, 152, 188].map((x) => <g key={x}>{box(x, -104, 18, 78, '#cfdccb')}</g>)}{box(32, -118, 196, 14, '#b5c6b8')}{shape('M24 -118L130 -166L236 -118Z', '#93a89a')}{dot(130, -136, 9, LIT)}{[63, 99, 135, 171].map((x) => <g key={x}>{box(x, -104, 16, 78, '#ffd98a66')}</g>)}{stroke('M130 -166V-214', WALL, 3)}{shape('M131 -214H168V-192H131Z', '#c9503a')}</>,
  // An observatory
  science: <>{shape('M150 -176L250 -262L300 -196Z', '#ffe9a81c')}{box(62, -90, 136, 90, WALL2)}{shape('M54 -88Q54 -170 130 -170Q206 -170 206 -88Z', '#35594b')}{shape('M136 -170L164 -164L150 -108L128 -110Z', LIT)}<g transform="rotate(-38 146 -146)">{box(136, -162, 88, 22, '#cfdccb', 4)}{box(220, -166, 12, 30, '#93a89a', 3)}</g>{box(54, -92, 152, 8)}{box(116, -46, 28, 46, '#5a3a1e', 3)}{[78, 162].map((x) => <g key={x}>{box(x, -66, 20, 26, LIT, 10)}</g>)}</>,
};

/** Left of the path, where nothing covers it. */
const PLACE = { x: 8, scale: 0.9 };

const HILLS = [
  { y: 470, wave: 34, step: 0.006, phase: 1, trees: 26, size: 40 },
  { y: 560, wave: 30, step: 0.007, phase: 3, trees: 26, size: 66 },
  { y: 660, wave: 28, step: 0.005, phase: 5, trees: 24, size: 96 },
  { y: 770, wave: 20, step: 0.006, phase: 2, trees: 18, size: 140 },
];

export const Scene = memo(function Scene({ unit, topic, quiet }: { unit: number; topic: Topic | null; quiet: boolean }) {
  const season = SEASONS[(unit - 1) % SEASONS.length];
  const next = numbers(77 + unit * 131);
  const stars = Array.from({ length: 46 }, () => ({ x: next() * W, y: next() * 300, r: 0.6 + next() * 1.3, o: 0.3 + next() * 0.6 }));
  const hills = HILLS.map((h, n) => {
    const land = (x: number) => h.y + Math.sin(x * h.step + h.phase + unit) * h.wave + Math.sin(x * h.step * 2.3 + h.phase * 2) * h.wave * 0.35;
    // The ground is level where something stands on it.
    const middle = PLACE.x + 130 * PLACE.scale;
    const top = (x: number) => {
      if (n !== 2 || !topic) return land(x);
      const far = Math.min(1, Math.max(0, (Math.abs(x - middle) - 125) / 90));
      return land(x) * far + land(middle) * (1 - far);
    };
    let d = `M0 ${H}`;
    for (let x = 0; x <= W; x += 16) d += `L${x} ${top(x)}`;
    d += `L${W} ${H}Z`;
    for (let i = 0; i < h.trees; i++) {
      const x = next() * W;
      if (topic && n === 2 && x > PLACE.x - 30 && x < PLACE.x + 260 * PLACE.scale + 30) continue; // The clearing
      // Small trees only in front of it.
      const small = n === 3 && topic && Math.abs(x - middle) < 150 ? 0.45 : 1;
      d += pine(x, top(x) + 8, h.size * small * (0.6 + next() * 0.7));
    }
    return (
      <Fragment key={n}>
        {n === 2 && topic && <g transform={`translate(${PLACE.x} ${top(middle) + 3}) scale(${PLACE.scale})`}><ellipse cx="130" cy="-70" rx="230" ry="170" fill="url(#scene-light)" />{PLACES[topic]}</g>}
        <path d={d} fill={season.hills[n]} />
      </Fragment>
    );
  });
  const specks = Array.from({ length: 16 }, () => ({ x: next() * W, y: 430 + next() * 400 }));
  return (
    <div className={`scene ${quiet ? 'quiet' : ''}`} aria-hidden="true" style={{ background: `linear-gradient(${season.sky[0]}, ${season.sky[1]} 46%, ${season.sky[2]} 80%)` }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMinYMax slice">
        <defs><radialGradient id="scene-light"><stop offset="0" stopColor={LIT} stopOpacity="0.26" /><stop offset="1" stopColor={LIT} stopOpacity="0" /></radialGradient></defs>
        {stars.map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r} opacity={s.o} fill="#f6f2d5" />)}
        <circle cx="612" cy="210" r="64" fill={season.moon} opacity="0.1" />
        <circle cx="612" cy="210" r="40" fill={season.moon} opacity="0.95" />
        <circle cx="598" cy="200" r="7" opacity="0.1" />
        <circle cx="624" cy="223" r="10" opacity="0.1" />
        {hills}
        {specks.map((s, i) => <circle key={i} className="speck" style={{ animationDelay: `${-i * 0.7}s` }} cx={s.x} cy={s.y} r="2.2" fill={season.specks} />)}
      </svg>
    </div>
  );
});

/** The road through a unit. `stops` are the middles of its rows, and it is lit as far as the learner has come. */
export function Road({ stops, reached }: { stops: { x: number; height: number }[]; reached: number }) {
  let y = 0;
  const at = stops.map((s) => {
    const p = [s.x, y + s.height / 2];
    y += s.height;
    return p;
  });
  const line = (points: number[][]) => points.map(([x, py], i) => {
    if (!i) return `M${x} ${py}`;
    const [fromX, fromY] = points[i - 1];
    const mid = (fromY + py) / 2;
    return `C${fromX} ${mid} ${x} ${mid} ${x} ${py}`;
  }).join('');
  return (
    <svg className="road" width="2" height={y} aria-hidden="true">
      <path className="ground" d={line(at)} />
      <path className="ahead" d={line(at)} />
      {reached > 0 && <path className="walked" d={line(at.slice(0, reached + 1))} />}
    </svg>
  );
}
