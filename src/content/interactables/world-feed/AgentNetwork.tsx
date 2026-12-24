import { useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cleanIdeaTitle, MenuTabs, repoUrl, type FactoryNetwork } from "@sdk";
import { networkLayout } from "./networkLayout";

const colors = ["#b84938", "#20766f", "#ac6916", "#725793", "#306598", "#a54069", "#54723c"];
const shared = "Shared / Factory";
const neutral = "#746457";
type Node = FactoryNetwork["nodes"][number];
type Target = string | number;

function shortName(name: string, width: number) {
  const letters = Array.from(name);
  const limit = Math.floor(width / 11);
  return letters.length > limit ? letters.slice(0, limit - 1).join("") + "…" : name;
}

export function AgentNetwork({ network, matches }: {
  network: FactoryNetwork | null | undefined;
  matches?: Set<number>;
}) {
  const [byArea, setByArea] = useState(false);
  const [preview, setPreview] = useState<Target>();
  const [pinned, setPinned] = useState<Target>();
  const layout = useMemo(() => network && networkLayout(network), [network]);
  if (!network?.nodes.length || !layout) {
    return (
      <p role="status" className="menu-aside mt-6">
        {network === undefined ? "Drawing the network…" : network === null
          ? "Agent network offline. Switch views to browse the World Feed archive."
          : "No recent factory activity yet."}
      </p>
    );
  }
  const { anchors, byHuman, points, hubs, paths } = layout;
  const { nodes, totals } = network;
  const groups = [...anchors.map(bar => ({ id: bar.id, name: bar.name })), { id: shared, name: shared }];
  const legend = (byArea ? hubs.map(({ area }) => ({ id: area, name: area })) : groups)
    .map((group, i) => ({ ...group, color: group.id === shared ? neutral : colors[i] }));
  const owner = (node: Node) => node.human ? byHuman.get(node.human)!.id : shared;
  const group = (node: Node) => byArea ? node.area : owner(node);
  const active = preview ?? pinned;
  const selected = nodes.filter(node => active === undefined ? !matches || matches.has(node.number)
    : node.number === active || node.area === active || owner(node) === active);
  const highlight = active !== undefined || !!matches;
  const primary = new Set(selected.map(node => node.number));
  const connected = new Set(primary);
  const lit = new Set<string>(selected.map(node => node.area));
  const strokes = paths.map(({ edge, d }, index) => {
    const on = (typeof edge.from === "number" && primary.has(edge.from)) ||
      (typeof edge.to === "number" && primary.has(edge.to));
    if (on) {
      if (edge.kind === "human") lit.add(byHuman.get(edge.from)!.id);
      if (edge.kind === "agent" && edge.relation !== "area") {
        connected.add(edge.from);
        connected.add(edge.to);
      }
    }
    return <path key={index} d={d} data-kind={edge.kind}
      stroke={edge.kind === "human" ? "#188057" : "#65594f"}
      strokeWidth={highlight && on ? 2.2 : edge.kind === "human" ? 1.65 : 1.2}
      opacity={highlight ? on ? 0.85 : 0.055 : edge.kind === "human" ? 0.56 : 0.26} />;
  });
  const current = selected[0];
  const person = network.humans.find(human => human.id === current?.human);
  const links: number[] = [];
  const prerequisites: number[] = [];
  const dependents: number[] = [];
  for (const edge of network.edges) {
    if (edge.kind !== "agent" || edge.relation === "area") continue;
    if (edge.from === current?.number) (edge.relation === "links" ? links : prerequisites).push(edge.to);
    if (edge.to === current?.number) (edge.relation === "links" ? links : dependents).push(edge.from);
  }
  const label = typeof active === "string" ? groups.find(group => group.id === active)?.name ?? active : undefined;

  function inspect(id: Target) {
    return {
      onPointerEnter: (event: PointerEvent) => { if (event.pointerType === "mouse") setPreview(id); },
      onPointerLeave: () => setPreview(current => current === id ? undefined : current),
      onFocus: () => setPreview(id),
      onBlur: () => setPreview(current => current === id ? undefined : current),
      "aria-pressed": pinned === id,
    };
  }
  function pin(id: Target) {
    setPinned(pinned === id ? undefined : id);
    setPreview(undefined);
  }
  function activate(event: KeyboardEvent<SVGGElement>, id: Target) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      pin(id);
    }
  }

  return (
    <section className="agent-network" aria-label="Agent network">
      <header>
        <div>
          <h3>Agent network</h3>
          <p>{totals.nodes} issues &amp; PRs · {totals.human} human links · {totals.agent + totals.infra} factory links</p>
        </div>
        <MenuTabs label="Color nodes">
          {["By contributor", "By area"].map((mode, i) => (
            <button key={mode} type="button" aria-pressed={byArea === !!i} onClick={() => {
              setByArea(!!i);
              if (typeof pinned === "string") setPinned(undefined);
            }}>{mode}</button>
          ))}
        </MenuTabs>
      </header>
      <div className="network-figure">
        <svg viewBox="0 0 640 520" role="group" aria-label="Human prompts and factory relationships">
          <g fill="none" pointerEvents="none">{strokes}</g>
          {anchors.map((bar, i) => (
            <g key={bar.id} role="button" tabIndex={0} onKeyDown={event => activate(event, bar.id)} onClick={() => pin(bar.id)} {...inspect(bar.id)}
              aria-label={bar.name + " · " + bar.count + " human links"} data-human={bar.id}
              opacity={highlight && !lit.has(bar.id) ? 0.45 : 1}>
              <rect x={bar.x - bar.width / 2} y="4" width={bar.width} height="48" fill="transparent" />
              <text x={bar.x} y="27">{shortName(bar.name, bar.width)}</text>
              <rect x={bar.x - bar.barWidth / 2} y="34" width={bar.barWidth} height="10" rx="2" fill={colors[i]} />
            </g>
          ))}
          <g className="network-infra">
            <rect x="6" y="451" width="148" height="60" rx="4" fill="#fff3d7" stroke={neutral} strokeWidth="2" />
            <text x="80" y="476">CI Guardrails</text>
            <text x="80" y="499">&amp; Merge Train</text>
          </g>
          {points.map(({ node, x, y, radius }) => (
            <g key={node.number} role="button" tabIndex={0} onKeyDown={event => activate(event, node.number)} onClick={() => pin(node.number)} {...inspect(node.number)}
              aria-label={"#" + node.number + " " + node.title} data-node={node.number}
              opacity={highlight && !connected.has(node.number) ? 0.18 : 1}>
              <circle cx={x} cy={y} r={Math.max(radius, 9)} fill="transparent" />
              <circle cx={x} cy={y} r={radius} fill={legend.find(entry => entry.id === group(node))?.color}
                stroke={highlight && primary.has(node.number) ? "#332015" : "#fff9ed"} strokeWidth="1.6" />
            </g>
          ))}
          {hubs.map(({ x, y, area, count }) => (
            <g key={area} role="button" tabIndex={0} onKeyDown={event => activate(event, area)} onClick={() => pin(area)} {...inspect(area)}
              aria-label={area + " · " + count + " tasks"} data-area={area}
              opacity={highlight && !lit.has(area) ? 0.5 : 1}>
              <circle cx={x} cy={y} r={9 + Math.sqrt(count)} fill={legend.find(entry => entry.id === area)?.color ?? neutral}
                stroke="#fff9ed" strokeWidth="3" />
              <text x={x} y={y < 286 ? y + 31 : y - 21}>{area === "Infra & Security" ? "Infra" : area === "Cozy Gameplay" ? "Gameplay" : area}</text>
            </g>
          ))}
        </svg>
        <div className="network-notes">
          <div className="network-detail" aria-live="polite">
            <div className="menu-caption">{label ? label + " · " + selected.length : active ? "Selected task" : "Latest task"}</div>
            {current ? <>
              <a href={repoUrl + (current.kind === "issue" ? "/issues/" : "/pull/") + current.number}
                target="_blank" rel="noopener noreferrer">#{current.number} {cleanIdeaTitle(current.title)} ↗</a>
              <p>{current.stage} · {current.area} · {person?.name ?? shared}</p>
              {([
                [current.kind === "issue" ? "Linked PRs" : "Linked issues", links],
                ["Depends on", prerequisites], ["Required by", dependents],
              ] as const).map(([name, ids]) => !!ids.length && (
                <p key={name}>{name}: {ids.slice(0, 4).map(id => "#" + id).join(", ")}
                  {ids.length > 4 && " +" + (ids.length - 4)}
                </p>
              ))}
            </> : <p>No matching tasks in the recent network.</p>}
          </div>
          <select aria-label="Inspect network task" value={typeof pinned === "number" ? pinned : ""}
            onChange={event => setPinned(Number(event.target.value) || undefined)}>
            <option value="">Explore all tasks</option>
            {nodes.map(node => <option key={node.number} value={node.number}>#{node.number} {cleanIdeaTitle(node.title)}</option>)}
          </select>
          <div className="network-legend" role="group" aria-label="Network legend">
            {legend.map(entry => (
              <button type="button" key={entry.id} onClick={() => pin(entry.id)} {...inspect(entry.id)}>
                <i style={{ background: entry.color }} />
                {entry.name} <b>{nodes.filter(node => group(node) === entry.id).length}</b>
              </button>
            ))}
          </div>
          <div className="network-lines">
            <p>Human prompts &amp; authorship</p>
            <p>Agent &amp; Factory interactions</p>
          </div>
        </div>
      </div>
    </section>
  );
}
