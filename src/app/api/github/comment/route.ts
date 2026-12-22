import { regressionRevision, repository, repoUrl } from "@/sdk/worldFeed";
import { parseRegressionAlert, prReviewComments } from "../feed/parse";
import {
  GITHUB_API_VERSION,
  clearSessionCookie,
  isSameOriginRequest,
  resolveValidUserSession,
} from "@/app/api/auth/github/session";
import { readBounded, retryAfter, screenCommentText } from "../intake/guard";

const MIN_COMMENT_LENGTH = 2;
const MAX_COMMENT_LENGTH = 1000;

const mergeCommand = /\/merge/i;
const COMMENT_TIMEOUT_MS = 5_000;

function error(status: number, message: string, headers?: HeadersInit) {
  return Response.json({ error: message }, { status, headers });
}

function withCookie(response: Response, cookie?: string) {
  if (!cookie) return response;
  const headers = new Headers(response.headers);
  headers.append("Set-Cookie", cookie);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function readCommentPayload(
  request: Request,
): Promise<{ number: number; body: string; headSha?: string; alertUpdatedAt?: string } | null> {
  const bytes = await readBounded(request, 6 * MAX_COMMENT_LENGTH + 256);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes)) as {
      number?: unknown;
      body?: unknown;
      headSha?: unknown;
      alertUpdatedAt?: unknown;
    };
    const number = parsed?.number;
    if (typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0) return null;
    const screened = screenCommentText(parsed?.body, MIN_COMMENT_LENGTH, MAX_COMMENT_LENGTH);
    if (!screened.ok) return null;
    if (mergeCommand.test(screened.text)) return null;
    const { headSha, alertUpdatedAt } = parsed;
    if (headSha === undefined && alertUpdatedAt === undefined) return { number, body: screened.text };
    if (typeof headSha !== "string" || !/^[a-f0-9]{7,40}$/i.test(headSha)
      || typeof alertUpdatedAt !== "string" || !Number.isFinite(Date.parse(alertUpdatedAt))) return null;
    return { number, body: screened.text, headSha, alertUpdatedAt };
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return error(403, "Please comment from the café.");
  }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return error(400, "Please send a JSON comment.");
  }

  const resolved = await resolveValidUserSession(request);
  if (resolved.status === "unconfigured") {
    return error(503, "GitHub sign-in is not configured.");
  }
  if (resolved.status === "none") {
    return error(401, "Sign in with GitHub to comment.");
  }
  if (resolved.status === "invalid") {
    return withCookie(
      error(401, "Your GitHub session expired. Please sign in again."),
      clearSessionCookie(request),
    );
  }

  const payload = await readCommentPayload(request);
  if (!payload) {
    return withCookie(
      error(400, `Enter a valid issue or PR number and a comment (${MIN_COMMENT_LENGTH}–${MAX_COMMENT_LENGTH} characters).`),
      resolved.refreshedCookie,
    );
  }

  const wait = retryAfter(request.headers, "comment");
  if (wait) {
    return withCookie(
      error(429, "Too many comments. Try again in " + Math.ceil(wait / 60) + " min.", {
        "Retry-After": String(wait),
      }),
      resolved.refreshedCookie,
    );
  }

  const authHeaders = {
    Accept: "application/vnd.github+json",
    Authorization: "Bearer " + resolved.session.accessToken,
    "User-Agent": "living-xmas-cozy-cafe",
    "X-GitHub-Api-Version": GITHUB_API_VERSION,
  };

  try {
    const targetResponse = await fetch(
      `https://api.github.com/repos/${repository}/${payload.headSha ? "pulls" : "issues"}/${payload.number}`,
      {
        headers: authHeaders,
        signal: AbortSignal.timeout(COMMENT_TIMEOUT_MS),
        redirect: "error",
        cache: "no-store",
      },
    );
    if (targetResponse.status === 401) {
      return withCookie(
        error(401, "Your GitHub session expired. Please sign in again."),
        clearSessionCookie(request),
      );
    }
    if (targetResponse.status === 404) {
      return withCookie(error(404, "Issue or pull request not found."), resolved.refreshedCookie);
    }
    if (!targetResponse.ok) {
      return withCookie(
        error(502, "Unable to check issue status on GitHub."),
        resolved.refreshedCookie,
      );
    }
    const target = (await targetResponse.json()) as { state?: unknown; base?: { ref?: string }; head?: { sha?: string }; draft?: boolean; comments?: number };
    if (target?.state !== "open") {
      return withCookie(
        error(409, "Only open issues and pull requests can receive comments."),
        resolved.refreshedCookie,
      );
    }

    if (payload.headSha) {
      const stale = () => withCookie(
        error(409, "This PR or merge check changed. Review the latest changes before responding."),
        resolved.refreshedCookie,
      );
      if (target.draft || target.base?.ref !== "main" || target.head?.sha !== payload.headSha || !target.comments) return stale();
      // Match the live feed's trusted alert, including edits that kept the same head.
      const signal = AbortSignal.timeout(COMMENT_TIMEOUT_MS);
      const comments = await prReviewComments(payload.number, target.comments, async path => {
        const response = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
          headers: authHeaders, signal, redirect: "error", cache: "no-store",
        });
        return response.ok ? response.json() : null;
      });
      if (!comments) return withCookie(error(502, "Unable to check the latest merge notice."), resolved.refreshedCookie);
      const alert = parseRegressionAlert(comments, payload.headSha);
      if (!alert || alert.updatedAt !== payload.alertUpdatedAt) return stale();
      // The alert can change between this read and GitHub accepting the comment.
      const suffix = "\n\n" + regressionRevision(alert.headSha, alert.updatedAt);
      if (!payload.body.endsWith(suffix)) payload.body += suffix;
      if (payload.body.length > MAX_COMMENT_LENGTH) return withCookie(error(400, "Please shorten your note."), resolved.refreshedCookie);
    }

    const commentResponse = await fetch(
      `https://api.github.com/repos/${repository}/issues/${payload.number}/comments`,
      {
        method: "POST",
        headers: {
          ...authHeaders,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ body: payload.body }),
        signal: AbortSignal.timeout(COMMENT_TIMEOUT_MS),
        redirect: "error",
      },
    );
    if (commentResponse.status === 401) {
      return withCookie(
        error(401, "Your GitHub session expired. Please sign in again."),
        clearSessionCookie(request),
      );
    }
    if (commentResponse.status === 403) {
      return withCookie(
        error(403, "GitHub did not allow this account to comment on that thread."),
        resolved.refreshedCookie,
      );
    }
    if (!commentResponse.ok) {
      return withCookie(
        error(502, "We couldn’t confirm your comment. Check GitHub before trying again."),
        resolved.refreshedCookie,
      );
    }

    const created = (await commentResponse.json()) as { id?: unknown; html_url?: unknown };
    const id = typeof created?.id === "number" && Number.isSafeInteger(created.id) ? created.id : 0;
    const rawUrl = typeof created?.html_url === "string" ? created.html_url : "";
    const url = rawUrl.startsWith(repoUrl + "/")
      ? rawUrl
      : `${repoUrl}/issues/${payload.number}`;

    return withCookie(
      Response.json(
        {
          ok: true,
          id,
          url,
          author: resolved.session.user.login,
        },
        { status: 201, headers: { "Cache-Control": "no-store" } },
      ),
      resolved.refreshedCookie,
    );
  } catch {
    return withCookie(
      error(502, "We couldn’t confirm your comment. Check GitHub before trying again."),
      resolved.refreshedCookie,
    );
  }
}
