export const ideaCategories = ["room", "interactable", "cozy", "social"] as const;

export interface Idea {
  prompt: string;
  authorName?: string;
  category?: typeof ideaCategories[number];
}

export type Receipt =
  | { mode: "prefill"; fallbackUrl: string }
  | { mode: "created"; number: number; issueUrl: string; queued: boolean; author: string; snippet: string; pulse?: string };
