import { describe, expect, it } from "vitest";
import {
  applyOperation,
  blankProject,
  parseModelCommandForProcessing,
  projectSchema,
  type Cursor,
  type Project,
} from "../src/lib/protocol";
import {
  levelZoneEndpointEntityId,
  levelZoneFloorEntityId,
} from "../src/lib/level-layout";

const west = {
  id: "west",
  label: "Western observatory",
  center: [0, 0],
  size: [6, 6],
  endpoints: [{ id: "start", role: "spawn" }],
};
const east = {
  id: "east",
  label: "Eastern observatory",
  center: [10, 0],
  size: [6, 6],
  endpoints: [{ id: "lookout", role: "goal", marker: "beacon" }],
};
const layout = {
  type: "build_level_layout",
  id: "observatory",
  label: "Twin Observatories",
  origin: [0, 1, 0],
  zones: [west, east],
  connectors: [
    {
      id: "bridge",
      from: { zoneId: "west", edge: "east" },
      to: { zoneId: "east", edge: "west" },
      kind: "bridge",
      traversal: "walk",
    },
  ],
  routes: [
    {
      id: "observation",
      from: "start",
      to: "lookout",
      mode: "walk",
      requireReturn: true,
    },
  ],
};

function run(project: Project, cursor: Cursor, input: unknown) {
  const command = parseModelCommandForProcessing(input, false, true, project);
  return applyOperation(
    project,
    {
      version: 1,
      projectId: project.id,
      runId: cursor.runId,
      baseRevision: project.revision,
      sequence: cursor.sequence + 1,
      operationId: `scene-change-${cursor.sequence + 1}`,
      command,
    },
    cursor,
  );
}

describe("connected level operations", () => {
  it("round-trips editable route data and changes only the selected zone", () => {
    const start = run(
      blankProject(),
      { runId: "build-observatory", sequence: 0, seen: new Set() },
      layout,
    );
    const saved = projectSchema.parse(
      JSON.parse(JSON.stringify(start.project)),
    );
    expect(saved.levelLayouts?.[0]?.routes).toMatchObject(layout.routes);
    const floor = saved.entities.find(
      (entity) => entity.id === levelZoneFloorEntityId("observatory", "west"),
    );
    const beacon = levelZoneEndpointEntityId("observatory", "east", "lookout");
    expect(saved.entities.some(({ id }) => id === beacon)).toBe(true);
    const updated = run(saved, start.cursor, {
      type: "revise_level_zone",
      levelId: "observatory",
      zoneId: "east",
      zone: { ...east, floor: { kind: "flat", color: "#266974" } },
    });
    expect(updated.project.entities.find(({ id }) => id === floor?.id)).toBe(
      floor,
    );
    expect(updated.project.entities.some(({ id }) => id === beacon)).toBe(true);
    expect(updated.project.levelLayouts?.[0]?.zones[1]?.floor).toMatchObject({
      color: "#266974",
    });
    expect(updated.project.levelLayouts?.[0]?.routes).toEqual(
      saved.levelLayouts?.[0]?.routes,
    );
    expect(updated.project.revision).toBe(saved.revision + 1);
    expect(() =>
      run(updated.project, updated.cursor, {
        type: "revise_level_zone",
        levelId: "observatory",
        zoneId: "east",
        zone: { ...east, endpoints: [] },
      }),
    ).toThrow(
      expect.objectContaining({
        detail: expect.objectContaining({
          reason: "invalid-level-layout",
          levelLayoutIssue: "route-broken-by-revision",
        }),
      }),
    );
    expect(updated.project.entities.some(({ id }) => id === beacon)).toBe(true);
  });
});
