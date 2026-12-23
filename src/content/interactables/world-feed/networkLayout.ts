import type { FactoryNetwork } from "@sdk";

type Node = FactoryNetwork["nodes"][number];
type Human = FactoryNetwork["humans"][number];
type Point = { x: number; y: number };
const turn = Math.PI * 2;

function polar(angle: number, radius: number): Point {
  return { x: 320 + radius * Math.cos(angle), y: 286 + radius * Math.sin(angle) };
}

function bars(humans: Human[]) {
  const guests = humans.find(person => person.id === "visitor:guest");
  const named = humans.filter(person => person !== guests);
  const limit = guests ? 3 : 4;
  const groups = named.slice(0, limit).map(person => ({ ...person, members: [person.id] }));
  if (named.length > limit) {
    const rest = named.slice(limit);
    groups.push({
      id: "others", name: "Others", members: rest.map(person => person.id),
      count: rest.reduce((sum, person) => sum + person.count, 0),
    });
  }
  if (guests) groups.push({ ...guests, members: [guests.id] });
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const gutter = groups.length <= 4 ? 114 : 94;
  const unit = (636 - groups.length * (gutter + 8)) / Math.max(1, total);
  const scale = unit + gutter / Math.max(...groups.map(group => group.count), 1);
  let left = 6;
  return groups.map(group => {
    // Reserve a label gutter for even a single submission.
    const width = gutter + unit * group.count;
    const x = left + width / 2;
    left += width + 8;
    return { ...group, x, width, barWidth: Math.max(12, scale * group.count) };
  });
}

export function networkLayout(network: FactoryNetwork) {
  const anchors = bars(network.humans);
  const byHuman = new Map(anchors.flatMap(bar => bar.members.map(id => [id, bar] as const)));
  const clusters = new Map<Node["area"], Node[]>();
  for (const node of network.nodes) {
    const members = clusters.get(node.area) ?? [];
    members.push(node);
    clusters.set(node.area, members);
  }
  const points = new Map<number, Point & { radius: number; node: Node; hub: Point }>();
  const areas = [...clusters].sort(([a], [b]) => a.localeCompare(b));
  let start = -Math.PI / 2;
  const hubs = areas.map(([area, members], i) => {
    // Give dense workstreams more of the outer annulus. Keep the interior
    // labels on a separate, evenly spaced ring regardless of the distribution.
    const span = turn * (0.3 / areas.length + 0.7 * members.length / network.nodes.length);
    const hub = polar(turn * (i + 0.5) / areas.length - Math.PI / 2, areas.length === 1 ? 0 : 94);
    members.sort((a, b) => b.weight - a.weight || a.number - b.number);
    const rings = Math.min(4, Math.ceil(members.length / 3));
    members.forEach((node, index) => {
      const ring = index % rings;
      const count = Math.ceil((members.length - ring) / rings);
      const step = span / count;
      const angle = start + (Math.floor(index / rings) + 0.36 + (ring % 2) * 0.28) * step;
      const distance = 177 + (ring - (rings - 1) / 2) * 24 + Math.sin(node.number * 7) * 4;
      const radius = Math.min(9, 3 + Math.sqrt(node.weight) * 1.45, distance * step * 0.42);
      points.set(node.number, { ...polar(angle, distance), radius, node, hub });
    });
    start += span;
    return { ...hub, area, count: members.length };
  });

  const paths = network.edges.map(edge => {
    if (edge.kind === "human") {
      const bar = byHuman.get(edge.from)!;
      const p = points.get(edge.to)!;
      const x = bar.x + (p.x - 320) * bar.barWidth / 550;
      return { edge, d: `M${x} 43 C${bar.x} 103 ${p.hub.x} 96 ${p.x} ${p.y}` };
    }
    const p = points.get(edge.from)!;
    const { x, y } = p.hub;
    if (edge.kind === "infra") {
      return { edge, d: `M144 471 C202 420 ${x} ${y + 45} ${p.x} ${p.y}` };
    }
    const end = edge.relation === "area" ? p.hub : points.get(edge.to)!;
    const bend = edge.relation === "area" ? { x: x + (p.y - y) * 0.22, y: y - (p.x - x) * 0.22 } : points.get(edge.to)!.hub;
    return { edge, d: `M${p.x} ${p.y} C${x} ${y} ${bend.x} ${bend.y} ${end.x} ${end.y}` };
  });
  return { anchors, byHuman, hubs, points: [...points.values()], paths };
}
