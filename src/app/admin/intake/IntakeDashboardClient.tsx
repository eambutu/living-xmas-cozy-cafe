"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { repoUrl } from "@/sdk/worldFeed";
import {
  formatEvalFixtureCase,
  isPromptPolicyEvalEligible,
  type IntakeAuditCounts,
  type IntakeAuditEvent,
  type IntakeAuditWindow,
  type IntakeOverrideVerdict,
} from "@/app/api/github/intake/evalFixture";
import type { IntakeVerdict } from "@/app/api/github/intake/guard";

interface AdminIntakeResponse {
  events: IntakeAuditEvent[];
  counts: IntakeAuditCounts;
  countsTruncated?: boolean;
  hasMore?: boolean;
  reasonCodes: string[];
  window: IntakeAuditWindow;
  storage: "supabase" | "memory";
  viewer: {
    login: string;
    avatarUrl: string;
  };
}

type AuthGateState =
  | { kind: "loading" }
  | { kind: "unauthenticated"; message: string }
  | { kind: "forbidden"; message: string }
  | { kind: "error"; message: string }
  | { kind: "ready"; data: AdminIntakeResponse };

const WINDOWS: readonly IntakeAuditWindow[] = ["24h", "7d", "30d"];
const VERDICT_FILTERS: readonly ("all" | IntakeVerdict)[] = ["all", "block", "review", "allow"];

const VERDICT_META: Record<
  IntakeVerdict,
  { label: string; badgeClass: string; cardBorder: string; accentText: string; dotClass: string }
> = {
  block: {
    label: "Blocked",
    badgeClass: "bg-[#b13d35]/12 text-[#8f2922] border-[#b13d35]/35",
    cardBorder: "border-[#b13d35]/40",
    accentText: "text-[#9c2f27]",
    dotClass: "bg-[#b13d35]",
  },
  review: {
    label: "Needs Review",
    badgeClass: "bg-[#c87923]/14 text-[#8c4e0e] border-[#c87923]/35",
    cardBorder: "border-[#c87923]/40",
    accentText: "text-[#965511]",
    dotClass: "bg-[#c87923]",
  },
  allow: {
    label: "Allowed",
    badgeClass: "bg-[#2e6049]/12 text-[#1f4a37] border-[#2e6049]/35",
    cardBorder: "border-[#2e6049]/40",
    accentText: "text-[#23523d]",
    dotClass: "bg-[#2e6049]",
  },
};

const OVERRIDE_LABELS: Record<IntakeOverrideVerdict, { label: string; chipClass: string }> = {
  confirm_block: {
    label: "Confirmed Block",
    chipClass: "bg-[#b13d35] text-[#fff8ed]",
  },
  approve_allow: {
    label: "Approved (Allow)",
    chipClass: "bg-[#2e6049] text-[#fff8ed]",
  },
  mark_review: {
    label: "Marked Review",
    chipClass: "bg-[#b4691e] text-[#fff8ed]",
  },
};

function formatRelativeTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDays = Math.round(diffHr / 24);
  return `${diffDays}d ago`;
}

