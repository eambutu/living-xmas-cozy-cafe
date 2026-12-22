import {
  isIntakeAuditVerdict,
  isIntakeAuditWindow,
  queryIntakeAuditEvents,
  type IntakeAuditWindow,
} from "@/app/api/github/intake/audit";
import type { IntakeVerdict } from "@/app/api/github/intake/guard";
import { requireMaintainerSession } from "./auth";

export async function GET(request: Request) {
  const auth = await requireMaintainerSession(request);
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const verdictParam = url.searchParams.get("verdict")?.trim() || "";
  let verdict: IntakeVerdict | undefined;
  if (verdictParam && verdictParam !== "all") {
    if (!isIntakeAuditVerdict(verdictParam)) {
      return Response.json(
        { error: "Invalid verdict filter. Expected block, review, or allow." },
        { status: 400, headers: auth.headers },
      );
    }
    verdict = verdictParam;
  }

  const windowParam = url.searchParams.get("window")?.trim() || "7d";
  if (!isIntakeAuditWindow(windowParam)) {
    return Response.json(
      { error: "Invalid time window. Expected 24h, 7d, or 30d." },
      { status: 400, headers: auth.headers },
    );
  }
  const window: IntakeAuditWindow = windowParam;

  const reasonCodeRaw = url.searchParams.get("reason_code")?.trim() || "";
  const reasonCode = reasonCodeRaw && reasonCodeRaw !== "all" ? reasonCodeRaw.slice(0, 64) : undefined;

  const limitParam = url.searchParams.get("limit");
  const parsedLimit = limitParam ? Number(limitParam) : 100;
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(250, Math.floor(parsedLimit)) : 100;

  const offsetParam = url.searchParams.get("offset");
  const parsedOffset = offsetParam ? Number(offsetParam) : 0;
  const offset = Number.isFinite(parsedOffset) && parsedOffset >= 0 ? Math.floor(parsedOffset) : 0;

  try {
    const result = await queryIntakeAuditEvents({
      window,
      verdict,
      reasonCode,
      limit,
      offset,
    });
    return Response.json(
      {
        ...result,
        viewer: auth.user,
      },
      { headers: auth.headers },
    );
  } catch {
    return Response.json(
      { error: "Failed to load intake audit events." },
      { status: 500, headers: auth.headers },
    );
  }
}
