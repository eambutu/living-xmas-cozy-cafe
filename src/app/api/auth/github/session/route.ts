import { clearSessionCookie, resolveValidUserSession } from "../session";

export async function GET(request: Request) {
  const resolved = await resolveValidUserSession(request);
  const headers = new Headers({ "Cache-Control": "no-store" });

  if (resolved.status === "unconfigured") {
    return Response.json({ configured: false, signedIn: false }, { headers });
  }
  if (resolved.status === "invalid") {
    headers.append("Set-Cookie", clearSessionCookie(request));
    return Response.json({ configured: true, signedIn: false }, { headers });
  }
  if (resolved.status === "none") {
    return Response.json({ configured: true, signedIn: false }, { headers });
  }

  if (resolved.refreshedCookie) {
    headers.append("Set-Cookie", resolved.refreshedCookie);
  }
  return Response.json(
    {
      configured: true,
      signedIn: true,
      user: {
        login: resolved.session.user.login,
        avatarUrl: resolved.session.user.avatarUrl,
      },
    },
    { headers },
  );
}
