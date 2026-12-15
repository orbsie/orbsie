import { describe, expect, it } from "vitest";
import {
  followConstructionCommand,
  isExistingProjectFrameMount,
  isExistingProjectFrameOpen,
  initialProjectFrameSettlement,
  isInitialProjectFrameBuildStart,
  planFollowConstruction,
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

  it("arms when the editor mounts on an open populated world", () => {
    expect(isExistingProjectFrameMount(openedSavedProject, false)).toBe(true);
    // A build in progress frames when it settles, like a new build.
    expect(
      isExistingProjectFrameMount(
        { ...openedSavedProject, building: true },
        false,
      ),
    ).toBe(true);
    expect(isExistingProjectFrameMount(openedSavedProject, true)).toBe(false);
    expect(isExistingProjectFrameMount(landing, false)).toBe(false);
    expect(
      isExistingProjectFrameMount(
        { ...openedSavedProject, entityCount: 0 },
        false,
      ),
    ).toBe(false);
    expect(
      isExistingProjectFrameMount(
        { ...openedSavedProject, phase: "descending" },
        false,
      ),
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

  it("centers and re-centers without the whole-world minimum framed size", () => {
    // A narrow frame where a 2 m cube would need the camera further back
    // than the closest zoom: centering stays a pure image-plane shift and
    // re-centering on a small new object zooms out no further than needed.
    const sliver: WorldNavigationFrameViewport = {
      left: 0.8,
      right: 1,
      bottom: -1,
      top: 1,
    };
    const close = createWorldNavigationState({ distance: 4 });
    const { centering } = planFollowConstruction({
      navigation: close,
      userNavigated: false,
      newWorld: true,
      recentered: false,
      bounds: [],
      ...projection,
      frameViewport: sliver,
    });
    const centered = applyWorldNavigationCommand(close, centering!);
    expect(centered.distance).toBe(4);
    const ndc = worldNavigationProjectBounds(
      centered,
      { min: [0, 0, 0], max: [0, 0, 0] },
      projection.viewportAspect,
      projection.verticalFovRadians,
    )!;
    expect(ndc.left).toBeCloseTo(0.9, 6);
    const pebble: WorldNavigationBounds = {
      min: [39.95, 0, -0.05],
      max: [40.05, 0.1, 0.05],
    };
    const follow = followConstructionCommand({
      navigation: close,
      bounds: [pebble],
      ...projection,
      frameViewport: sliver,
    });
    expect(follow?.type).toBe("frame_content");
    const followed = applyWorldNavigationCommand(close, follow!);
    expect(followed.distance).toBe(4);
    expect(
      worldNavigationBoundsInsideFrame(
        followed,
        pebble,
        projection.viewportAspect,
        projection.verticalFovRadians,
        sliver,
      ),
    ).toBe(true);
  });

  it("keeps a user-navigated view during a follow-up build", () => {
    // The user framed one object, then asked for an addition far away.
    const framed = createWorldNavigationState({
      target: [10, 0, 10],
      distance: 8,
      heading: 0.4,
    });
    const plan = planFollowConstruction({
      navigation: framed,
      userNavigated: true,
      newWorld: false,
      recentered: false,
      bounds: [seed(60, -40)],
      ...projection,
      frameViewport: desktopSafe,
    });
    expect(plan).toEqual({});
    // The same holds while a new world builds once the user takes the view.
    expect(
      planFollowConstruction({
        navigation: createWorldNavigationState(),
        userNavigated: true,
        newWorld: true,
        recentered: false,
        bounds: [seed(30, 0)],
        ...projection,
        frameViewport: desktopSafe,
      }),
    ).toEqual({});
  });

  it("only zooms out for a follow-up build the user has not navigated", () => {
    const overview = createWorldNavigationState({ target: [4, 0, 0] });
    const nearby = planFollowConstruction({
      navigation: overview,
      userNavigated: false,
      newWorld: false,
      recentered: false,
      bounds: [seed(-14, 0)],
      ...projection,
      frameViewport: desktopSafe,
    });
    expect(nearby.centering).toBeUndefined();
    expect(nearby.follow?.type).toBe("transform_view");
    const zoomed = applyWorldNavigationCommand(overview, nearby.follow!);
    expect(zoomed.distance).toBeGreaterThan(overview.distance);
    expect(
      worldNavigationBoundsInsideFrame(
        zoomed,
        seed(-14, 0),
        projection.viewportAspect,
        projection.verticalFovRadians,
        desktopSafe,
      ),
    ).toBe(true);
    // Too far for a modest zoom-out: the view is left alone, not re-centered.
    expect(
      planFollowConstruction({
        navigation: overview,
        userNavigated: false,
        newWorld: false,
        recentered: false,
        bounds: [seed(400, 0)],
        ...projection,
        frameViewport: desktopSafe,
      }),
    ).toEqual({ centering: undefined, follow: undefined });
    expect(
      followConstructionCommand({
        navigation: overview,
        bounds: [seed(400, 0)],
        ...projection,
        frameViewport: desktopSafe,
        recenter: false,
      }),
    ).toBeUndefined();
  });

  it("centers a new world's parcel in the safe rect before following it", () => {
    const origin: WorldNavigationBounds = { min: [0, 0, 0], max: [0, 0, 0] };
    const start = createWorldNavigationState();
    const plan = planFollowConstruction({
      navigation: start,
      userNavigated: false,
      newWorld: true,
      recentered: false,
      bounds: [],
      ...projection,
      frameViewport: desktopSafe,
    });
    expect(plan.follow).toBeUndefined();
    expect(plan.centering?.type).toBe("frame_content");
    const centered = applyWorldNavigationCommand(start, plan.centering!);
    expect(centered.distance).toBe(start.distance);
    expect(centered.heading).toBe(start.heading);
    const ndc = worldNavigationProjectBounds(
      centered,
      origin,
      projection.viewportAspect,
      projection.verticalFovRadians,
    )!;
    expect(ndc.left).toBeCloseTo((desktopSafe.left + desktopSafe.right) / 2, 6);
    expect(ndc.top).toBeCloseTo((desktopSafe.bottom + desktopSafe.top) / 2, 6);
    // Once centered (or after following re-centered), it stays put.
    for (const [navigation, recentered] of [
      [centered, false],
      [start, true],
    ] as const)
      expect(
        planFollowConstruction({
          navigation,
          userNavigated: false,
          newWorld: true,
          recentered,
          bounds: [],
          ...projection,
          frameViewport: desktopSafe,
        }).centering,
      ).toBeUndefined();
    // Hidden seeds are followed from the centered pose.
    const following = planFollowConstruction({
      navigation: start,
      userNavigated: false,
      newWorld: true,
      recentered: false,
      bounds: [seed(-30, 0), seed(30, 0)],
      ...projection,
      frameViewport: desktopSafe,
    });
    expect(following.centering?.type).toBe("frame_content");
    expect(following.follow).toBeDefined();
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
