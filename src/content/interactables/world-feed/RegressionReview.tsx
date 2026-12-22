import { useState } from "react";
import {
  consumeReviewDraftForSignIn, MAX_GITHUB_COMMENT_LENGTH, MenuAction, MenuRule, MenuTabs,
  normalizeCommentText, postGitHubComment, regressionObjection, regressionRevision, repoUrl, saveReviewDraftForSignIn,
  type Change, type GitHubCommentReceipt, type RegressionAlert, type useGitHubAuth,
} from "@sdk";

const replies = {
  approve: "Safe to merge. This change is intentional.",
  object: "Do not merge. I object to this change.",
};

export function RegressionReview({ pull, alert, auth }: {
  pull: Change;
  alert: RegressionAlert;
  auth: ReturnType<typeof useGitHubAuth>;
}) {
  const [draft] = useState(() => consumeReviewDraftForSignIn(pull.number, alert.headSha, alert.updatedAt));
  const [choice, setChoice] = useState<keyof typeof replies | undefined>(draft?.choice);
  const [note, setNote] = useState(draft?.note ?? "");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [receipt, setReceipt] = useState<GitHubCommentReceipt>();
  const url = repoUrl + "/pull/" + pull.number;
  const login = receipt?.author ?? auth.user?.login;
  const unlisted = login && !alert.affectedContributors.some(name => name.toLowerCase() === login.toLowerCase());
  const prefix = choice ? replies[choice] : "";
  const normalized = normalizeCommentText(note);
  const revision = regressionRevision(alert.headSha, alert.updatedAt);
  const body = [prefix, normalized, revision].filter(Boolean).join("\n\n");
  const conflicting = choice === "approve" && regressionObjection.test(normalized.replace(/[‘’]/g, "'"));
  const missingReason = choice === "object" && !/\p{L}/u.test(normalized);
  const valid = choice && !conflicting && !missingReason && body.length <= MAX_GITHUB_COMMENT_LENGTH;
  const mentionsFile = alert.files.some(file => {
    const name = file.split("/").pop();
    return normalized.includes(file) || (name?.includes(".") && normalized.includes(name));
  });

  async function post() {
    if (!valid || mentionsFile || !auth.signedIn || sending) return;
    setSending(true);
    setError("");
    try {
      setReceipt(await postGitHubComment(pull.number, body, alert));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not confirm your reply. Check GitHub before retrying.");
    } finally {
      setSending(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(body);
      setCopied(body);
    } catch {
      setError("Couldn’t copy automatically. Select the reply above to copy it.");
    }
  }

  return (
    <div className="mx-auto max-w-xl wrap-anywhere">
      <h3 className="font-serif text-xl font-bold text-[var(--pine)]">{pull.title}</h3>
      <p className="mt-2 text-[var(--berry)]">Merge paused · {alert.summary}</p>
      {!!alert.affectedIssues.length && (
        <p className="menu-note mt-1">Affected ideas: {alert.affectedIssues.map(n => "#" + n).join(", ")}</p>
      )}
      {!!alert.files.length && <p className="menu-note mt-1">Files: {alert.files.join(", ")}</p>}
      <div className="my-2 flex flex-wrap gap-x-4 text-sm underline">
        <a href={url + "/files"} target="_blank" rel="noopener noreferrer">Compare changes ↗</a>
        {alert.url && <a href={alert.url} target="_blank" rel="noopener noreferrer">Why it was flagged ↗</a>}
      </div>
      {unlisted && (
        <p className="my-2 font-semibold text-[var(--berry)]">
          @{login} isn’t listed as affected. Your comment won’t change the hold unless you’re a maintainer.
        </p>
      )}
      {receipt ? (
        <p role="status" className="mt-4 font-semibold text-[var(--pine)]">
          Comment posted as @{receipt.author}.{" "}
          <a href={receipt.url} target="_blank" rel="noopener noreferrer" className="underline">View comment ↗</a>
        </p>
      ) : (
        <>
          <MenuRule>Should this change go ahead?</MenuRule>
          <p className="mb-2">
            Approve if the change is intentional to lift this hold. Object to keep it paused and explain what needs fixing.
          </p>
          <p className="menu-note mb-3">
            Only {alert.affectedContributors.length ? alert.affectedContributors.map(name => "@" + name).join(", ") + " or a maintainer" : "a maintainer"} can change the hold.
            Closing this notice sends nothing.
          </p>
          {auth.configured && !auth.signedIn && (
            <button type="button" className="factory-signin-link mb-2" onClick={() => {
              if (choice) saveReviewDraftForSignIn({ number: pull.number, headSha: alert.headSha, alertUpdatedAt: alert.updatedAt, choice, note });
              auth.signIn("/?open=world-feed&review=" + pull.number);
            }}>
              Sign in with GitHub to reply here, or prepare a reply below
            </button>
          )}
          <MenuTabs label="Response to merge check">
            {(["approve", "object"] as const).map(value => (
              <button type="button" key={value} aria-pressed={choice === value} disabled={sending}
                onClick={() => { setChoice(value); setError(""); }}>
                {value === "approve" ? "Approve" : "Object"}
              </button>
            ))}
          </MenuTabs>
          {choice && (
            <div className="factory-comment">
              <label>
                {choice === "object" ? "What should be fixed? (required)" : "Note (optional)"}
                <textarea rows={2} disabled={sending} value={note}
                  maxLength={MAX_GITHUB_COMMENT_LENGTH - Math.max(replies.approve.length, replies.object.length) - revision.length - 4}
                  onChange={event => { setNote(event.target.value); setError(""); }} />
              </label>
              {conflicting && <p role="alert">This reads as an objection. Reword your note or choose Object.</p>}
              {missingReason && normalized && <p role="alert">Use words to explain what needs fixing.</p>}
              {mentionsFile && auth.signedIn && (
                <p role="alert">In-game comments can’t include file paths or filenames. Describe the behavior instead, or copy your reply to GitHub.</p>
              )}
              <p className="menu-note mt-2">Public comment on PR #{pull.number}{auth.user && " as @" + auth.user.login}</p>
              <p className="my-2 select-text whitespace-pre-wrap rounded bg-[#fffaf0] p-2">{body}</p>
              {error && <p role="alert" className="text-[var(--berry)]">{error}</p>}
              {auth.signedIn && (
                <MenuAction disabled={!valid || mentionsFile || sending} onClick={() => void post()}>
                  {sending ? "Posting…" : choice === "approve" ? "Post approval" : "Post objection"}
                </MenuAction>
              )}
              {!auth.signedIn && <p className="menu-note">Copy this reply, then paste and post it on GitHub. Copying alone won’t send it.</p>}
              <div className="factory-comment-actions">
                <button type="button" className="menu-key" disabled={!valid || sending} onClick={() => void copy()}>
                  {copied === body ? "Copied" : "Copy reply"}
                </button>
                <a className="underline" href={url + "#new_comment_field"} target="_blank" rel="noopener noreferrer">Comment on GitHub ↗</a>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
