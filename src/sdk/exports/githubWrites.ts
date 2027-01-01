import { GitHubWriteCancelled, withGitHubWriteConfirmation } from "@/core/features/github-writes/confirm";
import { postGitHubComment } from "../githubAuth";
import type { Idea } from "../intake";
import { submitIdea } from "../submitIdea";

// Content never gets the raw GitHub writers: each post waits for the visitor to
// approve the exact target and text in a core-rendered confirmation sheet.

export function requestGitHubComment(number: number, body: string) {
  return withGitHubWriteConfirmation(
    { kind: "comment", number, text: body },
    () => postGitHubComment(number, body),
  );
}

export function requestIdeaSubmission(
  idea: Idea,
  screenshot?: { image: Blob; onUploaded: (url: string) => void },
) {
  return withGitHubWriteConfirmation(
    {
      kind: "idea",
      text: idea.prompt,
      anonymous: !!idea.anonymous,
      handle: idea.handle,
      screenshot: !!(screenshot || idea.screenshotUrl),
    },
    () => submitIdea(idea, screenshot),
  );
}

export function isGitHubWriteCancelled(reason: unknown) {
  return reason instanceof GitHubWriteCancelled;
}
