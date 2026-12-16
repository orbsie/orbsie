import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  LEVEL_LAYOUT_LIMITS,
  LEVEL_PHYSICS,
  LevelLayoutError,
  applyBuildLevelLayout,
  applyReviseLevelZone,
  buildLevelLayout,
  buildLevelLayoutCommandSchema,
  isOwnedLevelConnectorEntityId,
  isOwnedLevelZoneEntityId,
  levelConnectorGroupId,
  levelRootGroupId,
  levelZoneFloorEntityId,
  levelZoneGroupId,
  levelZonePropEntityId,
  reviseLevelLayout,
  reviseLevelZoneCommandSchema,
  tryApplyBuildLevelLayout,
  tryApplyReviseLevelZone,
  tryBuildLevelLayout,
  validateLevelLayout,
  verifyMaterializedLevelConnectivity,
  type BuildLevelLayoutCommandInput,
} from "../src/lib/level-layout";
import { decodeWorld, encodeWorld } from "../src/lib/export";
import { entityGeometry } from "../src/lib/geometry";
import { completeGenerationSurfaces } from "../src/lib/server/complete-generation-surfaces";
import {
  applyOperation,
  blankProject,
  committed,
  entitySchema,
  groupSchema,
  projectSchema,
  type Entity,
  type Project,
} from "../src/lib/protocol";
import { resolveSceneTransforms } from "../src/lib/scene-transform";
import { referencedSurfaceMaterialIds } from "../src/lib/surface-materials";

function makeProject(partial?: Partial<Project>): Project {
  return {
    ...blankProject(),
    ...partial,
  };
}

function sampleThreeZoneLevel(): BuildLevelLayoutCommandInput {
  return {
    type: "build_level_layout",
    id: "suntemple",
    label: "Sun Temple Grounds",
    origin: [12.5, 0, -8.25],
    seed: 1337,
    assetPolicy: "new-only",
    zones: [
      {
        id: "courtyard",
        label: "Entry Courtyard",
        center: [0, 0],
        elevation: 0,
        size: [8, 7],
        floor: { kind: "flat", color: "#9eb884" },
        walls: {
          sides: ["north", "south", "east", "west"],
          height: 2.6,
          thickness: 0.4,
          color: "#9aa1ad",
        },
        endpoints: [
          { id: "start", role: "spawn", offset: [-1.8, 0], marker: "pad" },
        ],
        dressing: {
          density: "sparse",
          count: 3,
          placement: "corners",
          kinds: ["pillar", "lamp", "bush"],
        },
      },
      {
        id: "terrace",
        label: "Stepped Terrace",
        center: [12.5, -2.5],
        elevation: 0.6,
        size: [7.5, 6.5],
        floor: {
          kind: "stepped",
          direction: "+x",
          topElevation: 0.9,
          steps: 5,
          traversal: "walk",
          color: "#b7aa8d",
          accentColor: "#d9cca8",
        },
        endpoints: [{ id: "mid", role: "checkpoint", offset: [0, 0] }],
        dressing: {
          density: "sparse",
          count: 2,
          placement: "perimeter",
          kinds: ["rock", "lamp"],
        },
      },
      {
        id: "sanctuary",
        label: "Upper Sanctuary",
        center: [23.5, 1.5],
        elevation: 1.8,
        size: [7, 7],
        floor: { kind: "flat", color: "#c9b896" },
        walls: {
          sides: ["north", "east", "south", "west"],
          height: 2.8,
          thickness: 0.4,
          color: "#8792a3",
        },
        endpoints: [
          { id: "finish", role: "goal", offset: [1.5, 0], marker: "beacon" },
        ],
        dressing: {
          density: "sparse",
          count: 2,
          placement: "corners",
          kinds: ["crystal", "pillar"],
        },
      },
    ],
    connectors: [
      {
        id: "entry-stairs",
        label: "Courtyard Stairs",
        from: { zoneId: "courtyard", edge: "east", offset: 0 },
        to: { zoneId: "terrace", edge: "west", offset: 0 },
        kind: "stairs",
        traversal: "walk",
        width: 2.2,
      },
      {
        id: "sanctuary-steps",
        label: "Sanctuary Ascent",
        from: { zoneId: "terrace", edge: "east", offset: 0 },
        to: { zoneId: "sanctuary", edge: "west", offset: 0 },
        kind: "stairs",
        traversal: "jump",
        stepCount: 2,
        width: 2.2,
      },
    ],
    routes: [
      {
        id: "main",
        from: "start",
        waypoints: ["mid"],
        to: "finish",
        mode: "jump",
        requireReturn: true,
      },
      {
        id: "walk-to-mid",
        from: "start",
        to: "mid",
        mode: "walk",
        requireReturn: true,
      },
    ],
  };
}

