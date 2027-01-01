import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import { readFeedComments, type FeedComment } from "@sdk";

export const PostedComments = createContext<{
  posted: Record<number, FeedComment[]>;
  acknowledge: (number: number, comments: FeedComment[]) => void;
}>({ posted: {}, acknowledge: () => {} });

function Thread({ number }: { number: number }) {
  const { posted, acknowledge } = useContext(PostedComments);
  const previews = posted[number];
  const [comments, setComments] = useState<FeedComment[]>([]);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [hidden, setHidden] = useState(false);
  const [state, setState] = useState<"loading" | "more" | "done" | "error">("loading");

  useEffect(() => {
    const controller = new AbortController();
    readFeedComments(number, page, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setComments(current => [...current, ...result.comments]);
      if (result.hidden) setHidden(true);
      setState(result.more ? "more" : "done");
    }).catch(() => {
      if (!controller.signal.aborted) setState("error");
    });
    return () => controller.abort();
  }, [number, page, attempt]);

  // Once GitHub has served a reply, don't resurrect its preview after edits or deletion.
  useEffect(() => {
    if (previews?.length && comments.length) acknowledge(number, comments);
  }, [acknowledge, comments, number, previews]);

  const synced = new Map(comments.map(comment => [comment.id, comment]));
  const visible = [...(previews ?? []).filter(comment => !synced.has(comment.id)), ...synced.values()];
  return (
    <div aria-live="polite">
      {visible.length > 0 && (
        <ol>
          {visible.map(comment => (
            <li key={comment.id}>
              <b>@{comment.author}</b>
              <p>{comment.body}</p>
            </li>
          ))}
        </ol>
      )}
      {hidden && <p className="menu-note">Some comments are only visible on GitHub.</p>}
      {state === "done" && !hidden && !visible.length && <p className="menu-note">No comments yet.</p>}
      {state === "loading" && <p className="menu-note">Loading comments…</p>}
      {state === "error" && (
        <>
          <p className="menu-note">Couldn’t load comments. Open #{number} on GitHub to read them.</p>
          <button type="button" className="menu-key" onClick={() => {
            setState("loading");
            setAttempt(current => current + 1);
          }}>Retry</button>
        </>
      )}
      {state === "more" && (
        <button type="button" className="menu-key" onClick={() => {
          setState("loading");
          setPage(page + 1);
        }}>Load more comments</button>
      )}
    </div>
  );
}

export function Discussion({ issues, pulls, selected, onSelect, renderComposer }: {
  issues: number[];
  pulls: number[];
  selected: number;
  onSelect: (number: number) => void;
  renderComposer?: (number: number) => ReactNode;
}) {
  const targets = [...issues, ...pulls];
  const current = targets.includes(selected) ? selected : targets[0];
  return (
    <section className="factory-discussion" aria-label={"Comments on #" + current}>
      <header>
        <h4>Comments</h4>
        {targets.length > 1 && targets.map(number => (
          <button type="button" key={number} aria-pressed={current === number} onClick={() => onSelect(number)}>
            {issues.includes(number) ? "Issue" : "PR"} #{number}
          </button>
        ))}
      </header>
      <Fragment key={current}>
        <Thread number={current} />
        {renderComposer?.(current)}
      </Fragment>
    </section>
  );
}
