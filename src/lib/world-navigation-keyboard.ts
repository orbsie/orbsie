import type {
  WorldNavigationCommand,
  WorldNavigationState,
} from "./world-navigation";

/** One Shift+arrow press or Rotate button press turns the view this much. */
export const KEYBOARD_TURN_RADIANS = Math.PI / 12;
/** One arrow press pans this share of the camera distance. */
export const KEYBOARD_PAN_SHARE = 0.12;
/** Zoom factors of + and -, the same steps as the zoom buttons. */
export const KEYBOARD_ZOOM_IN = 0.8;
export const KEYBOARD_ZOOM_OUT = 1.25;

/**
 * The keys the focused world answers, for aria-keyshortcuts, which spells
 * the plus key "Plus".
 */
export const WORLD_NAVIGATION_KEY_SHORTCUTS =
  "ArrowUp ArrowDown ArrowLeft ArrowRight Shift+ArrowLeft Shift+ArrowRight Plus -";

export type WorldNavigationKey = Pick<
  KeyboardEvent,
  "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey"
>;

/** Turn the view by whole keyboard steps from `heading`. */
export function worldNavigationTurn(
  heading: number,
  steps: number,
): WorldNavigationCommand {
  return {
    type: "rotate_to_heading",
    heading: heading + steps * KEYBOARD_TURN_RADIANS,
  };
}

/**
 * The editor camera command for a key pressed while the world has focus, or
 * undefined for keys it leaves alone. Arrows pan along the ground relative to
 * the view (Up moves it away from the camera), Shift+Left and Shift+Right
 * turn it as dragging left and right does, and + and - zoom.
 */
export function worldNavigationKeyCommand(
  key: WorldNavigationKey,
  navigation: Pick<WorldNavigationState, "heading" | "distance">,
): WorldNavigationCommand | undefined {
  if (key.altKey || key.ctrlKey || key.metaKey) return undefined;
  if (key.key === "+" || key.key === "=")
    return { type: "zoom", factor: KEYBOARD_ZOOM_IN };
  if (key.key === "-" || key.key === "_")
    return { type: "zoom", factor: KEYBOARD_ZOOM_OUT };
  const { heading, distance } = navigation;
  if (!Number.isFinite(heading) || !Number.isFinite(distance))
    return undefined;
  if (key.shiftKey) {
    if (key.key === "ArrowLeft") return worldNavigationTurn(heading, -1);
    if (key.key === "ArrowRight") return worldNavigationTurn(heading, 1);
    return undefined;
  }
  const step = distance * KEYBOARD_PAN_SHARE;
  const sin = Math.sin(heading) * step;
  const cos = Math.cos(heading) * step;
  // Ground axes of the camera (src/lib/world-navigation.ts frameAxes):
  // right is (cos, -sin) and forward is (-sin, -cos) in x and z.
  switch (key.key) {
    case "ArrowUp":
      return { type: "pan", delta: [-sin, -cos] };
    case "ArrowDown":
      return { type: "pan", delta: [sin, cos] };
    case "ArrowRight":
      return { type: "pan", delta: [cos, -sin] };
    case "ArrowLeft":
      return { type: "pan", delta: [-cos, sin] };
    default:
      return undefined;
  }
}
