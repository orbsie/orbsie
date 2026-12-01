import { describe, expect, it } from "vitest";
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

  it("twists through the angle boundary without zooming and uses the canvas origin", () => {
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
    expect(command.rotation).toBeCloseTo(2 * Math.atan(0.05));
    expect(command.from[0]).toBe(0);
    expect(command.from[1]).toBeCloseTo(-0.005);
    expect(command.to[0]).toBe(0);
    expect(command.to[1]).toBeCloseTo(0.005);
    expect(gestures.pointerUp(11).suppressClick).toBe(true);
    expect(
      gestures.pointerMove({ pointerId: 12, x: 602, y: 550 }, viewport)
        .commands,
    ).toEqual([]);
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
});
