import { createContext, useCallback, useContext, useState, type FormEvent, type ReactNode } from "react";
import {
  isGitHubWriteCancelled, MAX_GITHUB_COMMENT_LENGTH, MenuAction, requestGitHubComment,
  type FeedComment, type InteractableOverlayProps, type useGitHubAuth,
} from "@sdk";
import { PostedComments } from "./Discussion";
import { TaskRowStates } from "./TaskList";

const emptyForm = { body: "", sending: false, error: "", postedUrl: "" };
type CommentForm = typeof emptyForm;

const Forms = createContext<{
  forms: Record<string, CommentForm>;
  update: (key: string, patch: Partial<CommentForm>) => void;
  addComment: (number: number, comment: FeedComment) => void;
} | null>(null);

// Rows remount when switching between stage sections and chronological order.
export function CommentForms({ children }: { children: ReactNode }) {
  const [forms, setForms] = useState<Record<string, CommentForm>>({});
  const [posted, setPosted] = useState<Record<number, FeedComment[]>>({});
  const acknowledge = useCallback((number: number, comments: FeedComment[]) => {
    const ids = new Set(comments.map(comment => comment.id));
    setPosted(current => {
      const previews = current[number] ?? [];
      const remaining = previews.filter(comment => !ids.has(comment.id));
      return remaining.length === previews.length ? current : { ...current, [number]: remaining };
    });
  }, []);
  function addComment(number: number, comment: FeedComment) {
    setPosted(current => ({ ...current, [number]: [comment, ...(current[number] ?? [])] }));
  }
  function update(key: string, patch: Partial<CommentForm>) {
    setForms(current => ({ ...current, [key]: { ...(current[key] ?? emptyForm), ...patch } }));
  }
  return (
    <Forms.Provider value={{ forms, update, addComment }}>
      <PostedComments.Provider value={{ posted, acknowledge }}>
        <TaskRowStates>{children}</TaskRowStates>
      </PostedComments.Provider>
    </Forms.Provider>
  );
}

export function ProposeIdea({ open }: { open: NonNullable<InteractableOverlayProps["openIdeaIntake"]> }) {
  const { forms } = useContext(Forms)!;
  const comments = Object.values(forms);
  return (
    <MenuAction disabled={comments.some(form => form.sending)} onClick={() => open(comments.some(form => !!form.body.trim()))}>
      Propose an Idea
    </MenuAction>
  );
}

export function CommentComposer({ row, number, auth, returnTo = "/?open=world-feed" }: {
  row: number;
  number: number;
  auth: ReturnType<typeof useGitHubAuth>;
  returnTo?: string;
}) {
  const { forms, update, addComment } = useContext(Forms)!;
  const key = row + ":" + number;
  const { body, sending, error, postedUrl } = forms[key] ?? emptyForm;
  const trimmed = body.trim();
  const valid = trimmed.length >= 2 && body.length <= MAX_GITHUB_COMMENT_LENGTH;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (sending || !valid || !auth.signedIn || auth.signingOut) return;
    update(key, { sending: true, error: "" });
    try {
      const result = await requestGitHubComment(number, trimmed);
      update(key, { ...emptyForm, postedUrl: result.url });
      if (result.preview) addComment(number, { id: result.id, author: result.author, body: result.preview });
    } catch (reason) {
      if (isGitHubWriteCancelled(reason)) return update(key, { sending: false });
      update(key, { sending: false, error: reason instanceof Error ? reason.message : "Unable to post comment right now." });
    }
  }

  return (
    <form className="factory-comment" onSubmit={onSubmit}>
      {(auth.signedIn || body) && (
        <textarea
          aria-label={"Comment on #" + number}
          rows={2}
          maxLength={MAX_GITHUB_COMMENT_LENGTH}
          disabled={sending}
          placeholder="Add a comment…"
          value={body}
          onChange={event => update(key, { body: event.target.value, error: "" })}
        />
      )}
      {error && <p role="alert" className="menu-note text-[#912f27]">{error}</p>}
      <div className="factory-comment-actions">
        {auth.signedIn ? (
          <MenuAction type="submit" disabled={sending || auth.signingOut || !valid}>
            {sending ? "Posting…" : "Post comment"}
          </MenuAction>
        ) : (
          <button type="button" className="menu-key" onClick={() => auth.signIn(returnTo)}>
            {body ? "Sign in with GitHub" : "Sign in with GitHub to comment"}
          </button>
        )}
        {postedUrl && (
          <a href={postedUrl} target="_blank" rel="noopener noreferrer" className="menu-note underline">
            Comment posted ↗
          </a>
        )}
      </div>
    </form>
  );
}