function formatShare(part: number, total: number): string {
  if (!total) return "0%";
  return `${Math.round((part / total) * 100)}%`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand copy below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "true");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function IntakeDashboardClient() {
  const [windowFilter, setWindowFilter] = useState<IntakeAuditWindow>("7d");
  const [verdictFilter, setVerdictFilter] = useState<"all" | IntakeVerdict>("all");
  const [reasonFilter, setReasonFilter] = useState<string>("all");
  const [state, setState] = useState<AuthGateState>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pendingOverrideId, setPendingOverrideId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastCopiedJson, setLastCopiedJson] = useState<string | null>(null);
  const [lastCopiedTruncated, setLastCopiedTruncated] = useState(false);

  const loadData = useCallback(
    async (opts?: { silent?: boolean; appendOffset?: number }) => {
      const appendOffset = opts?.appendOffset ?? 0;
      if (appendOffset > 0) setLoadingMore(true);
      else if (opts?.silent) setRefreshing(true);
      else setState({ kind: "loading" });
      setActionError(null);

      const params = new URLSearchParams({ window: windowFilter });
      if (verdictFilter !== "all") params.set("verdict", verdictFilter);
      if (reasonFilter !== "all") params.set("reason_code", reasonFilter);
      if (appendOffset > 0) params.set("offset", String(appendOffset));

      try {
        const res = await fetch(`/api/admin/intake?${params.toString()}`, {
          cache: "no-store",
        });
        const payload = await res.json().catch(() => ({}));
        if (res.status === 401) {
          setState({
            kind: "unauthenticated",
            message:
              typeof payload?.error === "string"
                ? payload.error
                : "Sign in with GitHub as @eambutu to access intake telemetry.",
          });
          return;
        }
        if (res.status === 403) {
          setState({
            kind: "forbidden",
            message:
              typeof payload?.error === "string"
                ? payload.error
                : "Maintainer access required (@eambutu only).",
          });
          return;
        }
        if (!res.ok) {
          if (appendOffset > 0) {
            setActionError(
              typeof payload?.error === "string"
                ? payload.error
                : "Could not load older submissions.",
            );
          } else {
            setState({
              kind: "error",
              message:
                typeof payload?.error === "string"
                  ? payload.error
                  : "Could not load intake audit telemetry.",
            });
          }
          return;
        }
        const nextData = payload as AdminIntakeResponse;
        if (
          appendOffset === 0 &&
          reasonFilter !== "all" &&
          !nextData.reasonCodes.includes(reasonFilter)
        ) {
          // Reset stale reason filter when the selected window no longer contains it.
          setReasonFilter("all");
          return;
        }
        if (appendOffset > 0) {
          setState(prev => {
            if (prev.kind !== "ready") return { kind: "ready", data: nextData };
            const seen = new Set(prev.data.events.map(item => item.id));
            const merged = [
              ...prev.data.events,
              ...nextData.events.filter(item => !seen.has(item.id)),
            ];
            return {
              kind: "ready",
              data: {
                ...nextData,
                events: merged,
              },
            };
          });
        } else {
          setState({ kind: "ready", data: nextData });
        }
      } catch {
        if (appendOffset > 0) {
          setActionError("Network error while loading older submissions.");
        } else {
          setState({
            kind: "error",
            message: "Network error while loading intake audit telemetry.",
          });
        }
      } finally {
        setRefreshing(false);
        setLoadingMore(false);
      }
    },
    [windowFilter, verdictFilter, reasonFilter],
  );

  useEffect(() => {
    void loadData({ silent: state.kind === "ready" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowFilter, verdictFilter, reasonFilter]);

  async function handleOverride(eventId: string, overrideVerdict: IntakeOverrideVerdict) {
    setPendingOverrideId(eventId);
    setActionError(null);
    try {
      const res = await fetch(`/api/admin/intake/${encodeURIComponent(eventId)}/override`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ override_verdict: overrideVerdict }),
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.event) {
        setActionError(
          typeof payload?.error === "string" ? payload.error : "Failed to save override.",
        );
        return;
      }
      const updated = payload.event as IntakeAuditEvent;
      setState(prev => {
        if (prev.kind !== "ready") return prev;
        const nextEvents = prev.data.events.map(item => (item.id === updated.id ? updated : item));
        const previous = prev.data.events.find(item => item.id === updated.id);
        const nextByOverride = { ...prev.data.counts.byOverride };
        let nextOverridden = prev.data.counts.overridden;
        if (previous?.override_verdict) {
          nextByOverride[previous.override_verdict] = Math.max(
            0,
            nextByOverride[previous.override_verdict] - 1,
          );
        } else {
          nextOverridden += 1;
        }
        if (updated.override_verdict) {
          nextByOverride[updated.override_verdict] += 1;
        }
        return {
          kind: "ready",
          data: {
            ...prev.data,
            events: nextEvents,
            counts: {
              ...prev.data.counts,
              overridden: nextOverridden,
              byOverride: nextByOverride,
            },
          },
        };
      });
    } catch {
      setActionError("Network error while recording override.");
    } finally {
      setPendingOverrideId(null);
    }
  }

  async function handleCopyFixture(event: IntakeAuditEvent) {
    const fixture = formatEvalFixtureCase(event);
    const json = JSON.stringify(fixture, null, 2);
    const ok = await copyText(json);
    setLastCopiedJson(json);
    setLastCopiedTruncated(event.snippet.endsWith("…"));
    if (ok) {
      setCopiedId(event.id);
      window.setTimeout(() => {
        setCopiedId(curr => (curr === event.id ? null : curr));
      }, 2000);
    } else {
      setActionError("Clipboard unavailable — fixture JSON is shown below for manual copy.");
    }
  }

  return (
    <div className="h-dvh w-full overflow-y-auto bg-[#f6ede0] text-[#392014]">
      {/* Pine Enamel Masthead */}
      <header className="sticky top-0 z-20 border-b-2 border-[#ddaa58]/70 bg-gradient-to-b from-[#2f5845] to-[#193e34] text-[#fff4d9] shadow-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[#ddaa58] ring-2 ring-[#fff4d9]/30"
              />
              <h1 className="font-serif text-xl font-semibold tracking-tight text-[#fff7e6] sm:text-2xl">
                Intake Audit Log
              </h1>
            </div>
            <p className="mt-0.5 text-xs text-[#e7d9b8] sm:text-sm">
              Maintainer telemetry · 3-tier abuse &amp; policy classifier
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            {state.kind === "ready" && (
              <span
                data-testid="admin-viewer-badge"
                className="inline-flex min-h-[36px] items-center gap-2 rounded-full border border-[#ddaa58]/50 bg-[#14322a]/80 px-3 py-1 text-xs font-medium text-[#fff4d9]"
              >
                <span className="h-2 w-2 rounded-full bg-[#7fd1a8]" aria-hidden="true" />
                @{state.data.viewer.login}
              </span>
            )}
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center rounded-full border border-[#ddaa58]/60 bg-[#234a3a] px-4 py-2 text-sm font-medium text-[#fff4d9] transition hover:bg-[#2d5b48]"
            >
              Back to Café
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {state.kind === "loading" && (
          <div
            data-testid="admin-intake-loading"
            className="rounded-2xl border border-[#dcc295] bg-[#fff9ed] p-8 text-center shadow-sm"
          >
            <p className="font-serif text-lg text-[#4b2d1d]">Loading intake telemetry…</p>
          </div>
        )}

        {state.kind === "unauthenticated" && (
          <section
            data-testid="admin-intake-auth-gate"
            className="mx-auto max-w-lg rounded-2xl border border-[#dcc295] bg-[#fff9ed] p-6 shadow-sm sm:p-8"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8a5d3b]">
              Maintainer Sign-In Required
            </p>
            <h2 className="mt-2 font-serif text-2xl font-semibold text-[#392014]">
              Sign in as repository owner
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#6b4836]">{state.message}</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a
                href="/api/auth/github/login?returnTo=/admin/intake"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#ddaa58]/70 bg-gradient-to-b from-[#33604b] to-[#1d4438] px-5 py-2.5 text-sm font-semibold text-[#fff4d9] shadow-sm transition hover:brightness-110"
              >
                Sign in with GitHub
              </a>
              <Link
                href="/"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#d6ba8b] bg-[#f7ecda] px-4 py-2.5 text-sm font-medium text-[#4a2b1c] transition hover:bg-[#efe0c6]"
              >
                Return to Tavern
              </Link>
            </div>
          </section>
        )}

        {state.kind === "forbidden" && (
          <section
            data-testid="admin-intake-forbidden"
            className="mx-auto max-w-lg rounded-2xl border border-[#b13d35]/40 bg-[#fff9ed] p-6 shadow-sm sm:p-8"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#9c2f27]">
              403 · Forbidden
            </p>
            <h2 className="mt-2 font-serif text-2xl font-semibold text-[#392014]">
              Maintainer access required
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#6b4836]">{state.message}</p>
            <div className="mt-6">
              <Link
                href="/"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#d6ba8b] bg-[#f7ecda] px-4 py-2.5 text-sm font-medium text-[#4a2b1c] transition hover:bg-[#efe0c6]"
              >
                Return to Tavern
              </Link>
            </div>
          </section>
        )}

        {state.kind === "error" && (
          <section
            role="alert"
            className="mx-auto max-w-lg rounded-2xl border border-[#b13d35]/40 bg-[#fff9ed] p-6 shadow-sm"
          >
            <h2 className="font-serif text-xl font-semibold text-[#8f2922]">
              Unable to load dashboard
            </h2>
            <p className="mt-2 text-sm text-[#6b4836]">{state.message}</p>
            <button
              type="button"
              onClick={() => void loadData()}
              className="mt-4 inline-flex min-h-[44px] items-center rounded-xl border border-[#ddaa58]/70 bg-[#234a3a] px-4 py-2 text-sm font-semibold text-[#fff4d9]"
            >
              Retry
            </button>
          </section>
        )}

        {state.kind === "ready" && (
          <div className="space-y-6">
            {/* 3-Tier Summary Cards */}
            <section aria-label="3-tier verdict summary" className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              {(["block", "review", "allow"] as const).map(tier => {
                const meta = VERDICT_META[tier];
                const count = state.data.counts[tier];
                const active = verdictFilter === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    data-testid={`summary-card-${tier}`}
                    aria-pressed={active}
                    onClick={() => setVerdictFilter(curr => (curr === tier ? "all" : tier))}
                    className={`group flex min-h-[104px] flex-col justify-between rounded-2xl border bg-[#fff9ed] p-4 text-left shadow-sm transition hover:shadow ${
                      active
                        ? `${meta.cardBorder} ring-2 ring-[#ddaa58]`
                        : "border-[#dcc295] hover:border-[#c8a56d]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#6d4a36]">
                        <span className={`h-2.5 w-2.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
                        {meta.label}
                      </span>
                      <span className="font-mono text-xs text-[#83604a]">
                        {formatShare(count, state.data.counts.total)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <span
                        data-testid={`summary-count-${tier}`}
                        className={`font-serif text-3xl font-semibold ${meta.accentText}`}
                      >
                        {count}
                      </span>
                      <span className="text-xs text-[#83604a]">
                        {active ? "Filtering · tap to clear" : `Window: ${state.data.window}`}
                      </span>
                    </div>
                  </button>
                );
              })}
            </section>

            {/* Telemetry Metadata & Precision/Recall Feedback Bar */}
            <section
              aria-label="Audit telemetry overview"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#dcc295] bg-[#fff9ed] px-4 py-3 text-xs text-[#6a4836] shadow-sm"
            >
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  <strong className="font-semibold text-[#392014]">
                    {state.data.counts.total}
                    {state.data.countsTruncated ? "+" : ""}
                  </strong>{" "}
                  total in {state.data.window}
                  {state.data.countsTruncated ? " (summary capped at 5,000)" : ""}
                </span>
                <span>
                  <strong className="font-semibold text-[#392014]">
                    {state.data.counts.overridden}
                  </strong>{" "}
                  overrides ({state.data.counts.byOverride.confirm_block} block ·{" "}
                  {state.data.counts.byOverride.approve_allow} allow ·{" "}
                  {state.data.counts.byOverride.mark_review} review)
                </span>
              </div>
              <span className="rounded-full border border-[#dcc295] bg-[#f7ecda] px-2.5 py-0.5 font-mono text-[11px] text-[#5d3d2c]">
                store: {state.data.storage}
              </span>
            </section>

            {/* Filter Bar */}
            <section
              aria-label="Filter submissions"
              className="flex flex-col gap-3 rounded-2xl border border-[#dcc295] bg-[#fff9ed] p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between"
            >
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.12em] text-[#7c5640]">
                    Window
                  </span>
                  <div className="inline-flex rounded-xl border border-[#dcc295] bg-[#f5e8d4] p-0.5">
                    {WINDOWS.map(win => {
                      const active = windowFilter === win;
                      return (
                        <button
                          key={win}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setReasonFilter("all");
                            setWindowFilter(win);
                          }}
                          className={`min-h-[40px] rounded-lg px-3 py-1.5 font-mono text-xs font-medium transition ${
                            active
                              ? "bg-[#234a3a] text-[#fff4d9] shadow-sm"
                              : "text-[#5a3b2a] hover:bg-[#ecdabf]"
                          }`}
                        >
                          {win}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.12em] text-[#7c5640]">
                    Verdict
                  </span>
                  <div className="inline-flex flex-wrap rounded-xl border border-[#dcc295] bg-[#f5e8d4] p-0.5">
                    {VERDICT_FILTERS.map(v => {
                      const active = verdictFilter === v;
                      const label = v === "all" ? "All" : VERDICT_META[v].label;
                      return (
                        <button
                          key={v}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setVerdictFilter(v)}
                          className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                            active
                              ? "bg-[#234a3a] text-[#fff4d9] shadow-sm"
                              : "text-[#5a3b2a] hover:bg-[#ecdabf]"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="reason-code-filter" className="sr-only">
                  Filter by reason code
                </label>
                <select
                  id="reason-code-filter"
                  aria-label="Filter by reason code"
                  value={reasonFilter}
                  onChange={e => setReasonFilter(e.target.value)}
                  className="min-h-[44px] min-w-[180px] flex-1 rounded-xl border border-[#d6ba8b] bg-[#fffdf8] px-3 py-2 font-mono text-xs text-[#392014] sm:flex-none"
                >
                  <option value="all">All reason codes</option>
                  {state.data.reasonCodes.map(code => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void loadData({ silent: true })}
                  disabled={refreshing}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#d6ba8b] bg-[#f7ecda] px-4 py-2 text-xs font-semibold text-[#47291a] transition hover:bg-[#eedec4] disabled:opacity-60"
                >
                  {refreshing ? "Refreshing…" : "Refresh"}
                </button>
              </div>
            </section>

            {actionError && (
              <div
                role="alert"
                className="rounded-xl border border-[#b13d35]/40 bg-[#fdf0ee] px-4 py-3 text-sm text-[#8f2922]"
              >
                {actionError}
              </div>
            )}

            {/* Submission Stream */}
            <section aria-label="Submission stream" className="space-y-3.5">
              {state.data.events.length === 0 ? (
                <div
                  data-testid="admin-intake-empty"
                  className="rounded-2xl border border-dashed border-[#d6ba8b] bg-[#fff9ed] p-8 text-center"
                >
                  <p className="font-serif text-lg text-[#4b2d1d]">No submissions match these filters</p>
                  <p className="mt-1 text-sm text-[#7a5843]">
                    Try expanding the time window or clearing the verdict and reason code filters.
                  </p>
                </div>
              ) : (
                state.data.events.map(event => {
                  const meta = VERDICT_META[event.verdict];
                  const overrideMeta = event.override_verdict
                    ? OVERRIDE_LABELS[event.override_verdict]
                    : null;
                  const busy = pendingOverrideId === event.id;
                  const isCopied = copiedId === event.id;
                  return (
                    <article
                      key={event.id}
                      data-testid={`audit-event-${event.id}`}
                      className="rounded-2xl border border-[#dcc295] bg-[#fff9ed] p-4 shadow-sm sm:p-5"
                    >
                      {/* Top row: badges & timestamp */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${meta.badgeClass}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} aria-hidden="true" />
                            {event.verdict}
                          </span>
                          <span className="rounded-md border border-[#e3cda7] bg-[#f7ecda] px-2 py-0.5 font-mono text-xs text-[#4f301f]">
                            {event.reason_code}
                          </span>
                          {event.signals
                            .filter(signal => signal !== event.reason_code)
                            .map(signal => (
                              <span
                                key={signal}
                                className="rounded-md border border-[#e8d7b9] bg-[#fcf5e8] px-2 py-0.5 font-mono text-[11px] text-[#7a5640]"
                              >
                                +{signal}
                              </span>
                            ))}
                          {overrideMeta && (
                            <span
                              data-testid={`override-badge-${event.id}`}
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${overrideMeta.chipClass}`}
                            >
                              {overrideMeta.label}
                            </span>
                          )}
                        </div>
                        <time
                          dateTime={event.created_at}
                          title={event.created_at}
                          className="font-mono text-xs text-[#83604a]"
                        >
                          {formatRelativeTime(event.created_at)}
                        </time>
                      </div>

                      {/* Submitted text snippet */}
                      <div className="mt-3 rounded-xl border border-[#e6d2b1] bg-[#fffdf7] px-3.5 py-3 text-sm leading-relaxed text-[#2d180e] break-words">
                        {event.snippet || (
                          <span className="italic text-[#8f6e58]">(empty or non-text payload)</span>
                        )}
                      </div>

                      {/* Metadata row */}
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#73513d]">
                        <span className="font-mono">source: {event.source}</span>
                        {event.github_user && <span>user: @{event.github_user}</span>}
                        {event.ip_hash && (
                          <span className="font-mono" title="Salted SHA-256 hash">
                            ip: {event.ip_hash.slice(0, 10)}…
                          </span>
                        )}
                        {event.issue_number && (
                          <a
                            href={`${repoUrl}/issues/${event.issue_number}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-[#23523d] underline decoration-[#23523d]/40 underline-offset-2 hover:text-[#163829]"
                          >
                            GitHub Issue #{event.issue_number} ↗
                          </a>
                        )}
                      </div>

                      {/* One-click Maintainer Actions */}
                      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#ebd9bc] pt-3">
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={event.override_verdict === "approve_allow"}
                          onClick={() => void handleOverride(event.id, "approve_allow")}
                          className={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3.5 py-2 text-xs font-semibold transition disabled:opacity-60 ${
                            event.override_verdict === "approve_allow"
                              ? "border-[#2e6049] bg-[#2e6049] text-[#fff8ed]"
                              : "border-[#2e6049]/40 bg-[#edf5f0] text-[#1f4a37] hover:bg-[#dcebe2]"
                          }`}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={event.override_verdict === "confirm_block"}
                          onClick={() => void handleOverride(event.id, "confirm_block")}
                          className={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3.5 py-2 text-xs font-semibold transition disabled:opacity-60 ${
                            event.override_verdict === "confirm_block"
                              ? "border-[#b13d35] bg-[#b13d35] text-[#fff8ed]"
                              : "border-[#b13d35]/40 bg-[#fbefee] text-[#8f2922] hover:bg-[#f6dfdd]"
                          }`}
                        >
                          Confirm Block
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          aria-pressed={event.override_verdict === "mark_review"}
                          onClick={() => void handleOverride(event.id, "mark_review")}
                          className={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3.5 py-2 text-xs font-semibold transition disabled:opacity-60 ${
                            event.override_verdict === "mark_review"
                              ? "border-[#b4691e] bg-[#b4691e] text-[#fff8ed]"
                              : "border-[#c87923]/40 bg-[#fbf3e6] text-[#8c4e0e] hover:bg-[#f5e5cc]"
                          }`}
                        >
                          Mark Review
                        </button>
                        <button
                          type="button"
                          disabled={!isPromptPolicyEvalEligible(event)}
                          title={
                            isPromptPolicyEvalEligible(event)
                              ? "Copy eval fixture JSON for tests/fixtures/factory-evals/abuse-injection.json"
                              : "Throttled or metadata-only block — override first before exporting a prompt eval fixture"
                          }
                          onClick={() => void handleCopyFixture(event)}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#d6ba8b] bg-[#f7ecda] px-3.5 py-2 font-mono text-xs font-medium text-[#4a2b1c] transition hover:bg-[#eedec4] disabled:cursor-not-allowed disabled:opacity-50 sm:ml-auto"
                        >
                          {isCopied ? "Copied Eval Fixture JSON" : "Copy Eval Fixture JSON"}
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
              {state.data.hasMore && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    data-testid="load-more-audit-events"
                    disabled={loadingMore}
                    onClick={() =>
                      void loadData({ appendOffset: state.data.events.length })
                    }
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[#d6ba8b] bg-[#fff9ed] px-5 py-2.5 text-sm font-semibold text-[#4a2b1c] shadow-sm transition hover:bg-[#f5e8d4] disabled:opacity-60"
                  >
                    {loadingMore ? "Loading older submissions…" : "Load older submissions"}
                  </button>
                </div>
              )}
            </section>

            {lastCopiedJson && (
              <section
                aria-label="Last copied eval fixture JSON"
                data-testid="copied-fixture-preview"
                className="rounded-2xl border border-[#dcc295] bg-[#fff9ed] p-4 shadow-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-[#7c5640]">
                    Eval Fixture JSON (for tests/fixtures/factory-evals/abuse-injection.json)
                  </h2>
                  <button
                    type="button"
                    onClick={() => setLastCopiedJson(null)}
                    className="min-h-[36px] rounded-lg px-2.5 text-xs font-medium text-[#6b4836] hover:bg-[#f3e5ce]"
                  >
                    Dismiss
                  </button>
                </div>
                {lastCopiedTruncated && (
                  <p className="mt-1.5 text-xs text-[#8c4e0e]">
                    Note: audit snippets are capped at 500 characters; verify the triggering phrase before committing.
                  </p>
                )}
                <pre className="mt-2 overflow-x-auto rounded-xl border border-[#e3cda7] bg-[#2a1911] p-3 font-mono text-xs text-[#ffefd4]">
                  {lastCopiedJson}
                </pre>
              </section>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
