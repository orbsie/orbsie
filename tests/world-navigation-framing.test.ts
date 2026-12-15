import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import {
  editorFrameLayout,
  editorFrameViewport,
} from "../src/lib/editor-frame-viewport";
import {
  applyWorldNavigationCommand,
  createWorldNavigationState,
  worldNavigationCameraPose,
  WORLD_NAVIGATION_FRAME_MARGIN,
  WORLD_NAVIGATION_LIMITS,
  WORLD_NAVIGATION_MIN_FRAMED_SIZE,
  worldNavigationMinimumFramedSize,
  type WorldNavigationBounds,
  type WorldNavigationFrameSubject,
  type WorldNavigationFrameViewport,
  type WorldNavigationState,
} from "../src/lib/world-navigation";

const FOV_DEGREES = 43;
const verticalFovRadians = (FOV_DEGREES * Math.PI) / 180;

type Layout = Readonly<{
  name: string;
  viewportAspect: number;
  frameViewport: WorldNavigationFrameViewport;
}>;

function layout(
  name: string,
  width: number,
  height: number,
  overlays: { left: number; right: number; top: number; bottom: number }[],
): Layout {
  const canvas = { left: 0, right: width, top: 0, bottom: height };
  const measured = editorFrameViewport(canvas, canvas, overlays)!;
  return { name, ...measured };
}

// Free frames like the editor's at these sizes after a build, plus a very
// wide and short one.
const LAYOUTS: readonly Layout[] = [
  layout("desktop 1440x900, chat on the left", 1440, 900, [
    { left: 20, right: 362, top: 88, bottom: 878 },
    { left: 390, right: 1414, top: 90, bottom: 137 },
  ]),
  layout("desktop 1280x720, chat on the left", 1280, 720, [
    { left: 20, right: 362, top: 88, bottom: 698 },
    { left: 390, right: 1254, top: 90, bottom: 137 },
  ]),
  layout("phone 390x844, sheet at the bottom", 390, 844, [
    { left: 0, right: 390, top: 0, bottom: 180 },
    { left: 10, right: 380, top: 471, bottom: 834 },
  ]),
  layout("short wide band above a landscape sheet", 844, 390, [
    { left: 0, right: 844, top: 0, bottom: 96 },
    { left: 12, right: 832, top: 240, bottom: 390 },
  ]),
  {
    name: "clear canvas",
    viewportAspect: 16 / 10,
    frameViewport: {
      left: -1,
      right: 1,
      bottom: -1,
      top: 1,
    },
  },
];

const box = (
  min: readonly [number, number, number],
  max: readonly [number, number, number],
): WorldNavigationBounds => ({ min, max });

// A diorama like the island fixture: trees, platforms, crystals and a pond
// spread over a 16 m plot, none taller than about 4 m.
const FLAT: readonly WorldNavigationBounds[] = [
  box([-7, 0, -5], [-5, 3.6, -3]),
  box([5, 0, -6], [7, 4, -4]),
  box([4, 0, 3], [6, 3.4, 5]),
  box([-6, 0, 1], [-2, 0.3, 4]),
  box([-1, 0, -6], [1.4, 3.2, -4.6]),
  box([-0.8, 0.2, -2], [0.8, 0.7, -0.6]),
  box([-0.7, 0.6, 0.4], [0.9, 1.1, 1.8]),
  box([-0.6, 1, 2.8], [1, 1.5, 4.2]),
  box([2, 0.4, -1], [2.5, 1.2, -0.5]),
  box([-3, 0.4, -2], [-2.5, 1.2, -1.5]),
  box([3, 0.4, 2], [3.5, 1.2, 2.5]),
  box([-4.5, 0, 5], [-3, 0.6, 6.5]),
];
const CONTENTS: readonly {
  name: string;
  bounds: readonly WorldNavigationBounds[];
}[] = [
  { name: "flat diorama", bounds: FLAT },
  { name: "tall tower", bounds: [box([2, 0, -1], [4, 32, 1])] },
  { name: "wide strip", bounds: [box([-40, 0, -2], [40, 1.5, 2])] },
  { name: "single house", bounds: [box([10, 0, -8], [15, 6, -4])] },
];
const HEADINGS = [0, 0.7, 2.4, 4.1];
const ELEVATIONS = [undefined, (24 * Math.PI) / 180, Math.PI / 4];

