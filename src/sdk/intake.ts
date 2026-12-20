export const ideaCategories = ["room", "interactable", "cozy", "social"] as const;

export interface Idea {
  prompt: string;
  authorName?: string;
  category?: typeof ideaCategories[number];
}

export type Receipt =
  | { mode: "prefill"; fallbackUrl: string }
  | { mode: "created"; number: number; issueUrl: string; queued: boolean; author: string; snippet: string; pulse?: string };

export async function submitIdea(idea: Idea): Promise<Receipt> {
  const response = await fetch("/api/github/intake", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(idea),
    signal: AbortSignal.timeout(12_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
