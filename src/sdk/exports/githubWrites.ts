import { GitHubWriteCancelled, withGitHubWriteConfirmation } from "@/core/features/github-writes/confirm";
import { postGitHubComment } from "../githubAuth";
import type { Idea } from "../intake";
import { submitIdea } from "../submitIdea";
import { normalizeCommentText, normalizeIdeaText } from "../visitorText";

// Content never gets the raw GitHub writers: each post waits for the visitor to
// approve the exact target and text in a core-rendered confirmation sheet, and
// sends a snapshot taken before the sheet opens so content cannot swap it after.

export function requestGitHubComment(number: number, body: string) {
  const text = normalizeCommentText(String(body));
  return withGitHubWriteConfirmation(
    { kind: "comment", number: Number(number), text },
    () => postGitHubComment(Number(number), text),
  );
}

export function requestIdeaSubmission(
  idea: Idea,
  screenshot?: { image: Blob; onUploaded: (url: string) => void },
) {
  const { screenshotUrl, authorName, roomSlug, handle, anonymous, category } = idea;
  const approved: Idea = Object.freeze({
    prompt: normalizeIdeaText(String(idea.prompt)),
    screenshotUrl, authorName, roomSlug, handle, anonymous, category,
  });
  const upload = screenshot && !screenshotUrl ? { image: screenshot.image, onUploaded: screenshot.onUploaded } : undefined;
  return withGitHubWriteConfirmation(
    {
      kind: "idea",
      text: approved.prompt,
      anonymous: !!anonymous,
      handle, authorName, roomSlug, category,
      screenshot: screenshotUrl ?? upload?.image,
    },
    () => submitIdea(approved, upload),
  );
}

export function isGitHubWriteCancelled(reason: unknown) {
  return reason instanceof GitHubWriteCancelled;
}