/** Independent projection through three.js, as the renderer draws it. */
function projectedRect(
  navigation: WorldNavigationState,
  bounds: readonly WorldNavigationBounds[],
  viewportAspect: number,
) {
  const pose = worldNavigationCameraPose(navigation);
  const camera = new PerspectiveCamera(FOV_DEGREES, viewportAspect, 0.1, 1e7);
  camera.position.set(...pose.position);
  camera.lookAt(...pose.target);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const rect = {
    left: Infinity,
    right: -Infinity,
    bottom: Infinity,
    top: -Infinity,
  };
  for (const { min, max } of bounds)
    for (let corner = 0; corner < 8; corner++) {
      const world = new Vector3(
        corner & 1 ? max[0] : min[0],
        corner & 2 ? max[1] : min[1],
        corner & 4 ? max[2] : min[2],
      );
      const depth = world.clone().applyMatrix4(camera.matrixWorldInverse).z;
      expect(depth).toBeLessThan(0);
      const point = world.project(camera);
      rect.left = Math.min(rect.left, point.x);
      rect.right = Math.max(rect.right, point.x);
      rect.bottom = Math.min(rect.bottom, point.y);
      rect.top = Math.max(rect.top, point.y);
    }
  return rect;
}

function frame(
  bounds: readonly WorldNavigationBounds[],
  { viewportAspect, frameViewport }: Layout,
  heading: number,
  elevation?: number,
  minimumDistance?: number,
) {
  const start = createWorldNavigationState({
    target: [3, 0, -2],
    distance: 40,
    heading,
    elevation,
  });
  const framed = applyWorldNavigationCommand(start, {
    type: "frame_content",
    committedEntityBounds: bounds,
    viewportAspect,
    verticalFovRadians,
    frameViewport,
    minimumDistance,
  });
  return { start, framed };
}

