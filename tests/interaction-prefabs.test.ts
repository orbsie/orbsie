import {
  assertAuthoringEditCommand,
  assertAuthoringEditResult,
  deriveAuthoringEditScope,
} from "../src/lib/authoring-edit-scope";
import { describe, expect, it } from "vitest";
import {
  compileInteractionPrefab,
  type InteractionPrefab,
} from "../src/lib/interaction-prefabs";
import {
  applyOperation,
  blankProject,
  projectSchema,
  type Project,
} from "../src/lib/protocol";
import { runGameVerification } from "../src/lib/authoring-playtest";
import {
  createGameProgramState,
  stepGameProgram,
} from "../src/lib/game-program";
import { resolvedEntityLightIntensity } from "../src/lib/entity-light";

function scene() {
  return projectSchema.parse({
    ...blankProject(),
    entities: ["switch", "lamp", "door", "coin"].map((id, i) => ({
      id,
      label: id,
      position: [i * 2, 1, 0],
      geometry: { kind: "crystal", detail: "refined" },
      stage: "ready",
    })),
    game: {
      variables: [{ name: "existing", initial: 7 }],
      rules: [
        {
          id: "existing-rule",
          trigger: { type: "input", action: "jump" },
          actions: [{ type: "add_variable", name: "existing", amount: 1 }],
        },
      ],
    },
  });
}
function bind(spec: InteractionPrefab, original = scene()) {
  const result = compileInteractionPrefab(spec, original);
  let project = original;
  let cursor = { runId: "prefabs", sequence: 0, seen: new Set<string>() };
  for (const command of result.commands) {
    const sequence = cursor.sequence + 1;
    ({ project, cursor } = applyOperation(
      project,
      {
        version: 1,
        projectId: project.id,
        runId: cursor.runId,
        sequence,
        operationId: `prefab-${sequence}`,
        baseRevision: project.revision,
        command,
      },
      cursor,
    ));
  }
  return { ...result, project };
}
const lamp: InteractionPrefab = {
  version: 1,
  id: "lantern",
  kind: "lamp",
  targetId: "lamp",
  triggerId: "switch",
  light: { color: "#ffd584", intensity: 4, distance: 8 },
};

