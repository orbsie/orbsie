"use client";

import { useSyncExternalStore } from "react";

/**
 * An element one part of the shell renders and another part uses. It is kept
 * outside React state, so mounting or unmounting the element re-renders only
 * the part that uses it, not the whole editor shell.
 */
export type ElementSlot<T extends Element> = {
  get: () => T | null;
  /** Pass as the element's ref. */
  set: (element: T | null) => void;
  subscribe: (listener: () => void) => () => void;
};

export function createElementSlot<T extends Element>(): ElementSlot<T> {
  let value: T | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(element) {
      if (element === value) return;
      value = element;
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

const noElement = () => null;

/** The slot's current element. */
export function useElementSlot<T extends Element>(slot: ElementSlot<T>) {
  return useSyncExternalStore(slot.subscribe, slot.get, noElement);
}