describe("tight content framing", () => {
  for (const content of CONTENTS)
    for (const view of LAYOUTS)
      it(`fills the ${view.name} with the ${content.name} inside the margin`, () => {
        const rect = view.frameViewport;
        const width = rect.right - rect.left;
        const height = rect.top - rect.bottom;
        for (const heading of HEADINGS)
          for (const elevation of ELEVATIONS) {
            const { start, framed } = frame(
              content.bounds,
              view,
              heading,
              elevation,
            );
            // The user's heading and elevation are kept.
            expect(framed.heading).toBe(start.heading);
            expect(framed.elevation).toBe(start.elevation);
            const projected = projectedRect(
              framed,
              content.bounds,
              view.viewportAspect,
            );
            // Every corner lies inside the frame less its margin.
            const tolerance = 1e-9;
            const marginX = width * WORLD_NAVIGATION_FRAME_MARGIN;
            const marginY = height * WORLD_NAVIGATION_FRAME_MARGIN;
            expect(projected.left).toBeGreaterThanOrEqual(
              rect.left + marginX - tolerance,
            );
            expect(projected.right).toBeLessThanOrEqual(
              rect.right - marginX + tolerance,
            );
            expect(projected.bottom).toBeGreaterThanOrEqual(
              rect.bottom + marginY - tolerance,
            );
            expect(projected.top).toBeLessThanOrEqual(
              rect.top - marginY + tolerance,
            );
            // The limiting direction is filled.
            const fill = Math.max(
              (projected.right - projected.left) / width,
              (projected.top - projected.bottom) / height,
            );
            expect(fill).toBeGreaterThanOrEqual(0.75);
            expect(fill).toBeCloseTo(1 - 2 * WORLD_NAVIGATION_FRAME_MARGIN, 6);
            // Both directions are centered in the frame viewport.
            expect(
              (projected.left + projected.right) / 2 -
                (rect.left + rect.right) / 2,
            ).toBeCloseTo(0, 6);
            expect(
              (projected.bottom + projected.top) / 2 -
                (rect.bottom + rect.top) / 2,
            ).toBeCloseTo(0, 6);
          }
      });

  it("is tighter than the bounding sphere for a flat diorama", () => {
    // The sphere around this 14 x 4 x 13 m plot sits about 1.5x too far back
    // at the editor's three-quarter elevation on a wide desktop frame.
    const view = LAYOUTS[0];
    const { framed } = frame(FLAT, view, 0.7);
    const radius = Math.hypot(7, 2, 6.25);
    const tangent = Math.tan(verticalFovRadians / 2);
    const height = view.frameViewport.top - view.frameViewport.bottom;
    const sphereDistance = (radius * 1.1) / ((height / 2) * tangent);
    expect(framed.distance).toBeLessThan(sphereDistance / 1.3);
  });

  it("centers off-center frames: a desktop chat panel and a phone sheet", () => {
    for (const view of [LAYOUTS[0], LAYOUTS[2]]) {
      const { framed } = frame(FLAT, view, 2.4);
      const projected = projectedRect(framed, FLAT, view.viewportAspect);
      const rect = view.frameViewport;
      expect((projected.left + projected.right) / 2).toBeCloseTo(
        (rect.left + rect.right) / 2,
        6,
      );
      expect((projected.bottom + projected.top) / 2).toBeCloseTo(
        (rect.bottom + rect.top) / 2,
        6,
      );
    }
    // The desktop frame is right of the canvas center and the phone frame
    // above it, so the framed content is too.
    expect(
      LAYOUTS[0].frameViewport.left + LAYOUTS[0].frameViewport.right,
    ).toBeGreaterThan(0);
    expect(
      LAYOUTS[2].frameViewport.bottom + LAYOUTS[2].frameViewport.top,
    ).toBeGreaterThan(0);
  });

  it("frames a tiny object at the minimum framed size, centered", () => {
    const rock = box([4.95, 0, -3.05], [5.05, 0.1, -2.95]);
    const half = WORLD_NAVIGATION_MIN_FRAMED_SIZE / 2;
    const cube = box(
      [5 - half, 0.05 - half, -3 - half],
      [5 + half, 0.05 + half, -3 + half],
    );
    // "A few world units": the cube's silhouette spans about 1.4 times this.
    expect(WORLD_NAVIGATION_MIN_FRAMED_SIZE).toBeGreaterThanOrEqual(2);
    for (const view of LAYOUTS)
      for (const heading of HEADINGS) {
        const { framed } = frame([rock], view, heading);
        const atMinimum = frame([cube], view, heading).framed;
        expect(framed.distance).toBeCloseTo(atMinimum.distance, 9);
        expect(framed.distance).toBeGreaterThanOrEqual(
          WORLD_NAVIGATION_LIMITS.minDistance,
        );
        const rect = view.frameViewport;
        const projected = projectedRect(framed, [rock], view.viewportAspect);
        // The rock is small in the frame and sits in its middle.
        expect(
          (projected.right - projected.left) / (rect.right - rect.left),
        ).toBeLessThan(0.15);
        expect((projected.left + projected.right) / 2).toBeCloseTo(
          (rect.left + rect.right) / 2,
          6,
        );
        expect((projected.bottom + projected.top) / 2).toBeCloseTo(
          (rect.bottom + rect.top) / 2,
          6,
        );
      }
  });

  it("lets a small inspected model fill the view without the minimum size", () => {
    // A 1.2 m model, as in an object inspection, at the 4 m closest zoom.
    const model = box([-0.4, 0, -0.3], [0.4, 1.2, 0.3]);
    for (const view of LAYOUTS) {
      const start = createWorldNavigationState({ heading: 0.7 });
      const command = {
        type: "frame_content" as const,
        committedEntityBounds: [model],
        viewportAspect: view.viewportAspect,
        verticalFovRadians,
        frameViewport: view.frameViewport,
      };
      const inspected = applyWorldNavigationCommand(start, {
        ...command,
        minimumFramedSize: 0,
      });
      const inWorld = applyWorldNavigationCommand(start, command);
      expect(inspected.distance).toBeGreaterThanOrEqual(
        WORLD_NAVIGATION_LIMITS.minDistance,
      );
      expect(inspected.distance).toBeLessThan(inWorld.distance);
      const projected = projectedRect(inspected, [model], view.viewportAspect);
      const rect = view.frameViewport;
      expect((projected.left + projected.right) / 2).toBeCloseTo(
        (rect.left + rect.right) / 2,
        6,
      );
    }
    for (const minimumFramedSize of [-1, Number.NaN, Infinity])
      expect(() =>
        applyWorldNavigationCommand(createWorldNavigationState(), {
          type: "frame_content",
          committedEntityBounds: [model],
          viewportAspect: 1.6,
          verticalFovRadians,
          minimumFramedSize,
        }),
      ).toThrow(RangeError);
  });

  it("frames a small selected object as closely as before the tight fit", () => {
    // A 0.4 x 0.8 m crystal: "Frame selected object" shows it large, kept
    // only by the 4 m closest zoom, while a world holding just this crystal
    // is framed at the minimum framed size.
    const crystal = box([4.8, 0.2, -3.2], [5.2, 1, -2.8]);
    const [halfX, halfY, halfZ] = [0.2, 0.4, 0.2];
    const tangent = Math.tan(verticalFovRadians / 2);
    expect(worldNavigationMinimumFramedSize("selection")).toBe(0);
    expect(worldNavigationMinimumFramedSize("inspection")).toBe(0);
    expect(worldNavigationMinimumFramedSize("world")).toBe(
      WORLD_NAVIGATION_MIN_FRAMED_SIZE,
    );
    for (const view of LAYOUTS)
      for (const heading of HEADINGS) {
        const command = (subject: WorldNavigationFrameSubject) =>
          ({
            type: "frame_content",
            committedEntityBounds: [crystal],
            viewportAspect: view.viewportAspect,
            verticalFovRadians,
            frameViewport: view.frameViewport,
            minimumFramedSize: worldNavigationMinimumFramedSize(subject),
          }) as const;
        const start = createWorldNavigationState({ distance: 40, heading });
        const selected = applyWorldNavigationCommand(
          start,
          command("selection"),
        );
        const world = applyWorldNavigationCommand(start, command("world"));
        // The padded bounding sphere fit that framed selections before.
        const { left, right, bottom, top } = view.frameViewport;
        const horizontal = tangent * view.viewportAspect;
        const sphereDistance = Math.max(
          WORLD_NAVIGATION_LIMITS.minDistance,
          Math.hypot(halfX, halfY, halfZ) *
            1.1 *
            Math.max(
              Math.hypot(1, Math.max(-left, right) * horizontal) /
                (((right - left) / 2) * horizontal),
              Math.hypot(1, Math.max(-bottom, top) * tangent) /
                (((top - bottom) / 2) * tangent),
            ),
        );
        expect(selected.distance).toBeGreaterThanOrEqual(
          WORLD_NAVIGATION_LIMITS.minDistance,
        );
        // Within the few percent that the 7% margin on each side adds over
        // the sphere's 10% padding (4.14 m against 4.07 m on the phone).
        expect(selected.distance).toBeLessThanOrEqual(sphereDistance * 1.03);
        expect(world.distance).toBeGreaterThan(selected.distance);
        const projected = projectedRect(
          selected,
          [crystal],
          view.viewportAspect,
        );
        const marginX = (right - left) * WORLD_NAVIGATION_FRAME_MARGIN;
        const marginY = (top - bottom) * WORLD_NAVIGATION_FRAME_MARGIN;
        expect(projected.left).toBeGreaterThanOrEqual(left + marginX - 1e-9);
        expect(projected.right).toBeLessThanOrEqual(right - marginX + 1e-9);
        expect(projected.bottom).toBeGreaterThanOrEqual(
          bottom + marginY - 1e-9,
        );
        expect(projected.top).toBeLessThanOrEqual(top - marginY + 1e-9);
        expect((projected.left + projected.right) / 2).toBeCloseTo(
          (left + right) / 2,
          6,
        );
        expect((projected.bottom + projected.top) / 2).toBeCloseTo(
          (bottom + top) / 2,
          6,
        );
      }
  });

  it("frames the union of entity boxes, not their bounding box", () => {
    // Two objects at opposite corners of a plot: the empty corners of their
    // common bounding box need not be in view.
    const pair = [box([-10, 0, -10], [-8, 2, -8]), box([8, 0, 8], [10, 2, 10])];
    const union = [box([-10, 0, -10], [10, 2, 10])];
    const view = LAYOUTS[0];
    const heading = Math.PI / 4;
    expect(frame(pair, view, heading).framed.distance).toBeLessThan(
      frame(union, view, heading).framed.distance * 0.9,
    );
  });

  it("keeps a minimum distance and centers the content there", () => {
    const view = LAYOUTS[2];
    const fitted = frame(FLAT, view, 0.7).framed;
    const { framed } = frame(FLAT, view, 0.7, undefined, fitted.distance * 2);
    expect(framed.distance).toBeCloseTo(fitted.distance * 2, 9);
    const projected = projectedRect(framed, FLAT, view.viewportAspect);
    const rect = view.frameViewport;
    expect((projected.left + projected.right) / 2).toBeCloseTo(
      (rect.left + rect.right) / 2,
      6,
    );
    expect((projected.bottom + projected.top) / 2).toBeCloseTo(
      (rect.bottom + rect.top) / 2,
      6,
    );
  });

  it("frames a long thin rail running away from the camera", () => {
    // A zero-width rail running away from the camera at heading zero.
    const rail = [box([0, 0, -200], [0, 0, 0])];
    const { framed } = frame(rail, LAYOUTS[4], 0, (24 * Math.PI) / 180);
    expect(Number.isFinite(framed.distance)).toBe(true);
    const projected = projectedRect(framed, rail, LAYOUTS[4].viewportAspect);
    expect(projected.bottom).toBeGreaterThanOrEqual(-1);
    expect(projected.top).toBeLessThanOrEqual(1);
  });
});

