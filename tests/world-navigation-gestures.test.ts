import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from "three";
import {
  applyWorldNavigationCommand,
  createWorldNavigationState,
  worldNavigationCameraPose,
  type WorldNavigationCommand,
  type WorldNavigationState,
} from "../src/lib/world-navigation";
import {
  WorldNavigationGestureController,
  type NavigationViewport,
} from "../src/lib/world-navigation-gestures";

const viewport: NavigationViewport = {
  width: 1000,
  height: 1000,
  verticalFovRadians: Math.PI / 2,
  distance: 100,
  heading: 0,
};

describe("world navigation gesture recognizer", () => {
  it("maps background mouse drag into heading-aware horizontal ground pan", () => {
    const north = new WorldNavigationGestureController();
    north.pointerDown({
      pointerId: 1,
      pointerType: "mouse",
      button: "primary",
      x: 100,
      y: 100,
    });
    const northDrag = north.pointerMove(
      { pointerId: 1, x: 110, y: 110 },
      viewport,
    );
    expect(northDrag.commands[0]?.type).toBe("pan");
    if (northDrag.commands[0]?.type === "pan") {
      expect(northDrag.commands[0].delta[0]).toBeCloseTo(-2);
      expect(northDrag.commands[0].delta[1]).toBeCloseTo(-4);
    }
    expect(northDrag.handled).toBe(true);

    const east = new WorldNavigationGestureController();
    east.pointerDown({
      pointerId: 2,
      pointerType: "mouse",
      button: "primary",
      x: 100,
      y: 100,
    });
    const eastDrag = east.pointerMove(
      { pointerId: 2, x: 110, y: 110 },
      { ...viewport, heading: Math.PI / 2 },
    );
    expect(eastDrag.commands[0]?.type).toBe("pan");
    if (eastDrag.commands[0]?.type === "pan") {
      expect(eastDrag.commands[0].delta[0]).toBeCloseTo(4);
      expect(eastDrag.commands[0].delta[1]).toBeCloseTo(2);
    }
  });

  it("pans with one-finger background touch drag and suppresses its click", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 7,
      pointerType: "touch",
      x: 20,
      y: 30,
    });
    expect(
      gestures.pointerMove({ pointerId: 7, x: 22, y: 32 }, viewport),
    ).toEqual({ commands: [], handled: false, suppressClick: false });
    const drag = gestures.pointerMove({ pointerId: 7, x: 30, y: 40 }, viewport);
    expect(drag.commands).toHaveLength(1);
    expect(drag.suppressClick).toBe(true);
    expect(gestures.pointerUp(7).suppressClick).toBe(true);
    expect(gestures.consumeClickSuppression(7)).toBe(true);
    expect(gestures.consumeClickSuppression(7)).toBe(false);
  });

  it("rotates with secondary mouse drag and normalizes heading", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 4,
      pointerType: "mouse",
      button: "secondary",
      x: 900,
      y: 10,
    });
    const rotated = gestures.pointerMove(
      { pointerId: 4, x: 1100, y: 10 },
      { ...viewport, heading: (Math.PI * 7) / 4 },
    );
    expect(rotated.commands).toEqual([
      { type: "rotate_to_heading", heading: (Math.PI * 3) / 20 },
    ]);
    expect(rotated.suppressClick).toBe(true);
  });

  it("accumulates rapid rotation moves from the latest committed heading", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 12,
      pointerType: "mouse",
      button: "secondary",
      x: 100,
      y: 100,
    });

    let heading = 0;
    const headings: number[] = [];
    for (const x of [110, 120]) {
      const moved = gestures.pointerMove(
        { pointerId: 12, x, y: 100 },
        { ...viewport, heading },
      );
      const command = moved.commands[0];
      expect(command?.type).toBe("rotate_to_heading");
      if (command?.type !== "rotate_to_heading") return;
      heading = command.heading;
      headings.push(heading);
    }

    expect(headings[0]).toBeCloseTo((Math.PI * 2 * 10) / viewport.width);
    expect(headings[1]).toBeCloseTo((Math.PI * 2 * 20) / viewport.width);
  });

  it("zooms with two-finger pinch and suppresses clicks for both pointers", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 10,
      pointerType: "touch",
      x: 100,
      y: 100,
    });
    gestures.pointerDown({
      pointerId: 11,
      pointerType: "touch",
      x: 200,
      y: 100,
    });

    const pinch = gestures.pointerMove(
      { pointerId: 11, x: 250, y: 100 },
      viewport,
    );
    expect(pinch.commands).toMatchObject([
      { type: "transform_view", factor: 2 / 3, rotation: 0 },
    ]);
    expect(pinch.suppressClick).toBe(true);
    expect(gestures.pointerUp(10)).toMatchObject({
      handled: true,
      suppressClick: true,
    });
    expect(gestures.pointerUp(11)).toMatchObject({
      handled: true,
      suppressClick: true,
    });
    expect(gestures.consumeClickSuppression(10)).toBe(true);
    expect(gestures.consumeClickSuppression(11)).toBe(true);
  });

  it("holds a small twist in the dead zone without zooming and uses the canvas origin", () => {
    // Replaces the former immediate 5.7 degree rotation: a pinch wobbles by
    // several degrees, so a twist rotates only once it leaves the dead zone.
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 12,
      pointerType: "touch",
      x: 600,
      y: 550,
    });
    gestures.pointerDown({
      pointerId: 11,
      pointerType: "touch",
      x: 500,
      y: 555,
    });
    const twist = gestures.pointerMove(
      { pointerId: 11, x: 500, y: 545 },
      { ...viewport, left: 50, top: 50 },
    );
    const command = twist.commands[0];
    expect(command?.type).toBe("transform_view");
    if (command?.type !== "transform_view") return;
    expect(command.factor).toBe(1);
    expect(command.rotation).toBe(0);
    expect(command.from[0]).toBe(0);
    expect(command.from[1]).toBeCloseTo(-0.005);
    expect(command.to[0]).toBe(0);
    expect(command.to[1]).toBeCloseTo(0.005);
    expect(twist.suppressClick).toBe(true);
    expect(gestures.pointerUp(11).suppressClick).toBe(true);
    expect(
      gestures.pointerMove({ pointerId: 12, x: 602, y: 550 }, viewport)
        .commands,
    ).toEqual([]);
  });

  it("keeps heading at north through a pinch with up to 10 degrees of wobble", () => {
    const gestures = new WorldNavigationGestureController();
    let state = createWorldNavigationState({ distance: 40 });
    const center = { x: 500, y: 500 };
    const finger = (radius: number, angle: number, sign: 1 | -1) => ({
      x: center.x + sign * radius * Math.cos(angle),
      y: center.y + sign * radius * Math.sin(angle),
    });
    gestures.pointerDown({
      pointerId: 1,
      pointerType: "touch",
      ...finger(60, 0, -1),
    });
    gestures.pointerDown({
      pointerId: 2,
      pointerType: "touch",
      ...finger(60, 0, 1),
    });
    for (let step = 1; step <= 40; step++) {
      const radius = 60 + step * 5;
      // Natural wobble of about +-6 degrees on top of a slow 4 degree drift,
      // staying within 10 degrees of the starting axis.
      const angle =
        ((6 * Math.sin(step * 0.9) + (4 * step) / 40) * Math.PI) / 180;
      for (const [pointerId, sign] of [
        [1, -1],
        [2, 1],
      ] as const) {
        const moved = gestures.pointerMove(
          { pointerId, ...finger(radius, angle, sign) },
          { ...viewport, heading: state.heading, distance: state.distance },
        );
        for (const command of moved.commands)
          state = applyWorldNavigationCommand(state, command);
      }
    }
    expect(state.heading).toBe(0);
    expect(state.distance).toBeLessThan(40 / 3);
    expect(gestures.pointerUp(1).commands).toEqual([]);
  });

  it("rotates a deliberate 30 degree twist by about 15 degrees without a jump", () => {
    const gestures = new WorldNavigationGestureController();
    let state = createWorldNavigationState();
    const finger = (angle: number, sign: 1 | -1) => ({
      x: 500 + sign * 120 * Math.cos(angle),
      y: 500 + sign * 120 * Math.sin(angle),
    });
    gestures.pointerDown({
      pointerId: 1,
      pointerType: "touch",
      ...finger(0, -1),
    });
    gestures.pointerDown({
      pointerId: 2,
      pointerType: "touch",
      ...finger(0, 1),
    });
    const rotations: number[] = [];
    for (let degrees = 2; degrees <= 30; degrees += 2) {
      const angle = (degrees * Math.PI) / 180;
      for (const [pointerId, sign] of [
        [1, -1],
        [2, 1],
      ] as const) {
        const moved = gestures.pointerMove(
          { pointerId, ...finger(angle, sign) },
          { ...viewport, heading: state.heading, distance: state.distance },
        );
        for (const command of moved.commands) {
          if (command.type === "transform_view")
            rotations.push(command.rotation);
          state = applyWorldNavigationCommand(state, command);
        }
      }
    }
    const turned = (state.heading * 180) / Math.PI;
    expect(turned).toBeGreaterThan(13);
    expect(turned).toBeLessThan(17);
    // No single step applies the dead zone at once.
    expect(
      Math.max(...rotations.map((rotation) => Math.abs(rotation))),
    ).toBeLessThan((2.5 * Math.PI) / 180);
  });

  it("snaps a rotation released within 5 degrees of north", () => {
    const mouse = new WorldNavigationGestureController();
    mouse.pointerDown({
      pointerId: 3,
      pointerType: "mouse",
      button: "secondary",
      x: 500,
      y: 500,
    });
    const nearNorth = mouse.pointerMove(
      { pointerId: 3, x: 490, y: 500 },
      { ...viewport, heading: 0.02 },
    );
    expect(nearNorth.commands[0]?.type).toBe("rotate_to_heading");
    expect(mouse.pointerUp(3).commands).toEqual([{ type: "north_reset" }]);

    mouse.pointerDown({
      pointerId: 4,
      pointerType: "mouse",
      button: "secondary",
      x: 500,
      y: 500,
    });
    mouse.pointerMove({ pointerId: 4, x: 540, y: 500 }, viewport);
    expect(mouse.pointerUp(4).commands).toEqual([]);
    mouse.pointerDown({
      pointerId: 5,
      pointerType: "mouse",
      button: "secondary",
      x: 500,
      y: 500,
    });
    mouse.pointerMove({ pointerId: 5, x: 540, y: 500 }, viewport);
    expect(mouse.pointerCancel(5).commands).toEqual([]);
  });

  it("rebases finger pairs that cross at very small separation", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 10,
      pointerType: "touch",
      x: 500,
      y: 500,
    });
    gestures.pointerDown({
      pointerId: 11,
      pointerType: "touch",
      x: 530,
      y: 500,
    });
    const move = (x: number) =>
      gestures.pointerMove({ pointerId: 11, x, y: 500 }, viewport).commands;
    expect(move(520)).toMatchObject([{ type: "transform_view", factor: 1.5 }]);
    expect(move(504)).toEqual([]);
    expect(move(482)).toEqual([]);
    expect(move(476)).toMatchObject([
      { type: "transform_view", factor: 0.75, rotation: 0 },
    ]);
  });

  it("zooms from wheel delta and rejects invalid wheel or projection values", () => {
    const gestures = new WorldNavigationGestureController();
    const zoomIn = gestures.wheel({ deltaY: -100 }, viewport);
    expect(zoomIn.handled).toBe(true);
    expect(zoomIn.commands[0]).toMatchObject({ type: "zoom" });
    if (zoomIn.commands[0]?.type === "zoom")
      expect(zoomIn.commands[0].factor).toBeLessThan(1);

    expect(gestures.wheel({ deltaY: Number.NaN }, viewport).commands).toEqual(
      [],
    );
    expect(
      gestures.wheel({ deltaY: 100 }, { ...viewport, height: 0 }).commands,
    ).toEqual([]);
  });

  it("leaves object-hit starts to object interaction without consuming clicks", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 5,
      pointerType: "mouse",
      button: "primary",
      x: 100,
      y: 100,
      objectHit: true,
    });
    expect(
      gestures.pointerMove({ pointerId: 5, x: 300, y: 300 }, viewport),
    ).toEqual({ commands: [], handled: false, suppressClick: false });
    expect(gestures.pointerUp(5).suppressClick).toBe(false);
    expect(gestures.consumeClickSuppression(5)).toBe(false);

    gestures.pointerDown({
      pointerId: 7,
      pointerType: "touch",
      x: 200,
      y: 100,
      objectHit: true,
    });
    expect(
      gestures.pointerMove({ pointerId: 7, x: 250, y: 100 }, viewport),
    ).toEqual({ commands: [], handled: false, suppressClick: false });
    expect(gestures.pointerUp(7).suppressClick).toBe(false);
  });

  it("can navigate with two fingers starting on scene objects", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 6,
      pointerType: "touch",
      x: 100,
      y: 100,
      objectHit: true,
    });
    gestures.pointerDown({
      pointerId: 7,
      pointerType: "touch",
      x: 200,
      y: 100,
      objectHit: true,
    });
    expect(
      gestures.pointerMove({ pointerId: 7, x: 250, y: 100 }, viewport),
    ).toMatchObject({
      commands: [{ type: "transform_view", factor: 2 / 3 }],
      suppressClick: true,
    });
  });

  it("keeps pinch, mouse drag, and cleanup isolated by pointer ID", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 10,
      pointerType: "touch",
      x: 100,
      y: 100,
    });
    gestures.pointerDown({
      pointerId: 11,
      pointerType: "touch",
      x: 200,
      y: 100,
    });
    gestures.pointerDown({
      pointerId: 2,
      pointerType: "mouse",
      button: "primary",
      x: 10,
      y: 10,
    });

    expect(
      gestures.pointerMove({ pointerId: 99, x: 500, y: 500 }, viewport),
    ).toEqual({ commands: [], handled: false, suppressClick: false });
    expect(
      gestures.pointerMove({ pointerId: 2, x: 20, y: 10 }, viewport).commands,
    ).toHaveLength(1);
    gestures.pointerUp(2);
    expect(
      gestures.pointerMove({ pointerId: 11, x: 250, y: 100 }, viewport)
        .commands,
    ).toMatchObject([{ type: "transform_view", factor: 2 / 3 }]);

    gestures.pointerCancel(2);
    expect(
      gestures.pointerMove({ pointerId: 11, x: 300, y: 100 }, viewport)
        .commands,
    ).toMatchObject([{ type: "transform_view", factor: 150 / 200 }]);
  });

  it("clears cancelled or blurred pointers and suppression state", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 1,
      pointerType: "mouse",
      button: "primary",
      x: 0,
      y: 0,
    });
    gestures.pointerMove({ pointerId: 1, x: 10, y: 0 }, viewport);
    expect(gestures.pointerCancel(1).handled).toBe(true);
    expect(gestures.consumeClickSuppression(1)).toBe(false);
    expect(gestures.pointerUp(1)).toEqual({
      commands: [],
      handled: false,
      suppressClick: false,
    });

    gestures.pointerDown({
      pointerId: 3,
      pointerType: "mouse",
      button: "primary",
      x: 0,
      y: 0,
    });
    gestures.pointerMove({ pointerId: 3, x: 10, y: 0 }, viewport);
    gestures.blur();
    expect(gestures.consumeClickSuppression(3)).toBe(false);
    expect(gestures.pointerUp(3).handled).toBe(false);

    gestures.pointerDown({
      pointerId: 4,
      pointerType: "mouse",
      button: "primary",
      x: 0,
      y: 0,
    });
    gestures.pointerMove({ pointerId: 4, x: 10, y: 0 }, viewport);
    gestures.reset();
    expect(gestures.consumeClickSuppression(4)).toBe(false);
    expect(gestures.pointerUp(4).handled).toBe(false);
  });

  it("ignores non-finite positions and degenerates without emitting commands", () => {
    const gestures = new WorldNavigationGestureController();
    gestures.pointerDown({
      pointerId: 1,
      pointerType: "mouse",
      button: "primary",
      x: 0,
      y: 0,
    });
    expect(
      gestures.pointerMove(
        { pointerId: 1, x: 100, y: 100 },
        { ...viewport, verticalFovRadians: Math.PI },
      ).commands,
    ).toEqual([]);
    expect(
      gestures.pointerMove(
        { pointerId: 1, x: Number.POSITIVE_INFINITY, y: 0 },
        viewport,
      ),
    ).toEqual({ commands: [], handled: false, suppressClick: false });
    const pan = gestures.pointerMove({ pointerId: 1, x: 10, y: 10 }, viewport);
    expect(pan.commands[0]?.type).toBe("pan");
    if (pan.commands[0]?.type === "pan") {
      expect(pan.commands[0].delta[0]).toBeCloseTo(-2);
      expect(pan.commands[0].delta[1]).toBeCloseTo(-4);
    }

    const overflow = new WorldNavigationGestureController();
    overflow.pointerDown({
      pointerId: 2,
      pointerType: "mouse",
      button: "primary",
      x: 1e308,
      y: 0,
    });
    expect(
      overflow.pointerMove({ pointerId: 2, x: -1e308, y: 0 }, viewport),
    ).toEqual({ commands: [], handled: false, suppressClick: false });
  });

  describe("ground stays under the pointer", () => {
    const fovDegrees = 43;
    const size = { width: 1280, height: 800 };
    const ground = new Plane(new Vector3(0, 1, 0), 0);
    const groundPoint = (state: WorldNavigationState, x: number, y: number) => {
      const pose = worldNavigationCameraPose(state);
      const camera = new PerspectiveCamera(
        fovDegrees,
        size.width / size.height,
        0.1,
        1e7,
      );
      camera.position.set(...pose.position);
      camera.lookAt(...pose.target);
      camera.updateMatrixWorld();
      const raycaster = new Raycaster();
      raycaster.setFromCamera(
        new Vector2((x / size.width) * 2 - 1, 1 - (y / size.height) * 2),
        camera,
      );
      return raycaster.ray.intersectPlane(ground, new Vector3());
    };
    const viewportFor = (state: WorldNavigationState): NavigationViewport => ({
      ...size,
      verticalFovRadians: (fovDegrees * Math.PI) / 180,
      distance: state.distance,
      heading: state.heading,
      elevation: state.elevation,
      targetHeight: state.target[1],
    });
    const apply = (
      state: WorldNavigationState,
      commands: readonly WorldNavigationCommand[],
    ) =>
      commands.reduce(
        (next, command) => applyWorldNavigationCommand(next, command),
        state,
      );

    for (const elevationDegrees of [24, 30, 45])
      for (const [row, startY] of [
        ["top", 140],
        ["middle", 400],
        ["bottom", 700],
      ] as const)
        for (const pointerType of ["mouse", "touch"] as const)
          it(`holds a ${row}-row ${pointerType} drag at ${elevationDegrees} degrees within 5 cm`, () => {
            let state = createWorldNavigationState({
              target: [12, 1.5, -40],
              distance: 36,
              heading: 0.7,
              elevation: (elevationDegrees * Math.PI) / 180,
            });
            const gestures = new WorldNavigationGestureController();
            const start = { x: 380, y: startY };
            // A 100 px diagonal drag toward the lower right, in 10 moves.
            const end = { x: start.x + 60, y: start.y + 80 };
            const grabbed = groundPoint(state, start.x, start.y);
            expect(grabbed).not.toBeNull();
            gestures.pointerDown({
              pointerId: 1,
              pointerType,
              button: "primary",
              ...start,
            });
            for (let step = 1; step <= 10; step++) {
              const moved = gestures.pointerMove(
                {
                  pointerId: 1,
                  x: start.x + ((end.x - start.x) * step) / 10,
                  y: start.y + ((end.y - start.y) * step) / 10,
                },
                viewportFor(state),
              );
              state = apply(state, moved.commands);
            }
            const under = groundPoint(state, end.x, end.y);
            expect(under).not.toBeNull();
            expect(under!.distanceTo(grabbed!)).toBeLessThan(0.05);
          });

    it("zooms the wheel about a corner cursor, keeping its ground point fixed", () => {
      const gestures = new WorldNavigationGestureController();
      let state = createWorldNavigationState({
        target: [-6, 0, 9],
        distance: 30,
        heading: 2.1,
      });
      const cursor = { x: 60, y: 760 };
      const before = groundPoint(state, cursor.x, cursor.y);
      for (const deltaY of [-120, -120, 240, -53]) {
        const result = gestures.wheel(
          { deltaY, ...cursor },
          viewportFor(state),
        );
        expect(result.commands[0]?.type).toBe("transform_view");
        state = apply(state, result.commands);
      }
      expect(state.distance).not.toBeCloseTo(30);
      const after = groundPoint(state, cursor.x, cursor.y);
      expect(after!.distanceTo(before!)).toBeLessThan(1e-6);
    });

    it("gives trackpad pinch (ctrl wheel) a finger-matched higher gain", () => {
      const gestures = new WorldNavigationGestureController();
      const state = createWorldNavigationState({ distance: 30 });
      const wheel = gestures.wheel(
        { deltaY: -10, x: 640, y: 400 },
        viewportFor(state),
      ).commands[0];
      const pinch = gestures.wheel(
        { deltaY: -10, x: 640, y: 400, ctrlKey: true },
        viewportFor(state),
      ).commands[0];
      expect(wheel?.type).toBe("transform_view");
      expect(pinch?.type).toBe("transform_view");
      if (wheel?.type !== "transform_view" || pinch?.type !== "transform_view")
        return;
      expect(pinch.factor).toBeCloseTo(Math.exp(-0.1));
      expect(Math.log(pinch.factor) / Math.log(wheel.factor)).toBeGreaterThan(
        5,
      );
    });

    it("zooms a Ctrl-held mouse wheel notch like a plain notch", () => {
      const gestures = new WorldNavigationGestureController();
      const state = createWorldNavigationState({ distance: 30 });
      for (const deltaY of [100, -100, 120, -360]) {
        const plain = gestures.wheel(
          { deltaY, x: 640, y: 400 },
          viewportFor(state),
        ).commands[0];
        const ctrl = gestures.wheel(
          { deltaY, x: 640, y: 400, ctrlKey: true },
          viewportFor(state),
        ).commands[0];
        if (plain?.type !== "transform_view" || ctrl?.type !== "transform_view")
          throw Error("Expected cursor zoom commands.");
        expect(ctrl.factor).toBeCloseTo(plain.factor, 12);
        // About 1.12x per 100 px notch, never e (2.7x) or more.
        expect(Math.abs(Math.log(ctrl.factor))).toBeLessThan(0.5);
      }
    });
  });
});
