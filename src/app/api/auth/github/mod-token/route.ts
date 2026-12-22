import {
  isMaintainerLogin,
  readModerationSecret,
  signModToken,
} from "../../../../../../party/moderation-token";
import { MAINTAINER_LOGIN } from "../../../../../../party/protocol/moderation";
import {
  clearSessionCookie,
  isSameOriginRequest,
  resolveValidUserSession,
} from "../session";

function jsonError(status: number, error: string, headers?: Headers) {
  const nextHeaders = headers ?? new Headers();
  nextHeaders.set("Cache-Control", "no-store");
  return Response.json({ error }, { status, headers: nextHeaders });
}

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return jsonError(403, "Cross-origin requests are not allowed.");
  }

  const resolved = await resolveValidUserSession(request);
  const headers = new Headers({ "Cache-Control": "no-store" });

  if (resolved.status === "unconfigured") {
    return jsonError(503, "GitHub sign-in is not configured.", headers);
  }
  if (resolved.status === "none") {
    return jsonError(401, "Sign in with GitHub to request a moderation token.", headers);
  }
  if (resolved.status === "invalid") {
    headers.append("Set-Cookie", clearSessionCookie(request));
    return jsonError(401, "Your GitHub session expired. Please sign in again.", headers);
  }

  if (resolved.refreshedCookie) {
    headers.append("Set-Cookie", resolved.refreshedCookie);
  }

  if (!isMaintainerLogin(resolved.session.user.login)) {
    return jsonError(403, "Maintainer access required.", headers);
  }

  const secret = readModerationSecret({
    MODERATION_SECRET: process.env.MODERATION_SECRET,
    SESSION_SECRET: process.env.SESSION_SECRET,
  });
  if (!secret) {
    return jsonError(503, "Moderation signing secret is not configured.", headers);
  }

  const minted = await signModToken(MAINTAINER_LOGIN, secret);
  return Response.json(minted, { headers });
}