describe("free frame for framing", () => {
  type Rect = { left: number; right: number; top: number; bottom: number };
  /** The chosen frame in CSS pixels of a canvas at the page origin. */
  function framePixels(
    width: number,
    height: number,
    overlays: Rect[],
    notices: Rect[] = [],
  ): Rect {
    const canvas = { left: 0, right: width, top: 0, bottom: height };
    const { frameViewport: ndc } = editorFrameViewport(
      canvas,
      canvas,
      overlays,
      notices,
    )!;
    return {
      left: ((ndc.left + 1) / 2) * width,
      right: ((ndc.right + 1) / 2) * width,
      top: ((1 - ndc.top) / 2) * height,
      bottom: ((1 - ndc.bottom) / 2) * height,
    };
  }
  const near = (actual: Rect, expected: Rect) => {
    for (const side of ["left", "right", "top", "bottom"] as const)
      expect(actual[side]).toBeCloseTo(expected[side], 6);
  };
  // Measured in the editor on an 844x390 phone held sideways.
  const landscapeChrome: Rect[] = [
    { left: 24, right: 51, top: 17, bottom: 44 },
    { left: 643, right: 828, top: 8, bottom: 52 },
    { left: 16, right: 385, top: 52, bottom: 96 },
    { left: 502, right: 828, top: 52, bottom: 104 },
  ];
  const landscapeSheet = { left: 220, right: 744, top: 200, bottom: 380 };

  it("prefers the column beside a landscape sheet to the short band above it", () => {
    // The band above the sheet is larger (844 x 96) but would show a typical
    // world at 96 px tall; the column beside the sheet shows it at 157 px.
    near(framePixels(844, 390, [...landscapeChrome, landscapeSheet]), {
      left: 0,
      right: 220,
      top: 96,
      bottom: 390,
    });
  });

  it("keeps the area beside a desktop chat panel", () => {
    near(
      framePixels(1440, 900, [
        { left: 20, right: 362, top: 88, bottom: 878 },
        { left: 390, right: 830, top: 90, bottom: 124 },
        { left: 1058, right: 1414, top: 90, bottom: 137 },
      ]),
      { left: 362, right: 1440, top: 137, bottom: 900 },
    );
  });

  it("keeps framed content out of a notice band above a phone sheet", () => {
    const sheet = { left: 10, right: 380, top: 471, bottom: 834 };
    const chrome = [{ left: 0, right: 390, top: 0, bottom: 180 }, sheet];
    const band = { ...sheet, top: sheet.top - 44, bottom: sheet.top };
    const clear = framePixels(390, 844, chrome);
    const reserved = framePixels(390, 844, chrome, [band]);
    // Only what the frame margin does not already cover is given up.
    const height = clear.bottom - clear.top;
    const margin = WORLD_NAVIGATION_FRAME_MARGIN;
    expect(clear.bottom).toBeCloseTo(471, 6);
    expect(reserved.bottom).toBeCloseTo(
      471 - (44 - margin * height) / (1 - margin),
      6,
    );
    expect(reserved.top).toBeCloseTo(180, 6);
    // Framed worlds of any shape end above the band.
    const canvas = { left: 0, right: 390, top: 0, bottom: 844 };
    const measured = editorFrameViewport(canvas, canvas, chrome, [band])!;
    const view: Layout = { name: "phone with notice band", ...measured };
    for (const content of CONTENTS)
      for (const heading of HEADINGS) {
        const { framed } = frame(content.bounds, view, heading);
        const projected = projectedRect(
          framed,
          content.bounds,
          view.viewportAspect,
        );
        const bottomPixels = ((1 - projected.bottom) / 2) * 844;
        expect(bottomPixels).toBeLessThanOrEqual(band.top + 1e-6);
      }
  });

  it("lets notices overlap rather than shrink a small frame by a fifth", () => {
    const sheet = { left: 10, right: 380, top: 300, bottom: 630 };
    const chrome = [{ left: 0, right: 390, top: 0, bottom: 180 }, sheet];
    const band = { ...sheet, top: sheet.top - 60, bottom: sheet.top };
    near(framePixels(390, 640, chrome, [band]), {
      left: 0,
      right: 390,
      top: 180,
      bottom: 300,
    });
  });

  it("reports when notices would rest over the framed world", () => {
    const layoutOf = (
      width: number,
      height: number,
      overlays: Rect[],
      notices: Rect[],
    ) => {
      const canvas = { left: 0, right: width, top: 0, bottom: height };
      return editorFrameLayout(canvas, canvas, overlays, notices)!;
    };
    const header = { left: 0, right: 390, top: 0, bottom: 180 };
    const above = (sheet: Rect, height: number) => ({
      ...sheet,
      top: sheet.top - height,
      bottom: sheet.top,
    });
    // A 375x629 phone, as measured in the editor: the band above the sheet
    // would cost the world more than a fifth, so it overlaps the world.
    const shortSheet = { left: 10, right: 365, top: 348.531, bottom: 619 };
    const short = layoutOf(
      375,
      629,
      [{ ...header, right: 375 }, shortSheet],
      [above(shortSheet, 44)],
    );
    expect(short.noticesClear).toBe(false);
    expect(short.viewport).toEqual(
      editorFrameViewport(
        { left: 0, right: 375, top: 0, bottom: 629 },
        { left: 0, right: 375, top: 0, bottom: 629 },
        [{ ...header, right: 375 }, shortSheet],
      ),
    );
    // A 390x844 phone keeps the world above the band.
    const tallSheet = { left: 10, right: 380, top: 471, bottom: 834 };
    expect(
      layoutOf(390, 844, [header, tallSheet], [above(tallSheet, 44)])
        .noticesClear,
    ).toBe(true);
    // A band the frame margin already covers, or no band at all, is clear.
    const desktopChrome = [
      { left: 20, right: 362, top: 88, bottom: 1378 },
      { left: 390, right: 1254, top: 90, bottom: 137 },
    ];
    expect(
      layoutOf(1280, 1400, desktopChrome, [
        { left: 0, right: 1280, top: 1400 - 66, bottom: 1400 },
      ]).noticesClear,
    ).toBe(true);
    expect(layoutOf(1280, 1400, desktopChrome, []).noticesClear).toBe(true);
    // A band in the middle of the only free area cannot be kept clear.
    expect(
      layoutOf(
        390,
        640,
        [header],
        [{ left: 0, right: 390, top: 400, bottom: 440 }],
      ).noticesClear,
    ).toBe(false);
  });

  it("reserves only the excess of a desktop notice band beyond the margin", () => {
    const chrome = [
      { left: 20, right: 362, top: 88, bottom: 698 },
      { left: 390, right: 1254, top: 90, bottom: 137 },
    ];
    const band = { left: 0, right: 1280, top: 720 - 66, bottom: 720 };
    const reserved = framePixels(1280, 720, chrome, [band]);
    const margin = WORLD_NAVIGATION_FRAME_MARGIN;
    expect(reserved.bottom).toBeCloseTo(
      720 - (66 - margin * (720 - 137)) / (1 - margin),
      6,
    );
    // A tall window's margin already covers the band.
    expect(
      framePixels(
        1280,
        1400,
        [{ ...chrome[0], bottom: 1378 }, chrome[1]],
        [{ left: 0, right: 1280, top: 1400 - 66, bottom: 1400 }],
      ).bottom,
    ).toBeCloseTo(1400, 6);
  });

  it("reserves a band at the foot of a narrow column at no cost", () => {
    // A 568x320 phone held sideways: the column beside the sheet is
    // limited by its width, so a notice band below the world is free.
    const chrome = [
      { left: 16, right: 215, top: 52, bottom: 96 },
      { left: 222, right: 552, top: 52, bottom: 104 },
      { left: 220, right: 468, top: 130, bottom: 310 },
    ];
    const band = { left: 0, right: 568, top: 320 - 52, bottom: 320 };
    const margin = WORLD_NAVIGATION_FRAME_MARGIN;
    near(framePixels(568, 320, chrome, [band]), {
      left: 0,
      right: 220,
      top: 96,
      bottom: 320 - (52 - margin * (320 - 96)) / (1 - margin),
    });
  });
});
