"use client";

import { useSyncExternalStore } from "react";
import type { RecentIdea } from "./ideas";

let selectedIdea: RecentIdea | null = null;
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

export function setSelectedIdea(idea: RecentIdea | null) {
  if (selectedIdea === idea) return;
  selectedIdea = idea;
  notify();
}

export function toggleSelectedIdea(idea: RecentIdea) {
  setSelectedIdea(selectedIdea?.number === idea.number ? null : idea);
}

export function useSelectedIdea() {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
