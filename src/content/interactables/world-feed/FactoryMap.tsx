const stations = [
  {
    name: "Intake",
    detail: "Guests use Idea Drop or /change.",
    icon: "M3 6h18v13H3z M3 6l9 7 9-7 M3 19l6-6 M21 19l-6-6",
  },
  {
    name: "Triage",
    detail: "The factory screens each new idea.",
    icon: "M3 4h18l-7 9v6l-4 2v-8z",
    fork: true,
  },
  {
    name: "Builders",
    detail: "Devin agents build and test approved ideas, then open a pull request.",
    icon: "M7 7l-5 5 5 5 M17 7l5 5-5 5 M14 4l-4 16",
  },
  {
    name: "CI + Devin Review",
    detail: "CI tests the build. Devin Review checks for bugs and safety issues.",
    icon: "M12 2l8 3v6q0 7-8 11-8-4-8-11V5z M8 12l3 3 5-6",
    gate: true,
  },
  {
    name: "Merge train",
    detail: "The change joins the main branch. It isn’t live yet.",
    icon: "M6 8v8 M3 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0 M3 19a3 3 0 1 0 6 0 3 3 0 1 0-6 0 M18 8q0 4-6 4t-6 4 M15 5a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  },
  {
    name: "Release train",
    detail: "The batch waits until the build and full test suite pass.",
    icon: "M5 17V6q0-3 3-3h8q3 0 3 3v11z M5 7h14 M5 12h14 M12 7v5 M8 14.5h1 M15 14.5h1 M8 17l-4 4 M16 17l4 4 M6 20h12",
  },
  {
    name: "Production",
    detail: "Guests see the update in the tavern.",
    icon: "M3 10h14v4q0 6-7 6t-7-6z M17 11h2a3 3 0 0 1 0 6h-2 M2 22h18 M7 7c-3-2 2-3 0-5 M13 7c-3-2 2-3 0-5",
  },
];

export function FactoryMap() {
  return (
    <figure className="factory-map" aria-labelledby="factory-map-title">
      <figcaption id="factory-map-title">From idea to tavern</figcaption>
      <ol role="list">
        {stations.map(({ name, detail, icon, gate, fork }) => (
          <li key={name} className={gate ? "factory-gate" : fork ? "factory-fork" : undefined}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d={icon} />
            </svg>
            <div>
              <h3>{name}</h3>
              <p>{detail}</p>
              {gate && <p><strong>Both must pass.</strong> Builders fix failures.</p>}
            </div>
            {fork && (
              <div className="factory-return" data-stage="Declined">
                <h3>Declined</h3>
                <p>Duplicates and ideas we won’t build stop here.</p>
              </div>
            )}
          </li>
        ))}
      </ol>
    </figure>
  );
}
