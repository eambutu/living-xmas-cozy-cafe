"use client";

import { useCallback, useState } from "react";
import { defineInteractable, MenuSheet, repoUrl, usePrompters, type InteractableOverlayProps, type Prompter } from "@sdk";
import { FeedRefreshControl } from "../world-feed/FeedControls";
import { clipTitle, monitorPlacement, SideMonitor } from "../world-feed/SideMonitor";
import "../world-feed/board.css";

const metrics = ["Ideas", "Shipped", "Declined"] as const;
type Metric = typeof metrics[number];

function count(person: Prompter, metric: Metric) {
  if (metric === "Shipped") return person.shipped.length;
  return metric === "Ideas" ? person.ideas : person.declined;
}

function rank(people: Prompter[], sort: Metric) {
  return people.slice().sort((a, b) =>
    count(b, sort) - count(a, sort) || b.ideas - a.ideas || a.name.localeCompare(b.name, "en"),
  );
}

function PrompterMonitor() {
  const people = usePrompters();
  const draw = useCallback((c: CanvasRenderingContext2D) => {
    c.fillStyle = "#e2d8ff";
    c.font = "bold 36px sans-serif";
    if (!people?.length) {
      c.fillText(people === undefined ? "Counting ideas…" : people === null ? "Rankings unavailable" : "No named submissions yet", 32, 230, 536);
      return;
    }
    c.fillText("RANK", 32, 190);
    c.textAlign = "right";
    c.fillText("IDEAS", 568, 190);
    rank(people, "Ideas").slice(0, 5).forEach((person, i) => {
      const y = 263 + i * 102;
      c.fillStyle = "#948de535";
      c.fillRect(32, y - 52, 536, 88);
      c.fillStyle = ["#ffda83", "#e0edff", "#ffb590"][i] ?? "#c9b4ff";
      c.beginPath();
      c.arc(76, y - 8, 30, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#07192d";
      c.textAlign = "center";
      c.font = "bold 42px monospace";
      c.fillText(String(i + 1), 76, y + 7);
      c.textAlign = "left";
      c.font = "bold 51px sans-serif";
      c.fillStyle = "#ecfaff";
      c.fillText(clipTitle(c, person.name, 305), 124, y + 8);
      c.textAlign = "right";
      c.fillStyle = "#ffda83";
      c.font = "bold 54px monospace";
      c.fillText(String(person.ideas), 550, y + 8);
    });
  }, [people]);
  return <SideMonitor side={1} title="Top Prompters" draw={draw} />;
}

function Prompters() {
  const people = usePrompters();
  const [sort, setSort] = useState<Metric>("Ideas");
  const [expanded, setExpanded] = useState<string>();
  const ranked = rank(people ?? [], sort);
  return (
    <section className="factory-prompters" aria-label="Top prompters">
      <div className="factory-panel-refresh"><FeedRefreshControl scope="prompters" /></div>
      <p className="menu-note">Recent submissions (up to 1,000) by public display name or GitHub author. Select a name to see shipped ideas.</p>
      {!ranked.length ? (
        <p className="menu-aside mt-5" role="status">
          {people === undefined ? "Counting ideas…" : people === null ? "Rankings are unavailable right now. Try again later." : "No named submissions yet."}
        </p>
      ) : (
        <>
          <div className="prompter-grid" role="group" aria-label="Rank by">
            <span>Prompter</span>
            {metrics.map(metric => (
              <button key={metric} type="button" aria-pressed={sort === metric} onClick={() => setSort(metric)}>
                {metric}{sort === metric && <span aria-hidden="true">↓</span>}
              </button>
            ))}
          </div>
          <ol>
            {ranked.map((person, index) => {
              const open = expanded === person.name;
              return (
                <li key={person.name}>
                  <button type="button" className="prompter-grid" aria-expanded={open}
                    onClick={() => setExpanded(open ? undefined : person.name)}>
                    <strong><b>{index + 1}</b><bdi>{person.name}</bdi></strong>
                    {metrics.map(metric => (
                      <span key={metric} data-ranked={metric === sort}>
                        {count(person, metric)}<span className="sr-only"> {metric}</span>
                      </span>
                    ))}
                  </button>
                  {open && (
                    <div className="prompter-shipped">
                      {person.shipped.length ? person.shipped.map(issue => (
                        <a key={issue.number} href={repoUrl + "/issues/" + issue.number} target="_blank" rel="noopener noreferrer">
                          <b>#{issue.number}</b> <bdi>{issue.title}</bdi> ↗
                        </a>
                      )) : <p className="menu-aside">No shipped ideas yet.</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="menu-note mt-3">Anonymous guests aren’t ranked. Declined includes ideas closed as “not planned” or “won’t fix,” not duplicates.</p>
        </>
      )}
    </section>
  );
}

function Leaderboard({ onClose }: InteractableOverlayProps) {
  return (
    <MenuSheet title="Top Prompters" eyebrow="Idea Drop · Leaderboard" onClose={onClose}>
      <Prompters />
    </MenuSheet>
  );
}

export default defineInteractable({
  slug: "prompters",
  roomSlug: "basement",
  title: "Top Prompters",
  promptLabel: "View top prompters",
  ...monitorPlacement(1),
  Component: PrompterMonitor,
  Overlay: Leaderboard,
});
