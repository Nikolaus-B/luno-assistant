// Crisp background network behind Luno: mint dots joined by hairlines (SVG, so it stays sharp at any
// size). Lines draw in outward from Luno when the 3D appears; a few mint "signals" travel along them.
// Layout is generated once from a fixed seed, so server and client render the same markup.

type Node = { x: number; y: number; r: number };

function build() {
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const nodes: Node[] = [];
  [40, 62, 84].forEach((ring, b) => {
    const n = 9 + b * 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand() * 0.5;
      const r = ring * (0.88 + rand() * 0.24);
      nodes.push({ x: Math.cos(a) * r * 1.08, y: Math.sin(a) * r * 0.82, r });
    }
  });
  const seen = new Set<string>();
  const lines: { a: Node; b: Node; d: number }[] = [];
  nodes.forEach((n, i) => {
    nodes
      .map((m, j) => ({ j, d: Math.hypot(m.x - n.x, m.y - n.y) }))
      .filter((x) => x.j !== i)
      .sort((p, q) => p.d - q.d)
      .slice(0, 2 + (rand() < 0.35 ? 1 : 0))
      .forEach(({ j }) => {
        const k = i < j ? `${i}-${j}` : `${j}-${i}`;
        if (seen.has(k)) return;
        seen.add(k);
        const [a, b] = n.r < nodes[j].r ? [n, nodes[j]] : [nodes[j], n]; // grow outward
        lines.push({ a, b, d: a.r / 90 });
      });
  });
  return { nodes, lines };
}

const NET = build();
const f = (v: number) => v.toFixed(1);

export default function Network() {
  return (
    <svg className="luno-net" viewBox="-100 -100 200 200" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      <g className="net-lines">
        {NET.lines.map((l, i) => (
          <line
            key={i}
            x1={f(l.a.x)} y1={f(l.a.y)} x2={f(l.b.x)} y2={f(l.b.y)}
            pathLength={1}
            style={{ transitionDelay: `${(0.15 + l.d * 0.9).toFixed(2)}s` }}
          />
        ))}
      </g>
      <g className="net-signals">
        {NET.lines.filter((_, i) => i % 6 === 2).map((l, i) => (
          <line
            key={i}
            x1={f(l.a.x)} y1={f(l.a.y)} x2={f(l.b.x)} y2={f(l.b.y)}
            pathLength={1}
            style={{ animationDelay: `${(1.6 + i * 1.3).toFixed(1)}s` }}
          />
        ))}
      </g>
      <g className="net-dots">
        {NET.nodes.map((n, i) => (
          <circle key={i} cx={f(n.x)} cy={f(n.y)} r={0.9} style={{ transitionDelay: `${(0.1 + (n.r / 90) * 0.9).toFixed(2)}s` }} />
        ))}
      </g>
    </svg>
  );
}
