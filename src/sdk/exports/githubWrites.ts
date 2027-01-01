import { GitHubWriteCancelled, withGitHubWriteConfirmation } from "@/core/features/github-writes/confirm";
import { postGitHubComment } from "../githubAuth";
import { ideaValidationMessage, type Idea } from "../intake";
import { submitIdea } from "../submitIdea";
import { bidiControl, normalizeCommentText, normalizeIdeaText } from "../visitorText";

// Content never gets the raw GitHub writers: each post waits for the visitor to
// approve the exact target and text in a core-rendered confirmation sheet, and
// sends a snapshot of plain values read once before the sheet opens, so content
// cannot swap them after approval.

// Only a file the intake upload stored can be attached; the server checks the exact bucket again.
const uploadedScreenshot = /^https:\/\/[^/?#\s]+\/storage\/v1\/object\/public\/[\w-]+\/[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.(?:png|jpg|webp)$/;
const BIDI_MESSAGE = "Remove hidden text-direction characters before posting.";

function plainString(value: unknown) {
  return typeof value === "string" ? value : undefined;
}

export async function requestGitHubComment(number: number, body: string) {
  const target = Number(number);
  const raw = String(body);
  if (!Number.isSafeInteger(target) || target < 1) throw new Error("That GitHub thread is not available.");
  if (bidiControl.test(raw)) throw new Error(BIDI_MESSAGE);
  const text = normalizeCommentText(raw);
  return withGitHubWriteConfirmation(
    { kind: "comment", number: target, text },
    () => postGitHubComment(target, text),
  );
}

export async function requestIdeaSubmission(
  idea: Idea,
  screenshot?: { image: Blob; onUploaded: (url: string) => void },
) {
  const prompt = String(idea.prompt);
  const authorName = plainString(idea.authorName);
  if (bidiControl.test(prompt) || (authorName && bidiControl.test(authorName))) throw new Error(ideaValidationMessage);
  const screenshotUrl = plainString(idea.screenshotUrl);
  if (screenshotUrl !== undefined && !uploadedScreenshot.test(screenshotUrl)) throw new Error(ideaValidationMessage);
  const anonymous = typeof idea.anonymous === "boolean" ? idea.anonymous : undefined;
  const approved: Idea = Object.freeze({
    prompt: normalizeIdeaText(prompt),
    authorName: authorName === undefined ? undefined : normalizeIdeaText(authorName),
    roomSlug: plainString(idea.roomSlug),
    handle: plainString(idea.handle),
    category: plainString(idea.category) as Idea["category"],
    anonymous,
    screenshotUrl,
  });
  const image = !screenshotUrl && screenshot?.image instanceof Blob ? screenshot.image : undefined;
  const onUploaded = screenshot?.onUploaded;
  const upload = image && typeof onUploaded === "function" ? { image, onUploaded } : undefined;
  return withGitHubWriteConfirmation(
    {
      kind: "idea",
      text: approved.prompt,
      anonymous: !!anonymous,
      handle: approved.handle,
      authorName: approved.authorName,
      roomSlug: approved.roomSlug,
      category: approved.category,
      screenshot: screenshotUrl ?? upload?.image,
    },
    () => submitIdea(approved, upload),
  );
}

export function isGitHubWriteCancelled(reason: unknown) {
  return reason instanceof GitHubWriteCancelled;
}
