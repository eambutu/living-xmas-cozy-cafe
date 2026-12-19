import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const MAX_COMMIT_MESSAGE_LENGTH = 80;

function formatCommitMessage(raw: string | undefined): string {
  if (!raw) return "";
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (firstLine.length <= MAX_COMMIT_MESSAGE_LENGTH) return firstLine;
  return `${firstLine.slice(0, MAX_COMMIT_MESSAGE_LENGTH - 1).trimEnd()}…`;
}

export async function GET() {
  const version = process.env.VERCEL_GIT_COMMIT_SHA?.trim() || "dev";
  const commitMessage = formatCommitMessage(
    process.env.VERCEL_GIT_COMMIT_MESSAGE,
  );

  return NextResponse.json(
    { version, commitMessage },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
