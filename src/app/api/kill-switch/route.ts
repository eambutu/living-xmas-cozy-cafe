import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/core/supabase-server";

export async function GET() {
  const fromEnv = (process.env.DISABLED_CONTENT_SLUGS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const disabled = new Set<string>(fromEnv);

  try {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data, error } = await supabase.from("disabled_modules").select("slug");
      if (error) throw error;
      for (const row of data) {
        if (typeof row.slug === "string") disabled.add(row.slug);
      }
    }
  } catch {
    // Environment disables still take effect during a database outage.
    return NextResponse.json({ disabled: fromEnv, partial: true }, { status: 503 });
  }

  return NextResponse.json({ disabled: Array.from(disabled) });
}
