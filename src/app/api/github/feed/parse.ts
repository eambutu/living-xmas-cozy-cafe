import { repoUrl, type Change, type RoadmapItem, type WorldFeed } from "@/sdk/worldFeed";

function clean(value: unknown, limit: number) {
  return typeof value === "string"
    ? value.replace(/\p{Cf}/gu, "").replace(/\p{Cc}/gu, " ").replace(/\s+/g, " ").trim().slice(0, limit)
    : "";
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

// Screen public text before it reaches either the canvas or the menu. Fold
// look-alike letters from other scripts first so they cannot dodge the lists.
const confusables: Record<string, string> = {
  а: "a", в: "b", с: "c", ԁ: "d", е: "e", ё: "e", һ: "h", н: "h", і: "i", ї: "i", ј: "j", к: "k",
  м: "m", о: "o", р: "p", ԛ: "q", ѕ: "s", т: "t", у: "y", ү: "y", х: "x", ԝ: "w", ӏ: "l", Ӏ: "l",
  α: "a", β: "b", ε: "e", η: "n", ι: "i", κ: "k", μ: "u", ν: "v", ο: "o", ρ: "p", τ: "t", υ: "u",
  χ: "x", ω: "w", ı: "i", ł: "l", ø: "o", ß: "ss",
  Α: "a", Β: "b", Ε: "e", Ζ: "z", Η: "h", Ι: "i", Κ: "k", Μ: "m", Ν: "n", Ο: "o", Ρ: "p", Τ: "t", Υ: "y", Χ: "x",
};
const leet: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s" };
const fileExtensions = new Set(["css", "html", "js", "json", "jsx", "lock", "md", "mjs", "png", "sh", "sql", "svg", "toml", "ts", "tsx", "txt", "yaml", "yml"]);

const promotion = /https?:\/\/|www\.|discord\.gg\/|t\.me\/|\b(?:buy\s*now|promo\s*code|(?:buy|claim|free)\s*(?:bitcoin|btc|crypto|ethereum)|online\s*casino|limited\s*time\s*offer)\b/;
const domain = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.([a-z]{2,24})\b/g;
const adult = /nsfw|xxx|porn|only[^a-z\s]*fans|nude|hentai|adult content/;

function fold(text: string) {
  const latin = (value: string) => value.replace(/./gu, char => confusables[char] ?? char);
  return latin(latin(text.normalize("NFKD").replace(/\p{M}/gu, "")).toLowerCase());
}

function unsafe(text: string) {
  const folded = fold(text);
  for (const [, tld] of folded.matchAll(domain)) if (!fileExtensions.has(tld)) return true;
  const plain = folded.replace(/[0-9@$]/g, char => leet[char]);
  // Rejoin words spelled out letter by letter, such as "p.o.r.n".
  const spelled = plain.replace(/\b(\w)[\s._*~-]+(?=\w\b)/g, "$1");
  return [folded, plain, spelled].some(value => promotion.test(value) || adult.test(value));
}

// Only maintainers can apply these labels, so they mark a reviewed proposal.
const triagedLabel = (label: string) => label === "roadmap" || label.startsWith("area:");
const trustedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

function parse(row: Record<string, unknown>, kind: "pull" | "issues"): Change | null {
  const { number, state, user, updated_at } = row;
  const title = clean(row.title, 256);
  const author = (record(user) && clean(user.login, 64)) || "ghost";
  if (unsafe(title) || unsafe(author)) return null;
  if (!title || typeof number !== "number" || !Number.isSafeInteger(number) || number <= 0 ||
      (state !== "open" && state !== "closed") || typeof updated_at !== "string" || !Number.isFinite(Date.parse(updated_at))) {
    return null;
  }
  return {
    number, title, state, merged: kind === "pull" && state === "closed" && !!row.merged_at,
    author,
    updatedAt: new Date(updated_at).toISOString(),
    url: repoUrl + "/" + kind + "/" + number,
    labels: Array.isArray(row.labels)
      ? row.labels.map(label => clean(record(label) ? label.name : label, 50)).filter(Boolean)
      : [],
  };
}

export function parsePull(row: unknown): Change[] {
  const item = record(row) && parse(row, "pull");
  if (!item || !(item.merged || item.state === "open")) return [];
  // Anyone can open a PR on the public repo, so an open PR joins the feed only
  // once a collaborator wrote it or a maintainer triaged it, like issues.
  const trusted = typeof row.author_association === "string" && trustedAssociations.has(row.author_association);
  return item.merged || trusted || item.labels.some(label => triagedLabel(label.toLowerCase())) ? [item] : [];
}

const groups = new Map<string, RoadmapItem["area"]>([
  ["area:rooms", "Rooms"], ["area:social", "Social"],
  ["area:cozy-gameplay", "Cozy Gameplay"], ["area:infra-security", "Infra & Security"],
]);

const advertising = /\b(?:shop (?:our|now|today)|on sale (?:now|today)|percent off|discount code|order now|visit our store)\b/;

// Check the full visitor text before shortening it for the GitHub title.
export function unsafeVisitorText(text: string) {
  const folded = fold(text.replace(/\p{Cf}/gu, ""));
  const words = folded.replace(/[^\p{L}\p{N}]+/gu, " ");
  const spelled = words.replace(/\b(\w) (?=\w\b)/g, "$1");
  return [folded, words, spelled].some(value => unsafe(value) || advertising.test(value));
}

export function parseIssue(row: unknown): RoadmapItem[] {
  if (!record(row) || "pull_request" in row) return [];
  const item = parse(row, "issues");
  if (!item) return [];
  const labels = item.labels.map(label => label.toLowerCase());
  const area = labels.map(label => groups.get(label)).find(Boolean);
  if (!area && !labels.includes("roadmap")) {
    // Visitor text is never a source of dependencies or a shipped milestone.
    if (!labels.includes("intake") || item.state !== "open") return [];
    if (unsafeVisitorText(item.title)) return [];
    return [{ ...item, area: "AI Triage", status: "intake", dependsOn: [] }];
  }
  if (item.state === "closed" && (row.state_reason === "not_planned" || row.state_reason === "duplicate")) return [];
  const status = item.state === "closed" ? "Shipped" : labels.includes("status:in-progress") ? "In Progress" : "Queued";
  const dependencies = new Set<number>();
  if (typeof row.body === "string") {
    const listMarker = /^(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s+)?/i;
    const dependencyLine = /^depends on\s*:?\s*(#\d+(?:\s*,\s*#\d+)*)\s*\.?$/i;
    for (const line of row.body.split(/\r\n?|\n/)) {
      const match = line.trim().replace(listMarker, "").match(dependencyLine);
      if (!match) continue;
      for (const id of match[1].match(/\d+/g) ?? []) {
        const n = Number(id);
        if (Number.isSafeInteger(n) && n > 0 && n !== item.number) dependencies.add(n);
      }
    }
  }
  return [{ ...item, area: area ?? "Other", status, dependsOn: Array.from(dependencies) }];
}

export function parseHealth(row: unknown): WorldFeed["health"] {
  if (!record(row) || row.title !== "Factory health" || row.state !== "open" || "pull_request" in row ||
      !record(row.user) || row.user.login !== "github-actions[bot]" || typeof row.body !== "string") return;
  const json = row.body.match(/<!-- factory-health:start -->\s*```json\s+([\s\S]*?)```\s*<!-- factory-health:end -->/)?.[1];
  if (!json) return;
  const valid = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 1e7;
  try {
    const data = JSON.parse(json);
    const age = Date.now() - Date.parse(data.generatedAt);
    if (!(age >= 0 && age <= 3_600_000)) return;
    const short = data.windows["2h"];
    const queueMinutes = short.queueMinutes.p50;
    const mergesPerHour = short.mergesPerHour;
    const redMinutes = data.main.redMinutes;
    if (valid(mergesPerHour) && (queueMinutes === null || valid(queueMinutes)) && (redMinutes === null || valid(redMinutes))) {
      return { queueMinutes, mergesPerHour, redMinutes };
    }
  } catch {
    return;
  }
}
