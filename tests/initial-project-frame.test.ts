import { describe, expect, it } from "vitest";
import {
  followConstructionCommand,
  isExistingProjectFrameOpen,
  initialProjectFrameSettlement,
  isInitialProjectFrameBuildStart,
  type InitialProjectFrameLifecycle,
  type InitialProjectFrameSettlement,
} from "../src/lib/initial-project-frame";
import {
  applyWorldNavigationCommand,
  createWorldNavigationState,
  worldNavigationBoundsInsideFrame,
  worldNavigationProjectBounds,
  type WorldNavigationBounds,
  type WorldNavigationFrameViewport,
} from "../src/lib/world-navigation";

const landing: InitialProjectFrameLifecycle = {
  projectId: "landing-project",
  phase: "landing",
  building: false,
  entityCount: 0,
};

const firstBuild: InitialProjectFrameLifecycle = {
  projectId: "new-project",
  phase: "descending",
  building: true,
  entityCount: 0,
};

const openedSavedProject: InitialProjectFrameLifecycle = {
  projectId: "saved-project",
  phase: "editing",
  building: false,
  entityCount: 1,
};

const successfulSettlement: InitialProjectFrameSettlement = {
  projectId: "new-project",
  phase: "editing",
  building: false,
  playing: false,
  hasError: false,
  hasRecovery: false,
  hasCommittedBounds: true,
  userNavigated: false,
};

describe("initial project camera framing", () => {
  it("arms only when a new empty project starts from landing", () => {
    expect(isInitialProjectFrameBuildStart(landing, firstBuild)).toBe(true);
    expect(
      isInitialProjectFrameBuildStart(
        { ...landing, projectId: "new-project" },
        firstBuild,
      ),
    ).toBe(false);
    expect(
      isInitialProjectFrameBuildStart(
        { ...landing, phase: "editing" },
        firstBuild,
      ),
    ).toBe(false);
    expect(
      isInitialProjectFrameBuildStart(landing, {
        ...firstBuild,
        entityCount: 1,
      }),
    ).toBe(false);
  });

  it("arms when a populated project is opened, but not after same-project edits", () => {
    const previousProject: InitialProjectFrameLifecycle = {
      projectId: "another-project",
      phase: "landing",
      building: false,
      entityCount: 0,
    };
    expect(
      isExistingProjectFrameOpen(previousProject, openedSavedProject),
    ).toBe(true);
    expect(
      isExistingProjectFrameOpen(
        { ...previousProject, phase: "editing", entityCount: 3 },
        openedSavedProject,
      ),
    ).toBe(true);
    expect(
      isExistingProjectFrameOpen(
        { ...openedSavedProject },
        { ...openedSavedProject, entityCount: 2 },
      ),
    ).toBe(false);
    expect(
      isExistingProjectFrameOpen(previousProject, {
        ...openedSavedProject,
        building: true,
      }),
    ).toBe(false);
    expect(
      isExistingProjectFrameOpen(previousProject, {
        ...openedSavedProject,
        entityCount: 0,
      }),
    ).toBe(false);
    expect(
      isExistingProjectFrameOpen(previousProject, {
        ...openedSavedProject,
        phase: "descending",
      }),
    ).toBe(false);
  });

  it("waits for a successful settled build with committed bounds", () => {
    expect(
      initialProjectFrameSettlement(
        { projectId: "new-project", userNavigated: false },
        { ...successfulSettlement, building: true },
      ),
    ).toBe("wait");
    expect(
      initialProjectFrameSettlement(
        { projectId: "new-project", userNavigated: false },
        successfulSettlement,
      ),
    ).toBe("frame");
  });

  it("frames committed content after a recoverable error or recovery notice", () => {
    const attempt = { projectId: "new-project", userNavigated: false };
    expect(
      initialProjectFrameSettlement(attempt, {
        ...successfulSettlement,
        hasError: true,
      }),
    ).toBe("frame");
    expect(
      initialProjectFrameSettlement(attempt, {
        ...successfulSettlement,
        hasRecovery: true,
      }),
    ).toBe("frame");
    expect(
      initialProjectFrameSettlement(attempt, {
        ...successfulSettlement,
        hasError: true,
        hasRecovery: true,
      }),
    ).toBe("frame");
  });

  it("discards empty failures and keeps manual navigation", () => {
    const attempt = { projectId: "new-project", userNavigated: false };
    expect(
      initialProjectFrameSettlement(attempt, {
        ...successfulSettlement,
        hasError: true,
        hasCommittedBounds: false,
      }),
    ).toBe("discard");
    expect(
      initialProjectFrameSettlement(attempt, {
        ...successfulSettlement,
        hasRecovery: true,
        hasCommittedBounds: false,
      }),
    ).toBe("discard");
    expect(
      initialProjectFrameSettlement(
        { ...attempt, userNavigated: true },
        {
          ...successfulSettlement,
          hasError: true,
          userNavigated: true,
        },
      ),
    ).toBe("discard");
  });

  it("preserves failed, switched, playing, or manually navigated views", () => {
    const attempt = { projectId: "new-project", userNavigated: false };
    for (const current of [
      { ...successfulSettlement, projectId: "another-project" },
      { ...successfulSettlement, phase: "landing" as const },
      { ...successfulSettlement, playing: true },
      { ...successfulSettlement, hasCommittedBounds: false },
      { ...successfulSettlement, userNavigated: true },
    ])
      expect(initialProjectFrameSettlement(attempt, current)).toBe("discard");
  });
});

