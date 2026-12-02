import { createStore } from "zustand/vanilla";
import type { GameProgramState } from "./game-program";

type DisplayCountdown = Readonly<{ name: string; seconds: number }>;
const NO_COUNTDOWNS: readonly DisplayCountdown[] = [];

export function createGameCountdownHud() {
  const store = createStore(() => NO_COUNTDOWNS);
  return {
    ...store,
    update(state?: GameProgramState) {
      const active = state?.status === "playing" ? state.countdowns : undefined;
      const previous = store.getState();
      if (!active) {
        if (previous.length) store.setState(NO_COUNTDOWNS, true);
        return;
      }

      // Publish only changes the player can see. The simulation itself still
      // advances timers every frame, including their start and expiry edges.
      const names = Object.keys(active);
      if (
        names.length === previous.length &&
        names.every(
          (name, index) =>
            previous[index].name === name &&
            previous[index].seconds === Math.ceil(active[name]),
        )
      )
        return;
      store.setState(
        names.map((name) => ({ name, seconds: Math.ceil(active[name]) })),
        true,
      );
    },
  };
}

export type GameCountdownHudStore = ReturnType<typeof createGameCountdownHud>;
