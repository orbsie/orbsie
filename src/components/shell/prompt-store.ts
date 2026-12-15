"use client";

import { useSyncExternalStore, type ReactNode } from "react";

export type PromptUpdate = string | ((previous: string) => string);

/**
 * The composer's draft, kept outside React state so typing re-renders only
 * the components that show it, not the whole editor shell.
 */
export type PromptStore = {
  get: () => string;
  set: (next: PromptUpdate) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createPromptStore(initial = ""): PromptStore {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const resolved = typeof next === "function" ? next(value) : next;
      if (resolved === value) return;
      value = resolved;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Re-renders only when the selected view of the draft changes. The selector
 * must return a primitive or an otherwise stable value.
 */
export function usePromptSelector<T>(
  store: PromptStore,
  select: (prompt: string) => T,
): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.get()),
    () => select(""),
  );
}

const promptHasText = (prompt: string) => prompt.trim().length > 0;

/** Renders its children with whether the draft has any text. */
export function PromptHasText({
  store,
  children,
}: {
  store: PromptStore;
  children: (hasText: boolean) => ReactNode;
}) {
  return children(usePromptSelector(store, promptHasText));
}

const wholePrompt = (prompt: string) => prompt;

/** Renders its children with the current draft. */
export function PromptText({
  store,
  children,
}: {
  store: PromptStore;
  children: (prompt: string) => ReactNode;
}) {
  return children(usePromptSelector(store, wholePrompt));
}