describe("non-grid spatial level composer", () => {
  it("exports strict Zod schemas compatible with Zod v4 JSON Schema generation", () => {
    const buildSchema = buildLevelLayoutCommandSchema();
    const reviseSchema = reviseLevelZoneCommandSchema();

    const buildJsonInline = z.toJSONSchema(buildSchema, { reused: "inline" });
    const buildJsonShared = z.toJSONSchema(buildSchema, { reused: "ref" });
    const reviseJson = z.toJSONSchema(reviseSchema, { reused: "inline" });

    expect(buildJsonInline).toBeTypeOf("object");
    expect(buildJsonShared).toBeTypeOf("object");
    expect(reviseJson).toBeTypeOf("object");

    expect(buildSchema.safeParse(sampleThreeZoneLevel()).success).toBe(true);
    // Rejects unknown properties, '--' in identifiers, and self-connectors.
    expect(
      buildSchema.safeParse({ ...sampleThreeZoneLevel(), unexpected: true })
        .success,
    ).toBe(false);
    expect(
      buildSchema.safeParse({ ...sampleThreeZoneLevel(), id: "bad--id" })
        .success,
    ).toBe(false);
    expect(
      reviseSchema.safeParse({
        type: "revise_level_zone",
        levelId: "suntemple",
        zoneId: "terrace",
        zone: {
          id: "wrong-id",
          label: "Mismatch",
          center: [0, 0],
          size: [4, 4],
        },
      }).success,
    ).toBe(false);
  });

  it("materializes protocol-valid groups and ready entities compatible with scene graph and share/export encoding", () => {
    const built = buildLevelLayout(sampleThreeZoneLevel());

    expect(built.report.ok).toBe(true);
    expect(built.report.unreachableZones).toEqual([]);
    expect(built.report.reachableZones).toEqual([
      "courtyard",
      "terrace",
      "sanctuary",
    ]);
    expect(built.report.routes.every((r) => r.reachable)).toBe(true);
    expect(built.report.routes[0].traversedZones).toEqual([
      "courtyard",
      "terrace",
      "sanctuary",
    ]);
    expect(built.report.routes[0].traversedConnectors).toEqual([
      "entry-stairs",
      "sanctuary-steps",
    ]);

    for (const group of built.groups) {
      expect(groupSchema.safeParse(group).success).toBe(true);
    }
    for (const entity of built.entities) {
      expect(entitySchema.safeParse(entity).success).toBe(true);
      expect(entity.stage).toBe("ready");
      expect(entity.assetPolicy).toBe("new-only");
      expect(entity.geometry?.kind).not.toBe("asset");
      expect(entity.geometry?.kind).not.toBe("generated");
    }

    const project = makeProject({
      groups: built.groups,
      entities: built.entities,
    });
    const parsedProject = projectSchema.parse(project);
    expect(resolveSceneTransforms(parsedProject).entities.size).toBe(
      built.entities.length,
    );

    // Must survive committed() and encodeWorld()/decodeWorld() offline serialization!
    const snapshot = committed(parsedProject);
    const decoded = decodeWorld(encodeWorld(snapshot));
    expect(decoded.groups).toEqual(snapshot.groups);
    expect(decoded.entities).toEqual(snapshot.entities);
  });

  it("supports arbitrary non-grid world placement, diagonal bridges, radial stepped terrain, and stacked multi-story zones", () => {
    const built = buildLevelLayout({
      type: "build_level_layout",
      id: "citadel",
      label: "Sky Citadel",
      origin: [-41.3, 0, 27.6],
      seed: 99,
      zones: [
        {
          id: "plaza",
          label: "Lower Plaza",
          center: [0, 0],
          elevation: 0,
          size: [8.4, 7.2],
          rotationY: 0.42, // open rotated zone is allowed
          floor: { kind: "flat", color: "#8ba878" },
          endpoints: [{ id: "entry", role: "spawn", offset: [0, 0] }],
        },
        {
          id: "ziggurat",
          label: "Radial Ziggurat",
          center: [12.3, 5.7],
          elevation: 0,
          size: [10, 10],
          floor: {
            kind: "stepped",
            direction: "radial",
            topElevation: 1.5,
            steps: 3,
            traversal: "jump",
            color: "#b49f7d",
          },
          endpoints: [{ id: "summit", role: "checkpoint", offset: [0, 0] }],
        },
        {
          id: "balcony",
          label: "Overhanging Balcony",
          // Overlaps plaza horizontally, stacked safely above minHeadroom!
          center: [0.5, 0.2],
          elevation: 2.2,
          size: [4.5, 4.5],
          floor: { kind: "flat", color: "#c9c0aa", thickness: 0.35 },
          endpoints: [{ id: "crown", role: "goal", offset: [0, 0] }],
        },
      ],
      connectors: [
        {
          id: "diag-bridge",
          from: { zoneId: "plaza", edge: "auto" },
          to: { zoneId: "ziggurat", edge: "auto" },
          kind: "bridge",
          traversal: "walk",
          width: 2.4,
          curbs: true,
        },
        {
          id: "sky-stones",
          from: { zoneId: "ziggurat", edge: "west" },
          to: { zoneId: "balcony", edge: "east" },
          kind: "stepping-stones",
          traversal: "jump",
          stepCount: 4,
          padLength: 1.2,
          width: 1.8,
        },
      ],
      routes: [
        {
          id: "ascent",
          from: "entry",
          waypoints: ["summit"],
          to: "crown",
          mode: "jump",
        },
      ],
    });

    expect(built.report.ok).toBe(true);
    expect(built.report.endpoints.summit.worldPosition[1]).toBeCloseTo(1.5, 3);
    expect(built.report.endpoints.crown.playerSpawn[1]).toBeCloseTo(
      2.2 + LEVEL_PHYSICS.playerHalfHeight,
      3,
    );
    expect(
      projectSchema.safeParse(
        makeProject({ groups: built.groups, entities: built.entities }),
      ).success,
    ).toBe(true);
  });

  it("produces deterministic seeded dressing with stable per-zone IDs isolated across zones", () => {
    const specA = sampleThreeZoneLevel();
    const first = buildLevelLayout(specA);
    const second = buildLevelLayout(specA);
    expect(first.groups).toEqual(second.groups);
    expect(first.entities).toEqual(second.entities);

    const courtyardProps = first.entities.filter((e) =>
      e.id.startsWith("suntemple--z-courtyard--prop-"),
    );
    expect(courtyardProps.length).toBeGreaterThan(0);
    expect(courtyardProps[0].id).toBe(
      levelZonePropEntityId("suntemple", "courtyard", 0),
    );

    // Changing terrace dressing seed must NOT change courtyard or sanctuary dressing!
    const modifiedTerrace = structuredClone(specA);
    modifiedTerrace.zones[1].dressing = {
      ...modifiedTerrace.zones[1].dressing!,
      seed: 987654,
      kinds: ["crystal", "flower"],
      count: 3,
    };
    const third = buildLevelLayout(modifiedTerrace);
    const courtyardPropsAfter = third.entities.filter((e) =>
      e.id.startsWith("suntemple--z-courtyard--prop-"),
    );
    const sanctuaryPropsBefore = first.entities.filter((e) =>
      e.id.startsWith("suntemple--z-sanctuary--prop-"),
    );
    const sanctuaryPropsAfter = third.entities.filter((e) =>
      e.id.startsWith("suntemple--z-sanctuary--prop-"),
    );
    expect(courtyardPropsAfter).toEqual(courtyardProps);
    expect(sanctuaryPropsAfter).toEqual(sanctuaryPropsBefore);

    // Changing global seed alters dressing deterministically.
    const differentSeed = buildLevelLayout({ ...specA, seed: 424242 });
    const courtyardPropsDiffSeed = differentSeed.entities.filter((e) =>
      e.id.startsWith("suntemple--z-courtyard--prop-"),
    );
    expect(courtyardPropsDiffSeed).not.toEqual(courtyardProps);
  });

  it.each([false, true])(
    "preserves zone-prop decals only when their target remains (retain: %s)",
    (retain) => {
      const built = buildLevelLayout(sampleThreeZoneLevel());
      const project = makeProject({
        groups: built.groups,
        entities: built.entities,
      });
      const targetId = levelZonePropEntityId("suntemple", "courtyard", 0);
      const stamped = applyOperation(
        project,
        {
          version: 1,
          projectId: project.id,
          runId: "decal",
          operationId: "decal",
          sequence: 1,
          baseRevision: project.revision,
          command: {
            type: "set_surface_decal",
            id: "courtyard-mark",
            label: "Courtyard mark",
            targetId,
            position: [0, 0, 0],
            normal: [0, 1, 0],
            shape: "ellipse",
            width: 0.25,
            height: 0.1,
            color: "#ff7700",
          },
        },
        { runId: "decal", sequence: 0, seen: new Set() },
      ).project;
      const zone = built.spec.zones[0];
      const revised = reviseLevelLayout(built.spec, stamped, {
        type: "revise_level_zone",
        levelId: "suntemple",
        zoneId: "courtyard",
        zone: { ...zone, dressing: retain ? zone.dressing : undefined },
      }).change;
      expect(revised.entities.some(({ id }) => id === targetId)).toBe(retain);
      const mark = revised.entities.find(({ id }) => id === "courtyard-mark");
      if (retain)
        expect(mark).toBe(
          stamped.entities.find(({ id }) => id === "courtyard-mark"),
        );
      else expect(mark).toBeUndefined();
    },
  );

  it("supports safe isolated spec-backed zone revision preserving other zones and authored objects", () => {
    const initialSpec = sampleThreeZoneLevel();
    const authoredRootProp: Entity = {
      id: "hero-statue",
      label: "Hero Statue",
      position: [-20, 0, 20],
      scale: [1, 1, 1],
      color: "#d4af37",
      geometry: { kind: "crystal", detail: "refined" },
      behavior: { type: "collect" },
      stage: "ready",
    };
    const baseProject = makeProject({ entities: [authoredRootProp] });
    const builtChange = applyBuildLevelLayout(baseProject, initialSpec);
    const builtSpec = buildLevelLayout(initialSpec).spec;

    // Place a user-authored collectible INSIDE the zone we are about to revise!
    const authoredInsideZone: Entity = {
      id: "terrace-relic",
      label: "Terrace Relic",
      parentId: levelZoneGroupId("suntemple", "terrace"),
      position: [0, 0.8, 1.5],
      scale: [0.8, 0.8, 0.8],
      color: "#ffbe4f",
      geometry: { kind: "crystal", detail: "refined" },
      behavior: { type: "collect" },
      stage: "ready",
    };
    const projectWithLevel: Project = {
      ...baseProject,
      groups: builtChange.groups,
      entities: [...builtChange.entities, authoredInsideZone],
      game: {
        variables: [],
        rules: [
          {
            id: "collect-relic",
            trigger: { type: "collect", entityId: "terrace-relic" },
            conditions: [],
            actions: [{ type: "add_score", amount: 10 }],
          },
        ],
      },
    };

    const untouchedCourtyardGroup = projectWithLevel.groups!.find(
      (g) => g.id === levelZoneGroupId("suntemple", "courtyard"),
    )!;
    const untouchedSanctuaryGroup = projectWithLevel.groups!.find(
      (g) => g.id === levelZoneGroupId("suntemple", "sanctuary"),
    )!;
    const untouchedCourtyardEntities = projectWithLevel.entities.filter((e) =>
      isOwnedLevelZoneEntityId("suntemple", "courtyard", e.id),
    );
    const untouchedSanctuaryEntities = projectWithLevel.entities.filter((e) =>
      isOwnedLevelZoneEntityId("suntemple", "sanctuary", e.id),
    );

    // Revise ONLY `terrace`: change elevation slightly (0.6 -> 0.52), restyle floor,
    // add dressing, and keep endpoints & connectors valid.
    const revised = reviseLevelLayout(builtSpec, projectWithLevel, {
      type: "revise_level_zone",
      levelId: "suntemple",
      zoneId: "terrace",
      zone: {
        ...builtSpec.zones[1],
        label: "Sunlit Terrace",
        elevation: 0.52,
        floor: {
          kind: "stepped",
          direction: "+x",
          topElevation: 0.82,
          steps: 5,
          traversal: "walk",
          color: "#d4b483",
          accentColor: "#efe2c0",
        },
        dressing: {
          seed: 555,
          density: "medium",
          count: 4,
          placement: "perimeter",
          kinds: ["lamp", "flower"],
          solid: false,
        },
      },
    });

    expect(revised.change.report.ok).toBe(true);
    expect(revised.change.updatedZoneIds).toEqual(["terrace"]);

    // Untouched zones kept STRICTLY identical (same object references!).
    expect(
      revised.change.groups.find((g) => g.id === untouchedCourtyardGroup.id),
    ).toBe(untouchedCourtyardGroup);
    expect(
      revised.change.groups.find((g) => g.id === untouchedSanctuaryGroup.id),
    ).toBe(untouchedSanctuaryGroup);
    expect(
      revised.change.entities.filter((e) =>
        isOwnedLevelZoneEntityId("suntemple", "courtyard", e.id),
      ),
    ).toEqual(untouchedCourtyardEntities);
    expect(
      revised.change.entities.filter((e) =>
        isOwnedLevelZoneEntityId("suntemple", "sanctuary", e.id),
      ),
    ).toEqual(untouchedSanctuaryEntities);

    // Both root authored entity and authored entity parented inside revised zone preserved!
    expect(revised.change.entities.find((e) => e.id === "hero-statue")).toBe(
      authoredRootProp,
    );
    expect(revised.change.entities.find((e) => e.id === "terrace-relic")).toBe(
      authoredInsideZone,
    );

    // Resulting project passes strict projectSchema validation.
    expect(
      projectSchema.safeParse({
        ...projectWithLevel,
        groups: revised.change.groups,
        entities: revised.change.entities,
      }).success,
    ).toBe(true);
  });

  it("supports project-only zone revision (without external LevelSpec) while preserving seed, assetPolicy, untouched zones, and authored objects", () => {
    const spec: BuildLevelLayoutCommandInput = {
      type: "build_level_layout",
      id: "harbor",
      label: "Harbor Docks",
      seed: 777,
      assetPolicy: "new-only",
      zones: [
        {
          id: "pier",
          label: "West Pier",
          center: [0, 0],
          elevation: 0,
          size: [6, 6],
          endpoints: [{ id: "dock-start", role: "spawn", offset: [0, 0] }],
        },
        {
          id: "market",
          label: "Market Deck",
          center: [10, 0],
          elevation: 0,
          size: [6, 6],
          endpoints: [{ id: "dock-goal", role: "goal", offset: [0, 0] }],
          dressing: { density: "sparse", count: 2, kinds: ["crate", "lamp"] },
        },
      ],
      connectors: [
        {
          id: "gangplank",
          from: { zoneId: "pier", edge: "east" },
          to: { zoneId: "market", edge: "west" },
          kind: "bridge",
          traversal: "walk",
          width: 2.2,
        },
      ],
    };

    const base = makeProject();
    const applied = applyBuildLevelLayout(base, spec);
    const authoredSign: Entity = {
      id: "market-sign",
      label: "Market Sign",
      parentId: levelZoneGroupId("harbor", "market"),
      position: [1.5, 0, 1.8],
      scale: [1, 1, 1],
      color: "#aa6633",
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          {
            shape: "box",
            position: [0, 0.5, 0],
            scale: [0.4, 1, 0.2],
            color: "#aa6633",
          },
        ],
      },
      behavior: { type: "static" },
      stage: "ready",
    };
    const project: Project = {
      ...base,
      groups: applied.groups,
      entities: [...applied.entities, authoredSign],
    };

    const pierEntitiesBefore = project.entities.filter((e) =>
      isOwnedLevelZoneEntityId("harbor", "pier", e.id),
    );
    const gangplankBefore = project.entities.filter((e) =>
      isOwnedLevelConnectorEntityId("harbor", "gangplank", e.id),
    );

    // Revise `market` directly on the Project with NO `currentSpec`!
    const revision = applyReviseLevelZone(project, {
      type: "revise_level_zone",
      levelId: "harbor",
      zoneId: "market",
      zone: {
        id: "market",
        label: "Walled Market",
        center: [10, 0],
        elevation: 0,
        size: [6, 6],
        floor: { kind: "flat", color: "#c2a878" },
        walls: {
          sides: ["north", "south", "east", "west"],
          height: 2.4,
          thickness: 0.4,
          color: "#808b99",
        },
        endpoints: [{ id: "dock-goal", role: "goal", offset: [1, 0] }],
        dressing: {
          density: "medium",
          count: 3,
          kinds: ["lamp", "crate"],
          placement: "corners",
        },
      },
      routes: [
        {
          id: "harbor-walk",
          from: "dock-start",
          to: "dock-goal",
          mode: "walk",
        },
      ],
    });

    expect(revision.report.ok).toBe(true);
    // Untouched zone and untouched connector preserved verbatim!
    expect(
      revision.entities.filter((e) =>
        isOwnedLevelZoneEntityId("harbor", "pier", e.id),
      ),
    ).toEqual(pierEntitiesBefore);
    expect(
      revision.entities.filter((e) =>
        isOwnedLevelConnectorEntityId("harbor", "gangplank", e.id),
      ),
    ).toEqual(gangplankBefore);
    // Authored object inside revised zone preserved!
    expect(revision.entities.find((e) => e.id === "market-sign")).toBe(
      authoredSign,
    );
    // assetPolicy recovered from rootGroup anchor!
    const revisedMarketEntities = revision.entities.filter((e) =>
      isOwnedLevelZoneEntityId("harbor", "market", e.id),
    );
    expect(
      revisedMarketEntities.every((e) => e.assetPolicy === "new-only"),
    ).toBe(true);
    // Doorway automatically carved on market's west wall for untouched gangplank!
    const westWallSegments = revisedMarketEntities.filter((e) =>
      e.id.includes("--wall-w-"),
    );
    expect(westWallSegments.length).toBe(2);

    // Raising market by +3 m in project-only mode WITHOUT updating gangplank must fail!
    const broken = tryApplyReviseLevelZone(project, {
      type: "revise_level_zone",
      levelId: "harbor",
      zoneId: "market",
      zone: {
        id: "market",
        label: "Floating Market",
        center: [10, 0],
        elevation: 3,
        size: [6, 6],
        endpoints: [{ id: "dock-goal", role: "goal", offset: [0, 0] }],
      },
    });
    expect(broken.ok).toBe(false);
    if (!broken.ok) {
      expect(broken.error.code).toBe("route-broken-by-revision");
    }
  });

  it("rejects zone revisions that break routes, remove game-referenced entities, or mutate untouched walled zones", () => {
    const spec = sampleThreeZoneLevel();
    const built = buildLevelLayout(spec);
    const project = makeProject({
      groups: built.groups,
      entities: built.entities,
      game: {
        variables: [],
        rules: [
          {
            id: "touch-floor",
            trigger: {
              type: "collision",
              entityId: levelZoneFloorEntityId("suntemple", "courtyard"),
            },
            conditions: [],
            actions: [{ type: "add_score", amount: 1 }],
          },
        ],
      },
    });

    // 1. Removing the `mid` waypoint breaks route `main`!
    const missingWaypoint = tryApplyReviseLevelZone(
      project,
      {
        type: "revise_level_zone",
        levelId: "suntemple",
        zoneId: "terrace",
        zone: {
          ...built.spec.zones[1],
          endpoints: [],
        },
      },
      { currentSpec: built.spec },
    );
    expect(missingWaypoint.ok).toBe(false);
    if (!missingWaypoint.ok) {
      expect(missingWaypoint.error.code).toBe("route-broken-by-revision");
    }

    // 2. Raising terrace too high makes walk stairs too steep!
    const tooSteep = tryApplyReviseLevelZone(
      project,
      {
        type: "revise_level_zone",
        levelId: "suntemple",
        zoneId: "terrace",
        zone: {
          ...built.spec.zones[1],
          elevation: 5,
          floor: {
            kind: "stepped",
            direction: "+x",
            topElevation: 5.3,
            steps: 5,
            traversal: "walk",
          },
        },
      },
      { currentSpec: built.spec },
    );
    expect(tooSteep.ok).toBe(false);
    if (!tooSteep.ok) {
      expect(tooSteep.error.code).toBe("steep-connector");
      expect(tooSteep.issues[0].remediation).toBeTruthy();
    }

    // 3. Converting courtyard from flat -> stepped deletes courtyard--floor referenced by game!
    const breaksGameRef = tryApplyReviseLevelZone(
      project,
      {
        type: "revise_level_zone",
        levelId: "suntemple",
        zoneId: "courtyard",
        zone: {
          ...built.spec.zones[0],
          floor: {
            kind: "stepped",
            direction: "+x",
            topElevation: 0.14,
            steps: 3,
            traversal: "walk",
          },
        },
      },
      { currentSpec: built.spec },
    );
    expect(breaksGameRef.ok).toBe(false);
    if (!breaksGameRef.ok) {
      expect(breaksGameRef.error.code).toBe("referenced-entity-removed");
      expect(breaksGameRef.issues[0].entityIds).toContain(
        levelZoneFloorEntityId("suntemple", "courtyard"),
      );
    }

    // 4. Changing connector attachment offset on untouched walled `courtyard` is rejected!
    const mutatesUntouchedWall = tryApplyReviseLevelZone(
      project,
      {
        type: "revise_level_zone",
        levelId: "suntemple",
        zoneId: "terrace",
        zone: built.spec.zones[1],
        connectors: [
          {
            ...built.spec.connectors[0],
            from: { zoneId: "courtyard", edge: "east", offset: 1.4 },
          },
        ],
      },
      { currentSpec: built.spec },
    );
    expect(mutatesUntouchedWall.ok).toBe(false);
    if (!mutatesUntouchedWall.ok) {
      expect(mutatesUntouchedWall.error.code).toBe(
        "untouched-zone-wall-conflict",
      );
    }
  });

  it("rejects disconnected zones, below-ground floors, rotated solid walls, overlapping zones, and impossible physics with actionable typed errors", () => {
    // Disconnected zone
    const disconnected = validateLevelLayout({
      id: "island",
      label: "Disconnected",
      zones: [
        { id: "a", label: "Room A", center: [0, 0], size: [5, 5] },
        { id: "b", label: "Room B", center: [12, 0], size: [5, 5] },
      ],
      connectors: [],
    });
    expect(disconnected.ok).toBe(false);
    if (!disconnected.ok) {
      expect(disconnected.error.code).toBe("disconnected-zone");
      expect(disconnected.issues[0].zoneId).toBe("b");
    }

    // Below ground plane
    const belowGround = tryBuildLevelLayout({
      id: "pit",
      label: "Submerged",
      origin: [0, 0, 0],
      zones: [
        {
          id: "low",
          label: "Low",
          center: [0, 0],
          elevation: -1,
          size: [5, 5],
        },
      ],
    });
    expect(belowGround.ok).toBe(false);
    if (!belowGround.ok) {
      expect(belowGround.error.code).toBe("below-ground-plane");
    }

    // Rotated solid wall collider incompatibility
    const rotatedSolidWall = tryBuildLevelLayout({
      id: "skew",
      label: "Skewed",
      zones: [
        {
          id: "room",
          label: "Skewed Room",
          center: [0, 0],
          size: [6, 6],
          rotationY: Math.PI / 4,
          walls: { sides: ["north", "east"], collider: "solid" },
        },
      ],
    });
    expect(rotatedSolidWall.ok).toBe(false);
    if (!rotatedSolidWall.ok) {
      expect(rotatedSolidWall.error.code).toBe(
        "rotated-solid-collider-unsupported",
      );
    }

    // Same rotated zone succeeds when walls are decorative
    expect(
      tryBuildLevelLayout({
        id: "skew-ok",
        label: "Skewed Open",
        zones: [
          {
            id: "room",
            label: "Skewed Room",
            center: [0, 0],
            size: [6, 6],
            rotationY: Math.PI / 4,
            walls: { sides: ["north", "east"], collider: "decorative" },
          },
        ],
      }).ok,
    ).toBe(true);

    // Overlapping zones at same height
    const overlapping = tryBuildLevelLayout({
      id: "clash",
      label: "Overlap",
      zones: [
        { id: "a", label: "A", center: [0, 0], size: [6, 6] },
        { id: "b", label: "B", center: [4, 0], size: [6, 6] },
      ],
      connectors: [
        {
          id: "t",
          from: { zoneId: "a", edge: "east" },
          to: { zoneId: "b", edge: "west" },
          kind: "threshold",
        },
      ],
    });
    expect(overlapping.ok).toBe(false);
    if (!overlapping.ok) {
      expect(overlapping.error.code).toBe("overlapping-zones");
    }

    // Bridge elevation mismatch in walk mode
    const bridgeMismatch = tryBuildLevelLayout({
      id: "cliff",
      label: "Cliff",
      zones: [
        { id: "a", label: "Low", center: [0, 0], elevation: 0, size: [4, 4] },
        {
          id: "b",
          label: "High",
          center: [8, 0],
          elevation: 1.5,
          size: [4, 4],
        },
      ],
      connectors: [
        {
          id: "br",
          from: { zoneId: "a", edge: "east" },
          to: { zoneId: "b", edge: "west" },
          kind: "bridge",
          traversal: "walk",
        },
      ],
    });
    expect(bridgeMismatch.ok).toBe(false);
    if (!bridgeMismatch.ok) {
      expect(bridgeMismatch.error.code).toBe("elevation-mismatch");
    }

    // Walk stairs with insufficient horizontal run (tread < 0.20 m)
    const crampedStairs = tryBuildLevelLayout({
      id: "cramped",
      label: "Cramped Stairs",
      zones: [
        { id: "a", label: "A", center: [0, 0], elevation: 0, size: [4, 4] },
        { id: "b", label: "B", center: [5.2, 0], elevation: 0.9, size: [4, 4] },
      ],
      connectors: [
        {
          id: "st",
          from: { zoneId: "a", edge: "east" },
          to: { zoneId: "b", edge: "west" },
          kind: "stairs",
          traversal: "walk",
        },
      ],
    });
    expect(crampedStairs.ok).toBe(false);
    if (!crampedStairs.ok) {
      expect(crampedStairs.error.code).toBe("steep-connector");
      expect(crampedStairs.issues[0].measured?.minSpan).toBeGreaterThan(1.2);
    }

    // Stepping stones gap exceeding kinematic maxSafeJumpGap
    const hugeGap = tryBuildLevelLayout({
      id: "chasm",
      label: "Wide Chasm",
      zones: [
        { id: "a", label: "A", center: [0, 0], elevation: 0, size: [4, 4] },
        { id: "b", label: "B", center: [16, 0], elevation: 0, size: [4, 4] },
      ],
      connectors: [
        {
          id: "stones",
          from: { zoneId: "a", edge: "east" },
          to: { zoneId: "b", edge: "west" },
          kind: "stepping-stones",
          stepCount: 1,
          padLength: 1,
        },
      ],
    });
    expect(hugeGap.ok).toBe(false);
    if (!hugeGap.ok) {
      expect(hugeGap.error.code).toBe("unreachable-gap");
    }

    // Bounce stepping stones still check hop 0 against normal jump rise (<= 1.0 m)
    const unreachableBounceEntry = tryBuildLevelLayout({
      id: "highbounce",
      label: "Unreachable Bounce",
      zones: [
        { id: "a", label: "A", center: [0, 0], elevation: 0, size: [4, 4] },
        { id: "b", label: "B", center: [10, 0], elevation: 2.8, size: [4, 4] },
      ],
      connectors: [
        {
          id: "pads",
          from: { zoneId: "a", edge: "east" },
          to: { zoneId: "b", edge: "west" },
          kind: "stepping-stones",
          stepCount: 1,
          padLength: 1.4,
          bounce: true,
        },
      ],
    });
    expect(unreachableBounceEntry.ok).toBe(false);
    if (!unreachableBounceEntry.ok) {
      expect(unreachableBounceEntry.error.code).toBe("unreachable-elevation");
    }

    // Upward drop rejected
    const upwardDrop = tryBuildLevelLayout({
      id: "updrop",
      label: "Upward Drop",
      zones: [
        { id: "a", label: "A", center: [0, 0], elevation: 0, size: [4, 4] },
        { id: "b", label: "B", center: [5, 0], elevation: 1.5, size: [4, 4] },
      ],
      connectors: [
        {
          id: "d",
          from: { zoneId: "a", edge: "east" },
          to: { zoneId: "b", edge: "west" },
          kind: "drop",
        },
      ],
    });
    expect(upwardDrop.ok).toBe(false);
    if (!upwardDrop.ok) {
      expect(upwardDrop.error.code).toBe("invalid-drop-direction");
    }

    // Softlock pit (one-way drop with no exit and no goal) rejected unless allowDeadEnd
    const softlock = tryBuildLevelLayout({
      id: "trap",
      label: "Trap Room",
      zones: [
        {
          id: "top",
          label: "Top",
          center: [0, 0],
          elevation: 2,
          size: [4, 4],
          endpoints: [{ id: "s", role: "spawn" }],
        },
        {
          id: "pit",
          label: "Pit",
          center: [4.5, 0],
          elevation: 0,
          size: [4, 4],
        },
      ],
      connectors: [
        {
          id: "drop-in",
          from: { zoneId: "top", edge: "east" },
          to: { zoneId: "pit", edge: "west" },
          kind: "drop",
        },
      ],
    });
    expect(softlock.ok).toBe(false);
    if (!softlock.ok) {
      expect(softlock.error.code).toBe("softlock-zone");
    }

    // Walk-only route across a jump-only stepping-stones connector rejected with helpful hint
    const modeMismatch = tryBuildLevelLayout({
      id: "walkfail",
      label: "Walk Mismatch",
      zones: [
        {
          id: "a",
          label: "A",
          center: [0, 0],
          size: [4, 4],
          endpoints: [{ id: "s", role: "spawn" }],
        },
        {
          id: "b",
          label: "B",
          center: [9, 0],
          size: [4, 4],
          endpoints: [{ id: "g", role: "goal" }],
        },
      ],
      connectors: [
        {
          id: "stones",
          from: { zoneId: "a", edge: "east" },
          to: { zoneId: "b", edge: "west" },
          kind: "stepping-stones",
          stepCount: 2,
          padLength: 1.2,
        },
      ],
      routes: [{ id: "walk-only", from: "s", to: "g", mode: "walk" }],
    });
    expect(modeMismatch.ok).toBe(false);
    if (!modeMismatch.ok) {
      expect(modeMismatch.error.code).toBe("unreachable-route");
      expect(modeMismatch.issues[0].remediation).toContain("jump");
    }
  });

  it("detects existing authored solid obstacles blocking a room interior, doorway, or connector corridor", () => {
    const levelCmd: BuildLevelLayoutCommandInput = {
      type: "build_level_layout",
      id: "hall",
      label: "Blocked Hall Test",
      zones: [
        {
          id: "west",
          label: "West Room",
          center: [0, 0],
          elevation: 0,
          size: [6, 6],
          endpoints: [{ id: "s", role: "spawn", offset: [-1.5, 0] }],
        },
        {
          id: "east",
          label: "East Room",
          center: [10, 0],
          elevation: 0,
          size: [6, 6],
          endpoints: [{ id: "g", role: "goal", offset: [1.5, 0] }],
        },
      ],
      connectors: [
        {
          id: "bridge",
          from: { zoneId: "west", edge: "east" },
          to: { zoneId: "east", edge: "west" },
          kind: "bridge",
          traversal: "walk",
          width: 2.2,
        },
      ],
      routes: [{ id: "r1", from: "s", to: "g", mode: "walk" }],
    };

    // Authored giant solid wall placed directly across the bridge at x=5!
    const bridgeBlocker: Entity = {
      id: "authored-barricade",
      label: "Barricade",
      position: [5, 1.2, 0],
      scale: [1, 1, 1],
      color: "#aa3333",
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          {
            shape: "box",
            position: [0, 0, 0],
            scale: [0.6, 2.4, 4],
            color: "#aa3333",
          },
        ],
      },
      behavior: { type: "solid" },
      stage: "ready",
    };

    const blockedBridge = tryApplyBuildLevelLayout(
      makeProject({ entities: [bridgeBlocker] }),
      levelCmd,
    );
    expect(blockedBridge.ok).toBe(false);
    if (!blockedBridge.ok) {
      expect(blockedBridge.error.code).toBe("connector-obstructed");
      expect(blockedBridge.issues[0].entityIds).toContain("authored-barricade");
    }

    // Authored solid divider wall splitting West Room right between spawn (-1.5) and east doorway (+3)!
    const roomDivider: Entity = {
      id: "authored-divider",
      label: "Room Divider",
      position: [0.5, 1.2, 0],
      scale: [1, 1, 1],
      color: "#aa3333",
      geometry: {
        kind: "custom",
        detail: "refined",
        parts: [
          {
            shape: "box",
            position: [0, 0, 0],
            scale: [0.5, 2.4, 6.4],
            color: "#aa3333",
          },
        ],
      },
      behavior: { type: "solid" },
      stage: "ready",
    };

    const blockedInterior = tryApplyBuildLevelLayout(
      makeProject({ entities: [roomDivider] }),
      levelCmd,
    );
    expect(blockedInterior.ok).toBe(false);
    if (!blockedInterior.ok) {
      expect(["disconnected-zone", "unreachable-route"]).toContain(
        blockedInterior.error.code,
      );
    }
  });

  it("rejects incompatible solid-platform colliders directly in the materialized verifier and enforces duplicate ID & entity limits", () => {
    const built = buildLevelLayout({
      id: "solo",
      label: "Solo Pad",
      zones: [
        {
          id: "pad",
          label: "Pad",
          center: [0, 0],
          size: [5, 5],
          endpoints: [{ id: "s", role: "spawn" }],
        },
      ],
    });

    // Mutate floor behavior to 'solid' — verifier must catch this incompatible collider!
    const brokenEntities = built.entities.map((e) =>
      e.id === levelZoneFloorEntityId("solo", "pad")
        ? { ...e, behavior: { type: "solid" as const } }
        : e,
    );
    const badReport = verifyMaterializedLevelConnectivity({
      groups: built.groups,
      entities: brokenEntities,
      zones: [
        {
          zoneId: "pad",
          groupId: levelZoneGroupId("solo", "pad"),
          worldCenter: [0, 0],
          width: 5,
          depth: 5,
          rotationY: 0,
          floorEntityIds: [levelZoneFloorEntityId("solo", "pad")],
          minSurfaceY: LEVEL_PHYSICS.floorGroundClearance,
          maxSurfaceY: LEVEL_PHYSICS.floorGroundClearance,
          internalTraversal: "walk",
        },
      ],
      endpoints: [
        {
          id: "s",
          zoneId: "pad",
          role: "spawn",
          worldPosition: [0, LEVEL_PHYSICS.floorGroundClearance, 0],
          playerSpawn: [
            0,
            LEVEL_PHYSICS.floorGroundClearance + LEVEL_PHYSICS.playerHalfHeight,
            0,
          ],
        },
      ],
      connectors: [],
      routes: [],
    });
    expect(badReport.ok).toBe(false);
    expect(badReport.issues[0].code).toBe("incompatible-collider");

    // Duplicate scene ID check on applyBuildLevelLayout
    const existing = makeProject({
      groups: [
        {
          id: levelRootGroupId("solo"),
          label: "Existing",
          position: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
    });
    const dup = tryApplyBuildLevelLayout(existing, {
      type: "build_level_layout",
      id: "solo",
      label: "Solo",
      zones: [{ id: "pad", label: "Pad", center: [0, 0], size: [5, 5] }],
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.error.code).toBe("duplicate-scene-id");
    }

    // Entity limit enforcement (existing 159 entities + 2-entity level = 161 > 160)
    const manyEntities: Entity[] = Array.from({ length: 159 }, (_, i) => ({
      id: `filler-${i}`,
      label: `Filler ${i}`,
      position: [100 + i * 2, 0, 100],
      scale: [1, 1, 1],
      color: "#669966",
      geometry: { kind: "flower", detail: "refined" },
      behavior: { type: "static" },
      stage: "ready",
    }));
    const overLimit = tryApplyBuildLevelLayout(
      makeProject({ entities: manyEntities }),
      {
        type: "build_level_layout",
        id: "overflow",
        label: "Overflow",
        zones: [
          { id: "a", label: "A", center: [0, 0], size: [4, 4] },
          { id: "b", label: "B", center: [8, 0], size: [4, 4] },
        ],
        connectors: [
          {
            id: "br",
            from: { zoneId: "a", edge: "east" },
            to: { zoneId: "b", edge: "west" },
            kind: "bridge",
          },
        ],
      },
    );
    expect(overLimit.ok).toBe(false);
    if (!overLimit.ok) {
      expect(overLimit.error.code).toBe("entity-limit");
    }
    expect(LEVEL_LAYOUT_LIMITS.maxZones).toBe(16);
    expect(LevelLayoutError.name).toBe("LevelLayoutError");
    expect(levelConnectorGroupId("a", "b")).toBe("a--c-b");
  });

  it("supports PBR surface materials, flush walled thresholds, and one-way return enforcement", () => {
    const built = buildLevelLayout({
      type: "build_level_layout",
      id: "keep",
      label: "Stone Keep",
      zones: [
        {
          id: "west",
          label: "West Hall",
          center: [0, 0],
          elevation: 0,
          size: [6, 6],
          floor: {
            kind: "flat",
            color: "#9aa0a6",
            surface: { id: "split-slate", repeatMeters: 2, projection: "xz" },
          },
          walls: {
            sides: ["north", "south", "east", "west"],
            height: 2.6,
            thickness: 0.4,
            color: "#808690",
            surface: { id: "honed-basalt-blocks", repeatMeters: 2 },
          },
          endpoints: [{ id: "entry", role: "spawn", offset: [-1.2, 0] }],
        },
        {
          id: "east",
          label: "East Chamber",
          // Touches west hall flush at x = 3!
          center: [6, 0],
          elevation: 0,
          size: [6, 6],
          floor: { kind: "flat", color: "#a59b87" },
          walls: {
            sides: ["north", "south", "east", "west"],
            height: 2.6,
            thickness: 0.4,
            color: "#808690",
          },
          endpoints: [{ id: "exit", role: "goal", offset: [1.2, 0] }],
        },
      ],
      connectors: [
        {
          id: "archway",
          from: { zoneId: "west", edge: "east" },
          to: { zoneId: "east", edge: "west" },
          kind: "threshold",
          traversal: "walk",
          width: 2.2,
        },
      ],
      routes: [
        {
          id: "through-arch",
          from: "entry",
          to: "exit",
          mode: "walk",
          requireReturn: true,
        },
      ],
    });

    expect(built.report.ok).toBe(true);
    expect(referencedSurfaceMaterialIds(built.entities)).toEqual([
      "honed-basalt-blocks",
      "split-slate",
    ]);
    expect(
      projectSchema.safeParse(
        makeProject({ groups: built.groups, entities: built.entities }),
      ).success,
    ).toBe(true);

    // One-way drop with requireReturn: true must fail unreachable-route!
    const oneWayReturnFail = tryBuildLevelLayout({
      id: "dropcheck",
      label: "Drop Return Fail",
      zones: [
        {
          id: "high",
          label: "High",
          center: [0, 0],
          elevation: 2,
          size: [4, 4],
          endpoints: [{ id: "s", role: "spawn" }],
        },
        {
          id: "low",
          label: "Low",
          center: [4.4, 0],
          elevation: 0,
          size: [4, 4],
          endpoints: [{ id: "g", role: "goal" }],
        },
      ],
      connectors: [
        {
          id: "ledge",
          from: { zoneId: "high", edge: "east" },
          to: { zoneId: "low", edge: "west" },
          kind: "drop",
        },
      ],
      routes: [
        {
          id: "roundtrip",
          from: "s",
          to: "g",
          mode: "jump",
          requireReturn: true,
        },
      ],
    });
    expect(oneWayReturnFail.ok).toBe(false);
    if (!oneWayReturnFail.ok) {
      expect(oneWayReturnFail.error.code).toBe("unreachable-route");
    }

    // Rejects doorway out of bounds and backward connector angle.
    const badDoor = tryBuildLevelLayout({
      id: "baddoor",
      label: "Bad Door",
      zones: [
        { id: "a", label: "A", center: [0, 0], size: [3, 3] },
        { id: "b", label: "B", center: [8, 0], size: [3, 3] },
      ],
      connectors: [
        {
          id: "wide",
          from: { zoneId: "a", edge: "east", offset: 1.2 },
          to: { zoneId: "b", edge: "west", offset: 0 },
          kind: "bridge",
          width: 2,
        },
      ],
    });
    expect(badDoor.ok).toBe(false);
    if (!badDoor.ok) {
      expect(badDoor.error.code).toBe("doorway-out-of-bounds");
    }

    const backwardConn = tryBuildLevelLayout({
      id: "backwards",
      label: "Backwards",
      zones: [
        { id: "a", label: "A", center: [0, 0], size: [4, 4] },
        { id: "b", label: "B", center: [8, 0], size: [4, 4] },
      ],
      connectors: [
        {
          id: "wrong-edge",
          from: { zoneId: "a", edge: "west" },
          to: { zoneId: "b", edge: "west" },
          kind: "bridge",
          width: 2,
        },
      ],
    });
    expect(backwardConn.ok).toBe(false);
    if (!backwardConn.ok) {
      expect(backwardConn.error.code).toBe("connector-obstructed");
    }
  });

  it("preserves linked-copy references and accurately re-anchors project-only revisions against untouched stepped zones", () => {
    const initial: BuildLevelLayoutCommandInput = {
      type: "build_level_layout",
      id: "ridge",
      label: "Stepped Ridge",
      zones: [
        {
          id: "slope",
          label: "Terraced Approach",
          center: [0, 0],
          elevation: 0,
          size: [8, 6],
          floor: {
            kind: "stepped",
            direction: "+x",
            topElevation: 0.9,
            steps: 4,
            traversal: "jump",
          },
          endpoints: [{ id: "base", role: "spawn", offset: [-3, 0] }],
        },
        {
          id: "crest",
          label: "Crest",
          center: [10, 0],
          elevation: 0.9,
          size: [6, 6],
          endpoints: [{ id: "peak", role: "goal", offset: [0, 0] }],
          dressing: {
            density: "sparse",
            count: 2,
            placement: "corners",
            kinds: ["pillar"],
          },
        },
      ],
      connectors: [
        {
          id: "crest-bridge",
          from: { zoneId: "slope", edge: "east" },
          to: { zoneId: "crest", edge: "west" },
          kind: "bridge",
          traversal: "walk",
          width: 2.2,
        },
      ],
    };

    const base = makeProject();
    const applied = applyBuildLevelLayout(base, initial);
    const prop0 = applied.entities.find(
      (e) => e.id === levelZonePropEntityId("ridge", "crest", 0),
    )!;
    expect(prop0).toBeDefined();

    // Add a user-authored linked copy referencing crest's prop-0!
    const linkedCopy: Entity = {
      ...prop0,
      id: "linked-pillar",
      label: "Linked Pillar",
      parentId: undefined,
      position: [20, 0, 20],
      geometrySourceId: prop0.id,
    };
    const projectWithLink = projectSchema.parse({
      ...base,
      groups: applied.groups,
      entities: [...applied.entities, linkedCopy],
    });

    // Removing dressing in crest would orphan `linked-pillar` -> rejected!
    const breaksLink = tryApplyReviseLevelZone(projectWithLink, {
      type: "revise_level_zone",
      levelId: "ridge",
      zoneId: "crest",
      zone: {
        id: "crest",
        label: "Bare Crest",
        center: [10, 0],
        elevation: 0.9,
        size: [6, 6],
        endpoints: [{ id: "peak", role: "goal", offset: [0, 0] }],
        dressing: { density: "none", count: 0 },
      },
    });
    expect(breaksLink.ok).toBe(false);
    if (!breaksLink.ok) {
      expect(breaksLink.error.code).toBe("referenced-entity-removed");
      expect(breaksLink.issues[0].entityIds).toContain(prop0.id);
    }

    // Project-only revision raising `crest` from 0.9 -> 1.2 with updated walk stairs
    // must attach to untouched `slope`'s HIGH east edge (0.9 m), NOT base (0.04 m)!
    const raised = applyReviseLevelZone(projectWithLink, {
      type: "revise_level_zone",
      levelId: "ridge",
      zoneId: "crest",
      zone: {
        id: "crest",
        label: "Higher Crest",
        center: [10, 0],
        elevation: 1.2,
        size: [6, 6],
        endpoints: [{ id: "peak", role: "goal", offset: [0, 0] }],
        dressing: {
          density: "sparse",
          count: 2,
          placement: "corners",
          kinds: ["pillar"],
        },
      },
      connectors: [
        {
          id: "crest-bridge",
          from: { zoneId: "slope", edge: "east" },
          to: { zoneId: "crest", edge: "west" },
          kind: "stairs",
          traversal: "walk",
          width: 2.2,
        },
      ],
      routes: [{ id: "up", from: "base", to: "peak", mode: "jump" }],
    });

    expect(raised.report.ok).toBe(true);
    // Stairs climb 0.30 m (0.9 -> 1.2) -> needs 3 steps (4 risers of 0.075 m), NOT 15 steps from 0.04!
    const stairSteps = raised.entities.filter((e) =>
      e.id.startsWith("ridge--c-crest-bridge--step-"),
    );
    expect(stairSteps.length).toBe(3);
  });

  it("raises a too-low explicit stair step count to the fewest climbable steps", () => {
    const stairs = (elevation: number, stepCount: number) =>
      tryBuildLevelLayout({
        id: "rise",
        label: "Rise",
        zones: [
          { id: "a", label: "A", center: [0, 0], elevation: 0, size: [4, 4] },
          {
            id: "b",
            label: "B",
            center: [6, 0],
            elevation,
            size: [4, 4],
            endpoints: [{ id: "top", role: "goal", offset: [0, 0] }],
          },
        ],
        connectors: [
          {
            id: "st",
            from: { zoneId: "a", edge: "east" },
            to: { zoneId: "b", edge: "west" },
            kind: "stairs",
            traversal: "walk",
            stepCount,
          },
        ],
      });

    // 0.6 m over 3 risers would be 0.2 m each; walking allows 0.075 m.
    const corrected = stairs(0.6, 2);
    expect(corrected.ok).toBe(true);
    if (!corrected.ok) throw corrected.error;
    const minSteps = Math.ceil(0.6 / LEVEL_PHYSICS.walkStepUpMax - 1e-9) - 1;
    const steps = corrected.value.entities.filter((entity) =>
      entity.id.startsWith("rise--c-st--step-"),
    );
    expect(steps).toHaveLength(minSteps);
    expect(corrected.value.report.unreachableZones).toEqual([]);
    expect(corrected.value.report.reachableZones).toEqual(["a", "b"]);

    // A climb above the single-flight limit still needs a landing.
    const overLimit = stairs(LEVEL_LAYOUT_LIMITS.maxElevationDelta + 1, 2);
    expect(overLimit.ok).toBe(false);
    if (!overLimit.ok) {
      expect(overLimit.error.code).toBe("steep-connector");
      expect(
        overLimit.issues.some((issue) => /single-flight/.test(issue.message)),
      ).toBe(true);
    }
  });
});

