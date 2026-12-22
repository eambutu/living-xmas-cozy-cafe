import { randomBytes } from "node:crypto";
import { isGitHubOAuthPubliclyAvailable } from "../availability";
import {
  STATE_COOKIE,
  STATE_TTL_SECONDS,
  encryptOAuthState,
  isSecureRequest,
  readGitHubOAuthConfig,
  requestOrigin,
  sanitizeReturnTo,
  serializeCookie,
} from "../session";

export async function GET(request: Request) {
  const config = readGitHubOAuthConfig();
  if (!config) {
    return Response.json(
      { error: "GitHub sign-in is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (!(await isGitHubOAuthPubliclyAvailable(config.clientId))) {
    return Response.json(
      { error: "GitHub sign-in is currently unavailable while the GitHub App is private." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  const url = new URL(request.url);
  const returnTo = sanitizeReturnTo(url.searchParams.get("returnTo"));
  const state = randomBytes(32).toString("base64url");
  const encryptedState = encryptOAuthState(
    { state, returnTo, issuedAt: Date.now() },
    config.sessionSecret,
  );

  const origin = requestOrigin(request);
  const redirectUri = `${origin}/api/auth/github/callback`;
  const authorizeUrl = new URL("https://github.com/login/oauth/authorize");
  authorizeUrl.searchParams.set("client_id", config.clientId);
  authorizeUrl.searchParams.set("redirect_uri", redirectUri);
  authorizeUrl.searchParams.set("state", state);

  const stateCookie = serializeCookie(STATE_COOKIE, encryptedState, {
    path: "/api/auth/github/callback",
    maxAge: STATE_TTL_SECONDS,
    secure: isSecureRequest(request),
  });

  return new Response(null, {
    status: 302,
    headers: {
      Location: authorizeUrl.toString(),
      "Set-Cookie": stateCookie,
      "Cache-Control": "no-store",
    },
  });
}
