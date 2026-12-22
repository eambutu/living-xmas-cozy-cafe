import { publicHandle } from "@/sdk/intake";
import {
  GITHUB_API_VERSION,
  STATE_COOKIE,
  clearStateCookie,
  constantTimeEqual,
  createSessionCookie,
  decryptOAuthState,
  parseTokenExchange,
  readCookie,
  readGitHubOAuthConfig,
  requestOrigin,
  validAvatarUrl,
} from "../session";

const OAUTH_TIMEOUT_MS = 5_000;

function jsonError(status: number, message: string, request: Request) {
  return Response.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "Set-Cookie": clearStateCookie(request),
      },
    },
  );
}

export async function GET(request: Request) {
  const config = readGitHubOAuthConfig();
  if (!config) {
    return jsonError(503, "GitHub sign-in is not configured.", request);
  }

  const url = new URL(request.url);
  const rawStateCookie = readCookie(request, STATE_COOKIE);
  const storedState = rawStateCookie
    ? decryptOAuthState(rawStateCookie, config.sessionSecret)
    : null;
  const queryState = url.searchParams.get("state") ?? "";

  if (!storedState || !queryState || !constantTimeEqual(storedState.state, queryState)) {
    return jsonError(400, "Invalid or expired GitHub sign-in state.", request);
  }

  const origin = requestOrigin(request);
  const returnUrl = new URL(storedState.returnTo, origin).toString();

  if (url.searchParams.get("error")) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: returnUrl,
        "Set-Cookie": clearStateCookie(request),
        "Cache-Control": "no-store",
      },
    });
  }

  const code = url.searchParams.get("code")?.trim() ?? "";
  if (!code) {
    return jsonError(400, "Missing GitHub authorization code.", request);
  }

  const redirectUri = `${origin}/api/auth/github/callback`;
  let tokenData: ReturnType<typeof parseTokenExchange> = null;
  try {
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "living-xmas-cozy-cafe",
      },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
    if (!tokenResponse.ok) {
      return jsonError(502, "Unable to complete GitHub sign-in.", request);
    }
    tokenData = parseTokenExchange(await tokenResponse.json());
  } catch {
    return jsonError(502, "Unable to complete GitHub sign-in.", request);
  }

  if (!tokenData) {
    return jsonError(502, "Unable to complete GitHub sign-in.", request);
  }

  let login = "";
  let avatarUrl = "";
  try {
    const userResponse = await fetch("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: "Bearer " + tokenData.accessToken,
        "User-Agent": "living-xmas-cozy-cafe",
        "X-GitHub-Api-Version": GITHUB_API_VERSION,
      },
      signal: AbortSignal.timeout(OAUTH_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
    if (!userResponse.ok) {
      return jsonError(502, "Unable to verify your GitHub profile.", request);
    }
    const profile = (await userResponse.json()) as { login?: unknown; avatar_url?: unknown };
    login = typeof profile?.login === "string" ? profile.login.trim() : "";
    avatarUrl = validAvatarUrl(profile?.avatar_url);
  } catch {
    return jsonError(502, "Unable to verify your GitHub profile.", request);
  }

  if (!login || !publicHandle.test(login)) {
    return jsonError(502, "Unable to verify your GitHub profile.", request);
  }

  const sessionCookie = createSessionCookie(
    {
      accessToken: tokenData.accessToken,
      accessTokenExpiresAt: tokenData.accessTokenExpiresAt,
      refreshToken: tokenData.refreshToken,
      refreshTokenExpiresAt: tokenData.refreshTokenExpiresAt,
      user: { login, avatarUrl },
      issuedAt: Date.now(),
    },
    config.sessionSecret,
    request,
  );

  const headers = new Headers({
    Location: returnUrl,
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", sessionCookie);
  headers.append("Set-Cookie", clearStateCookie(request));
  return new Response(null, { status: 302, headers });
}