describe("portable interaction prefabs", () => {
  it("verifies actual on/off light state, input dependence and restart after serialization", async () => {
    const { project: result, verification } = bind(lamp);
    const project = projectSchema.parse(JSON.parse(JSON.stringify(result)));
    expect(project.game!.rules[0].id).toBe("existing-rule");
    expect(project.game!.variables[0]).toEqual({
      name: "existing",
      initial: 7,
    });
    expect(
      project.entities.find(({ id }) => id === "lamp")!.light?.intensity,
    ).toBe(0);
    const proof = await runGameVerification(
      project,
      verification!,
      AbortSignal.timeout(3000),
    );
    expect(proof.status, JSON.stringify(proof)).toBe("passed");
    // A fake switch that changes only the state variable cannot pass the lamp proof.
    const fake = projectSchema.parse({
      ...project,
      game: {
        ...project.game,
        rules: project.game!.rules.map((rule) => ({
          ...rule,
          actions: rule.actions.filter(({ type }) => type !== "set_light"),
        })),
      },
    });
    const rejected = await runGameVerification(
      fake,
      verification!,
      AbortSignal.timeout(3000),
    );
    expect(rejected.status).toBe("failed");
    expect(rejected.cases[0].checks).toContainEqual({
      type: "light-intensity",
      status: "failed",
    });
  });
  it("rejects autonomous lamp timing even when an unrelated click changes a variable", async () => {
    const { project, verification } = bind(lamp);
    const fake = projectSchema.parse({
      ...project,
      game: {
        ...project.game,
        rules: [
          ...project.game!.rules.map((rule) => ({
            ...rule,
            actions: rule.actions.filter(({ type }) => type !== "set_light"),
          })),
          {
            id: "fake-on",
            trigger: { type: "start" },
            actions: [{ type: "set_light", entityId: "lamp", intensity: 4 }],
          },
          {
            id: "fake-off",
            trigger: { type: "timer", seconds: 4 / 60 },
            actions: [{ type: "set_light", entityId: "lamp", intensity: 0 }],
          },
        ],
      },
    });
    const result = await runGameVerification(
      fake,
      verification!,
      AbortSignal.timeout(3000),
    );
    expect(result.status).toBe("failed");
    for (const test of result.cases)
      expect(test.checks).toContainEqual({
        type: "light-intensity",
        status: "failed",
      });
  });
  it("changes the lamp hue in a scoped material edit without changing its switch rules", () => {
    const { project } = bind(lamp);
    const original = project.entities.find(({ id }) => id === "lamp")!;
    const scope = deriveAuthoringEditScope(
      "Change this color to warm orange",
      "lamp",
      project,
    );
    const light = { ...original.light!, color: "#ff8c38" };
    expect(() =>
      assertAuthoringEditCommand(scope, project, {
        type: "set_light",
        id: "lamp",
        light,
      }),
    ).not.toThrow();
    const changed = projectSchema.parse({
      ...project,
      revision: project.revision + 1,
      entities: project.entities.map((entity) =>
        entity === original ? { ...entity, light } : entity,
      ),
    });
    expect(() => assertAuthoringEditResult(scope, changed)).not.toThrow();
    expect(changed.game).toEqual(project.game);
    expect(() =>
      assertAuthoringEditCommand(scope, project, {
        type: "set_light",
        id: "lamp",
        light: { ...light, distance: 25 },
      }),
    ).toThrow();
  });
  it("starts on when requested and restores that state after a full switch cycle", async () => {
    const { project, verification } = bind({ ...lamp, initialOn: true });
    const proof = await runGameVerification(
      project,
      verification!,
      AbortSignal.timeout(3000),
    );
    expect(proof.status, JSON.stringify(proof)).toBe("passed");
  });
  it("opens and closes a solid door without losing unrelated gameplay", () => {
    const { project } = bind({
      version: 1,
      id: "gate",
      kind: "sliding-door",
      targetId: "door",
      triggerId: "switch",
      openPosition: [4, 4, 0],
    });
    const game = project.game!;
    let state = createGameProgramState(game);
    state = stepGameProgram(game, state, { type: "click", entityId: "switch" });
    expect(state.entityOverrides.door.position).toEqual([4, 4, 0]);
    state = stepGameProgram(game, state, { type: "click", entityId: "switch" });
    expect(state.entityOverrides.door.position).toEqual([4, 1, 0]);
    state = stepGameProgram(game, state, { type: "input", action: "jump" });
    expect(state.variables.existing).toBe(8);
  });
  it("animates a hinged door around its authored origin and limits repeated collection", () => {
    const { project } = bind({
      version: 1,
      id: "hinge",
      kind: "hinged-door",
      targetId: "door",
      triggerId: "switch",
      openRotation: [0, Math.PI / 2, 0],
    });
    const game = project.game!;
    let state = stepGameProgram(game, createGameProgramState(game), {
      type: "click",
      entityId: "switch",
    });
    state = stepGameProgram(game, state, { type: "tick", delta: 0.4 });
    expect(state.entityOverrides.door.rotation?.[1]).toBeCloseTo(Math.PI / 2);
    const collected = bind(
      {
        version: 1,
        id: "token",
        kind: "collectible",
        targetId: "coin",
        score: 5,
      },
      project,
    ).project.game!;
    let score = stepGameProgram(collected, createGameProgramState(collected), {
      type: "collect",
      entityId: "coin",
    });
    score = stepGameProgram(collected, score, {
      type: "collect",
      entityId: "coin",
    });
    expect(score.score).toBe(5);
  });
  it("rejects duplicate binding, missing targets and resource overflow", () => {
    const { project } = bind(lamp);
    expect(() => compileInteractionPrefab(lamp, project)).toThrow(
      "already exists",
    );
    expect(() =>
      compileInteractionPrefab({ ...lamp, targetId: "missing" }, project),
    ).toThrow("finished target");
    expect(() =>
      compileInteractionPrefab(
        { ...lamp, light: { color: "#ffffff", intensity: 1000, distance: 10 } },
        scene(),
      ),
    ).toThrow();
    const tooMany = {
      ...scene(),
      entities: Array.from({ length: 9 }, (_, i) => ({
        ...scene().entities[0],
        id: `light-${i}`,
        light: { color: "#ffffff", intensity: 1, distance: 4 },
      })),
    };
    expect(projectSchema.safeParse(tooMany).success).toBe(false);
    const noLight = {
      ...project,
      entities: project.entities.map(({ light: _light, ...entity }) => entity),
    };
    expect(projectSchema.safeParse(noLight).success).toBe(false);
  });
  it("does not emit light from a hidden target or change the saved initial state", () => {
    const entity = { light: { color: "#ffffff", intensity: 0, distance: 4 } };
    expect(resolvedEntityLightIntensity(entity, { lightIntensity: 4 })).toBe(4);
    expect(
      resolvedEntityLightIntensity(entity, {
        lightIntensity: 4,
        visible: false,
      }),
    ).toBe(0);
    expect(entity.light.intensity).toBe(0);
  });
});