describe("faceted level dressing", () => {
  function dressingProps(kinds: string[], palette: string[]) {
    return applyBuildLevelLayout(makeProject(), {
      type: "build_level_layout",
      id: "grove",
      label: "Grove",
      origin: [0, 0, 0],
      seed: 7,
      zones: [
        {
          id: "glade",
          label: "Glade",
          center: [0, 0],
          elevation: 0,
          size: [14, 14],
          floor: { kind: "flat", color: "#9eb884" },
          dressing: {
            density: "rich",
            count: 8,
            kinds,
            palette,
            scaleRange: [1, 1],
          },
        },
      ],
      connectors: [],
    } as unknown as BuildLevelLayoutCommandInput).entities.filter((entity) =>
      entity.id.includes("--prop-"),
    );
  }

  /** Horizontal reach from the prop's origin and its height range. */
  function extent(prop: Entity) {
    const floor = 0;
    const geometry = entityGeometry(prop);
    const position = geometry.getAttribute("position");
    const [sx, sy, sz] = prop.scale ?? [1, 1, 1];
    let reach = 0;
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < position.count; i++) {
      reach = Math.max(
        reach,
        Math.hypot(position.getX(i) * sx, position.getZ(i) * sz),
      );
      const y = prop.position[1] - floor + position.getY(i) * sy;
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
    const triangles = position.count / 3;
    geometry.dispose();
    return { reach, low, high, triangles };
  }

  it("builds toned leaf bushes and faceted boulders inside the old props' room", () => {
    // The pre-kit props: a three-sphere bush (2,184 triangles) reaching
    // 0.662 m and 0.8 m high, and a two-sphere boulder (1,456 triangles)
    // reaching 0.741 m between -0.04 m and 0.84 m.
    const old = {
      bush: { reach: 0.6621, low: -0.04, high: 0.8, triangles: 2184 },
      boulder: { reach: 0.7407, low: -0.04, high: 0.84, triangles: 1456 },
    };
    for (const [kind, color] of [
      ["bush", "#6fa36d"],
      ["boulder", "#8f99a3"],
    ] as const) {
      const props = dressingProps([kind], [color]);
      expect(props.length, kind).toBeGreaterThan(0);
      for (const prop of props) {
        const { reach, low, high, triangles } = extent(prop);
        expect(reach, kind).toBeLessThanOrEqual(old[kind].reach + 1e-3);
        expect(low, kind).toBeGreaterThanOrEqual(old[kind].low - 1e-3);
        expect(high, kind).toBeLessThanOrEqual(old[kind].high + 1e-3);
        // Grounded, not floating.
        expect(low, kind).toBeLessThanOrEqual(0.001);
        expect(triangles, kind).toBeLessThan(old[kind].triangles / 2);
      }
    }
    const [bush] = dressingProps(["bush"], ["#6fa36d"]);
    expect(bush.geometry?.kind).toBe("custom");
    const parts =
      bush.geometry?.kind === "custom" ? (bush.geometry.parts ?? []) : [];
    expect(parts.length).toBeGreaterThanOrEqual(6);
    expect(
      new Set(parts.map((part) => part.color)).size,
    ).toBeGreaterThanOrEqual(4);
    const [boulder] = dressingProps(["boulder"], ["#8f99a3"]);
    expect(boulder.geometry?.kind).toBe("rock");
    expect(boulder.geometry?.detail).toBe("refined");
  });

  it("keeps automatic whole-object surfaces off dressing boulders", () => {
    // The pre-kit boulder was a two-colour custom prop, so generation never
    // mapped one surface over it. The kit boulder keeps a darker chip part
    // for the same reason: it keeps its facet tones and spends none of the
    // automatic surface budget. A one-colour rock in the same draft
    // still gets the default rock finish, which keeps this check live.
    const boulders = dressingProps(["boulder"], ["#8f99a3"]);
    expect(boulders.length).toBeGreaterThan(0);
    const control = {
      ...boulders[0],
      id: "lone-rock",
      geometry: { kind: "rock", detail: "refined" },
    } as Entity;
    const commands = completeGenerationSurfaces({
      baseline: makeProject(),
      draft: makeProject({ entities: [...boulders, control] }),
      prompt: "Build a quiet glade with a few boulders",
      scopedToSelected: false,
      surfaceSlotEditing: true,
      uniformProcedural: new Set(),
      explicitSurfaces: new Set(),
      gridLayouts: new Set(),
      availableCommands: 40,
    });
    expect(commands).toEqual([
      { type: "set_surface", id: "lone-rock", surface: { id: "split-slate" } },
    ]);
  });

  it("scales a boulder's axes with the zone's uniform dressing scale", () => {
    const props = applyBuildLevelLayout(makeProject(), {
      type: "build_level_layout",
      id: "grove",
      label: "Grove",
      origin: [0, 0, 0],
      seed: 3,
      zones: [
        {
          id: "glade",
          label: "Glade",
          center: [0, 0],
          elevation: 0,
          size: [14, 14],
          floor: { kind: "flat", color: "#9eb884" },
          dressing: {
            density: "sparse",
            count: 2,
            kinds: ["boulder"],
            scaleRange: [1.1, 1.1],
          },
        },
      ],
      connectors: [],
    } as unknown as BuildLevelLayoutCommandInput).entities.filter((entity) =>
      entity.id.includes("--prop-"),
    );
    expect(props.length).toBeGreaterThan(0);
    for (const prop of props) expect(prop.scale).toEqual([0.8525, 0.88, 0.968]);
  });
});
