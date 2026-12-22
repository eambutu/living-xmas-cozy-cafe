import { repository } from "@/sdk/worldFeed";
import {
  clearSessionCookie,
  isSameOriginRequest,
  resolveValidUserSession,
  type GitHubSessionUser,
} from "@/app/api/auth/github/session";

export const REPOSITORY_OWNER = repository.split("/")[0].trim().toLowerCase();

export function isRepositoryOwner(login: string | null | undefined): boolean {
  return typeof login === "string" && login.trim().toLowerCase() === REPOSITORY_OWNER;
}

function adminJsonError(status: number, error: string, headers?: Headers): Response {
  const nextHeaders = headers ?? new Headers();
  nextHeaders.set("Cache-Control", "no-store");
  return Response.json({ error }, { status, headers: nextHeaders });
}

export type MaintainerAuthResult =
  | { ok: true; user: GitHubSessionUser; headers: Headers }
  | { ok: false; response: Response };

export async function requireMaintainerSession(
  request: Request,
  options?: { requireSameOrigin?: boolean; env?: NodeJS.ProcessEnv },
): Promise<MaintainerAuthResult> {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (options?.requireSameOrigin && !isSameOriginRequest(request)) {
    return {
      ok: false,
      response: adminJsonError(403, "Cross-origin requests are not allowed.", headers),
    };
  }

  const resolved = await resolveValidUserSession(request, options?.env);
  if (resolved.status === "unconfigured" || resolved.status === "none") {
    return {
      ok: false,
      response: adminJsonError(
        401,
        "Sign in with GitHub as the repository owner to access intake telemetry.",
        headers,
      ),
    };
  }
  if (resolved.status === "invalid") {
    headers.append("Set-Cookie", clearSessionCookie(request, options?.env));
    return {
      ok: false,
      response: adminJsonError(
        401,
        "Your GitHub session expired. Please sign in again.",
        headers,
      ),
    };
  }

  if (resolved.refreshedCookie) {
    headers.append("Set-Cookie", resolved.refreshedCookie);
  }

  if (!isRepositoryOwner(resolved.session.user.login)) {
    return {
      ok: false,
      response: adminJsonError(403, "Maintainer access required.", headers),
    };
  }

  return { ok: true, user: resolved.session.user, headers };
}
