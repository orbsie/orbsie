"use client";

import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { useOrb } from "@/lib/store";
import type { OrbState } from "./shell-state";

/**
 * Renders part of the shell from its own store subscription, so that part
 * follows streamed changes without re-rendering the shell around it. The
 * selection is compared shallowly; return stable references in it.
 */
export function OrbSlice<T>({
  select,
  children,
}: {
  select: (state: OrbState) => T;
  children: (value: T) => ReactNode;
}) {
  return children(useOrb(useShallow(select)));
}
