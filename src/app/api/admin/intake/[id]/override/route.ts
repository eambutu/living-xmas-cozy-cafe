import {
  isIntakeOverrideVerdict,
  isValidUuid,
  recordIntakeAuditOverride,
} from "@/app/api/github/intake/audit";
import { readBounded } from "@/app/api/github/intake/guard";
import { requireMaintainerSession } from "../../auth";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await requireMaintainerSession(request, { requireSameOrigin: true });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  if (!id || !isValidUuid(id)) {
    return Response.json(
      { error: "Invalid audit event ID." },
      { status: 400, headers: auth.headers },
    );
  }

  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return Response.json(
      { error: "Expected application/json body." },
      { status: 400, headers: auth.headers },
    );
  }

  const bytes = await readBounded(request, 2048);
  if (!bytes) {
    return Response.json(
      { error: "Request body is missing or too large." },
      { status: 400, headers: auth.headers },
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes));
  } catch {
    return Response.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: auth.headers },
    );
  }

  const overrideVerdict = (body as Record<string, unknown> | null)?.override_verdict;
  if (!isIntakeOverrideVerdict(overrideVerdict)) {
    return Response.json(
      { error: "Invalid override_verdict. Expected confirm_block, approve_allow, or mark_review." },
      { status: 400, headers: auth.headers },
    );
  }

  try {
    const updated = await recordIntakeAuditOverride(id, overrideVerdict);
    if (!updated) {
      return Response.json(
        { error: "Audit event not found." },
        { status: 404, headers: auth.headers },
      );
    }
    return Response.json({ event: updated }, { headers: auth.headers });
  } catch {
    return Response.json(
      { error: "Failed to record override verdict." },
      { status: 500, headers: auth.headers },
    );
  }
}
