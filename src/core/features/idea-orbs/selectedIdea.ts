"use client";

import { useSyncExternalStore } from "react";
import type { RecentIdea } from "./ideas";

interface Selection {
  idea: RecentIdea;
  ideas: RecentIdea[];
}

let selectedIdea: Selection | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getSnapshot() {
  return selectedIdea;
}

export function setSelectedIdea(selection: Selection | null) {
  if (selectedIdea === selection) return;
  selectedIdea = selection;
  notify();
}

export function toggleSelectedIdea(idea: RecentIdea, ideas: RecentIdea[]) {
  setSelectedIdea(selectedIdea?.idea.number === idea.number ? null : { idea, ideas });
}

export function useSelectedIdea() {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
