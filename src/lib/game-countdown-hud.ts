import { createStore } from "zustand/vanilla";
import type { GameProgramState } from "./game-program";

type DisplayCountdown = Readonly<{ name: string; seconds: number }>;
const NO_COUNTDOWNS: readonly DisplayCountdown[] = [];

type CountdownHudSnapshot = Readonly<{
  active: readonly DisplayCountdown[];
  lossCountdownName?: string;
}>;

export function createGameCountdownHud() {
  const store = createStore<CountdownHudSnapshot>(() => ({
    active: NO_COUNTDOWNS,
  }));
  return {
    ...store,
    update(state?: GameProgramState) {
      const active = state?.status === "playing" ? state.countdowns : undefined;
      const lossCountdownName =
        state?.status === "lost" ? state.lossCountdownName : undefined;
      const previous = store.getState();
      if (!active) {
        if (
          previous.active.length ||
          previous.lossCountdownName !== lossCountdownName
        )
          store.setState({ active: NO_COUNTDOWNS, lossCountdownName }, true);
        return;
      }

      // Publish only changes the player can see. The simulation itself still
      // advances timers every frame, including their start and expiry edges.
      const names = Object.keys(active);
      if (
        previous.lossCountdownName === undefined &&
        names.length === previous.active.length &&
        names.every(
          (name, index) =>
            previous.active[index].name === name &&
            previous.active[index].seconds === Math.ceil(active[name]),
        )
      )
        return;
      store.setState(
        {
          active: names.map((name) => ({
            name,
            seconds: Math.ceil(active[name]),
          })),
        },
        true,
      );
    },
  };
}

export type GameCountdownHudStore = ReturnType<typeof createGameCountdownHud>;
