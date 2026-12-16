import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import {
  applyWorldNavigationCommand,
  createWorldNavigationState,
  worldNavigationCameraPose,
  type WorldNavigationState,
} from "../src/lib/world-navigation";
import {
  KEYBOARD_PAN_SHARE,
  KEYBOARD_TURN_RADIANS,
  worldNavigationKeyCommand,
  worldNavigationTurn,
} from "../src/lib/world-navigation-keyboard";

const key = (name: string, shiftKey = false) => ({
  key: name,
  shiftKey,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
});

/** Screen position of a world point for the camera this state shows. */
function screen(state: WorldNavigationState, point: Vector3) {
  const pose = worldNavigationCameraPose(state);
  const camera = new PerspectiveCamera(43, 1.5);
  camera.position.set(...pose.position);
  camera.lookAt(new Vector3(...pose.target));
  camera.updateMatrixWorld();
  return point.clone().project(camera);
}

function press(state: WorldNavigationState, name: string, shift = false) {
  const command = worldNavigationKeyCommand(key(name, shift), state);
  expect(command).toBeDefined();
  return applyWorldNavigationCommand(state, command!);
}

describe("keyboard navigation of the editor camera", () => {
  const headings = [0, Math.PI / 3, Math.PI, (5 * Math.PI) / 4];

  it.each(headings)(
    "pans the view the way each arrow points at heading %s",
    (heading) => {
      const start = createWorldNavigationState({
        target: [2, 0, -3],
        heading,
        distance: 20,
      });
      // A point at the target moves opposite to the view on screen.
      const anchor = new Vector3(...start.target);
      const before = screen(start, anchor);
      const right = screen(press(start, "ArrowRight"), anchor);
      expect(right.x).toBeLessThan(before.x - 0.05);
      expect(Math.abs(right.y - before.y)).toBeLessThan(1e-6);
      const left = screen(press(start, "ArrowLeft"), anchor);
      expect(left.x).toBeGreaterThan(before.x + 0.05);
      const up = screen(press(start, "ArrowUp"), anchor);
      expect(up.y).toBeLessThan(before.y - 0.05);
      expect(Math.abs(up.x - before.x)).toBeLessThan(1e-6);
      const down = screen(press(start, "ArrowDown"), anchor);
      expect(down.y).toBeGreaterThan(before.y + 0.05);
    },
  );

  it("pans a share of the camera distance along the ground", () => {
    const start = createWorldNavigationState({ distance: 30, heading: 1 });
    const moved = press(start, "ArrowUp");
    const step = Math.hypot(
      moved.target[0] - start.target[0],
      moved.target[2] - start.target[2],
    );
    expect(step).toBeCloseTo(30 * KEYBOARD_PAN_SHARE, 6);
    expect(moved.target[1]).toBe(start.target[1]);
    expect(moved.heading).toBe(start.heading);
    expect(moved.distance).toBe(start.distance);
  });

  it("turns 15 degrees per Shift+arrow, as dragging the same way does", () => {
    let state = createWorldNavigationState({ distance: 20 });
    for (let step = 0; step < 4; step++)
      state = press(state, "ArrowRight", true);
    expect((state.heading * 180) / Math.PI).toBeCloseTo(60, 6);
    state = press(state, "ArrowLeft", true);
    expect((state.heading * 180) / Math.PI).toBeCloseTo(45, 6);
    // Turning left from north wraps to the far side of the compass.
    const west = press(createWorldNavigationState(), "ArrowLeft", true);
    expect((west.heading * 180) / Math.PI).toBeCloseTo(345, 6);
    expect(worldNavigationTurn(0, 1)).toEqual({
      type: "rotate_to_heading",
      heading: KEYBOARD_TURN_RADIANS,
    });
  });

  it("zooms with + and - in the zoom buttons' steps", () => {
    const start = createWorldNavigationState({ distance: 20 });
    expect(press(start, "+").distance).toBeCloseTo(16, 6);
    expect(press(start, "=").distance).toBeCloseTo(16, 6);
    expect(press(start, "-").distance).toBeCloseTo(25, 6);
  });

  it("leaves other keys and shortcut chords to the page", () => {
    const state = createWorldNavigationState();
    for (const name of ["a", "n", "Enter", " ", "Tab", "Escape"])
      expect(worldNavigationKeyCommand(key(name), state)).toBeUndefined();
    expect(
      worldNavigationKeyCommand(key("ArrowUp", true), state),
    ).toBeUndefined();
    for (const modifier of ["altKey", "ctrlKey", "metaKey"] as const)
      expect(
        worldNavigationKeyCommand(
          { ...key("ArrowLeft"), [modifier]: true },
          state,
        ),
      ).toBeUndefined();
  });
});
