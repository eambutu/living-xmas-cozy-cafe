import { readGitHubAppConfig } from "@/app/api/github/intake/auth";
import { isGitHubOAuthPubliclyAvailable } from "../availability";
import { clearSessionCookie, readGitHubOAuthConfig, resolveValidUserSession } from "../session";

function hasBotIntakeAuth() {
  return readGitHubAppConfig().status === "configured" || Boolean(process.env.GITHUB_TOKEN?.trim());
}

export async function GET(request: Request) {
  const config = readGitHubOAuthConfig();
  const resolved = await resolveValidUserSession(request);
  const headers = new Headers({ "Cache-Control": "no-store" });

  if (!config || resolved.status === "unconfigured") {
    return Response.json({ configured: false, signedIn: false }, { headers });
  }
  const botIntakeConfigured = hasBotIntakeAuth();
  if (resolved.status === "invalid") {
    headers.append("Set-Cookie", clearSessionCookie(request));
    const available = await isGitHubOAuthPubliclyAvailable(config.clientId);
    return Response.json({ configured: available, signedIn: false, botIntakeConfigured }, { headers });
  }
  if (resolved.status === "none") {
    const available = await isGitHubOAuthPubliclyAvailable(config.clientId);
    return Response.json({ configured: available, signedIn: false, botIntakeConfigured }, { headers });
  }

  if (resolved.refreshedCookie) {
    headers.append("Set-Cookie", resolved.refreshedCookie);
  }
  return Response.json(
    {
      configured: true,
      signedIn: true,
      botIntakeConfigured,
      user: {
        login: resolved.session.user.login,
        avatarUrl: resolved.session.user.avatarUrl,
      },
    },
    { headers },
  );
}