describe("following construction", () => {
  const projection = {
    viewportAspect: 1280 / 800,
    verticalFovRadians: (43 * Math.PI) / 180,
  };
  // Desktop: the 342 px chat panel at left 20 leaves x 362..1280 clear.
  const desktopSafe: WorldNavigationFrameViewport = {
    left: (2 * 380) / 1280 - 1,
    right: 1,
    bottom: -1,
    top: 1 - (2 * 70) / 800,
  };
  const seed = (x: number, z: number): WorldNavigationBounds => ({
    min: [x - 0.5, 0, z - 0.5],
    max: [x + 0.5, 1, z + 0.5],
  });

  it("does nothing while new objects already project inside the safe rect", () => {
    const navigation = createWorldNavigationState();
    expect(
      followConstructionCommand({
        navigation,
        bounds: [seed(4, 0)],
        ...projection,
        frameViewport: desktopSafe,
      }),
    ).toBeUndefined();
  });

  it("brings far reservations into the safe rect by zooming out or re-centering only", () => {
    let navigation = createWorldNavigationState();
    const reserved = [seed(-30, 0), seed(30, 0), seed(0, 8)];
    for (const box of reserved.slice(0, 2))
      expect(
        worldNavigationBoundsInsideFrame(
          navigation,
          box,
          projection.viewportAspect,
          projection.verticalFovRadians,
          desktopSafe,
        ),
      ).toBe(false);
    const command = followConstructionCommand({
      navigation,
      bounds: reserved,
      ...projection,
      frameViewport: desktopSafe,
    });
    // The view starts centered behind the chat panel, so it re-centers.
    expect(command?.type).toBe("frame_content");
    const before = navigation;
    navigation = applyWorldNavigationCommand(navigation, command!);
    expect(navigation.distance).toBeGreaterThan(before.distance);
    expect(navigation.heading).toBe(before.heading);
    for (const box of reserved)
      expect(
        worldNavigationBoundsInsideFrame(
          navigation,
          box,
          projection.viewportAspect,
          projection.verticalFovRadians,
          desktopSafe,
        ),
      ).toBe(true);
    // Hysteresis: the framed result is stable.
    expect(
      followConstructionCommand({
        navigation,
        bounds: reserved,
        ...projection,
        frameViewport: desktopSafe,
      }),
    ).toBeUndefined();
  });

  it("zooms out about a centered parcel instead of re-centering on a hidden seed", () => {
    // Phone: the toolbar above and the open sheet below leave a short band.
    const phone = {
      viewportAspect: 390 / 844,
      verticalFovRadians: projection.verticalFovRadians,
    };
    const phoneSafe: WorldNavigationFrameViewport = {
      left: -1,
      right: 1,
      top: 0.57,
      bottom: -0.12,
    };
    const origin: WorldNavigationBounds = { min: [0, 0, 0], max: [0, 0, 0] };
    let navigation = applyWorldNavigationCommand(createWorldNavigationState(), {
      type: "frame_content",
      committedEntityBounds: [origin],
      ...phone,
      frameViewport: phoneSafe,
      minimumDistance: 24,
    });
    const centered = (state: typeof navigation) => {
      const ndc = worldNavigationProjectBounds(
        state,
        origin,
        phone.viewportAspect,
        phone.verticalFovRadians,
      )!;
      return [
        (ndc.left - (phoneSafe.left + phoneSafe.right) / 2) /
          (phoneSafe.right - phoneSafe.left),
        (ndc.top - (phoneSafe.top + phoneSafe.bottom) / 2) /
          (phoneSafe.top - phoneSafe.bottom),
      ];
    };
    for (const offset of centered(navigation))
      expect(Math.abs(offset)).toBeLessThan(0.01);
    const near = seed(0, 8);
    expect(
      worldNavigationBoundsInsideFrame(
        navigation,
        near,
        phone.viewportAspect,
        phone.verticalFovRadians,
        phoneSafe,
      ),
    ).toBe(false);
    const command = followConstructionCommand({
      navigation,
      bounds: [near],
      ...phone,
      frameViewport: phoneSafe,
    });
    expect(command?.type).toBe("transform_view");
    navigation = applyWorldNavigationCommand(navigation, command!);
    expect(
      worldNavigationBoundsInsideFrame(
        navigation,
        near,
        phone.viewportAspect,
        phone.verticalFovRadians,
        phoneSafe,
      ),
    ).toBe(true);
    for (const offset of centered(navigation))
      expect(Math.abs(offset)).toBeLessThan(0.05);
  });

  it("never zooms in, honors an authored minimum, and ignores unframeable content", () => {
    const far = createWorldNavigationState({ distance: 400 });
    const recentered = followConstructionCommand({
      navigation: far,
      bounds: [seed(900, 0)],
      ...projection,
      frameViewport: desktopSafe,
    });
    expect(recentered?.type).toBe("frame_content");
    expect(applyWorldNavigationCommand(far, recentered!).distance).toBe(400);
    const authored = followConstructionCommand({
      navigation: createWorldNavigationState(),
      bounds: [seed(200, 0)],
      ...projection,
      frameViewport: desktopSafe,
      minimumDistance: 900,
    });
    expect(
      applyWorldNavigationCommand(createWorldNavigationState(), authored!)
        .distance,
    ).toBe(900);
    expect(
      followConstructionCommand({
        navigation: createWorldNavigationState(),
        bounds: [seed(200, 0)],
        ...projection,
        viewportAspect: 0,
        frameViewport: desktopSafe,
      }),
    ).toBeUndefined();
    expect(
      followConstructionCommand({
        navigation: createWorldNavigationState(),
        bounds: [],
        ...projection,
        frameViewport: desktopSafe,
      }),
    ).toBeUndefined();
  });

  it("projects bounds behind the camera as outside", () => {
    const navigation = createWorldNavigationState({ distance: 10 });
    expect(
      worldNavigationProjectBounds(
        navigation,
        seed(0, 40),
        projection.viewportAspect,
        projection.verticalFovRadians,
      ),
    ).toBeUndefined();
  });
});
