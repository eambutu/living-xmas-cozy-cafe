import { useState } from "react";
import { repoUrl, usePrompters, type Prompter } from "@sdk";

const metrics = ["Ideas", "Shipped", "Declined"] as const;
type Metric = typeof metrics[number];

function count(person: Prompter, metric: Metric) {
  if (metric === "Shipped") return person.shipped.length;
  return metric === "Ideas" ? person.ideas : person.declined;
}

export function Prompters() {
  const people = usePrompters();
  const [sort, setSort] = useState<Metric>("Ideas");
  const [expanded, setExpanded] = useState<string>();
  const ranked = (people ?? []).slice().sort((a, b) =>
    count(b, sort) - count(a, sort) || b.ideas - a.ideas || a.name.localeCompare(b.name, "en"),
  );
  return (
    <section className="factory-prompters" aria-label="Top prompters">
      <h3>Top prompters</h3>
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
