import { describe, expect, it } from "vitest";
import {
  AuthoringContractConflictError,
  reconcileAuthoringPlan,
  type FollowupContractScope,
} from "../src/lib/authoring-contract-followup";
import {
  compileAuthoringPlan,
  type AuthoringPlan,
  type AuthoringRequirement,
} from "../src/lib/authoring-plan";

const existingEntityIds = ["body", "handle", "portal", "gate"];

function selected(
  intent: "material" | "geometry" | "general",
  entities = ["body"],
): FollowupContractScope {
  return {
    kind: "selected",
    intent,
    entityIds: new Set(entities),
    groupIds: new Set(["lamp"]),
  };
}

function planWith(
  requirements: AuthoringRequirement[],
  steps?: AuthoringPlan["steps"],
  intent: AuthoringPlan["intent"] = "object",
): AuthoringPlan {
  return compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent,
      requirements,
      steps: steps ?? [
        {
          id: "polish",
          summary: "Check the edited part",
          targets: [],
          dependsOn: [],
          requirements: requirements.map(({ id }) => id),
        },
      ],
    },
    existingEntityIds,
  );
}

function material(
  id: string,
  color: string,
  target = "body",
): AuthoringRequirement {
  return { id, kind: "entity-material", target, color };
}

function previousPlan() {
  return compileAuthoringPlan(
    {
      type: "authoring_plan",
      version: 1,
      intent: "game",
      design: {
        purpose: "A playable lamp puzzle",
        style: "Brushed fixtures",
        objective: "Open the portal",
        parts: ["Lamp", "Gate", "Portal"],
      },
      requirements: [
        { id: "frame", kind: "ready-entities", targets: ["body", "handle"] },
        {
          id: "width",
          kind: "entity-dimensions",
          target: "body",
          axis: "x",
          min: 1,
          max: 1.1,
        },
        {
          id: "finish",
          kind: "entity-material",
          target: "body",
          color: "#002233",
          role: "primary",
        },
        {
          id: "gate",
          kind: "entity-material",
          target: "gate",
          color: "#443300",
        },
        {
          id: "route",
          kind: "gameplay",
          summary: "Open the portal",
          playtest: {
            expected: "won",
            segments: [{ frames: 30, held: ["right"] }],
          },
        },
        {
          id: "art",
          kind: "visual",
          summary: "Portal silhouette readable at the entrance",
        },
      ],
      steps: [
        {
          id: "base",
          targets: ["lamp", "body", "handle"],
          summary: "Build the lamp",
          dependsOn: [],
          requirements: ["frame", "width", "finish"],
        },
        {
          id: "polish",
          targets: ["portal", "gate"],
          summary: "Check the portal route",
          dependsOn: ["base"],
          requirements: ["gate", "route", "art"],
        },
      ],
    },
    existingEntityIds,
  );
}

function merge(
  prior: AuthoringPlan | undefined,
  proposed: AuthoringPlan | undefined,
  scope: FollowupContractScope,
) {
  return reconcileAuthoringPlan({ prior, proposed, scope, existingEntityIds });
}

describe("authoring contracts after follow-ups", () => {
  it("keeps one stable obligation across ten edits, preserving its role, the design, and dependencies", () => {
    const prior = previousPlan();
    let current = prior;
    for (let index = 0; index < 10; index++) {
      const color = `#aa000${index}`;
      const proposed = planWith([
        { ...material(`new-finish-${index}`, color), optional: true },
        { id: "shape", kind: "ready-entities", targets: ["body"] },
      ]);
      const next = merge(current, proposed, selected("material"))!;
      expect(next).toEqual({
        ...prior,
        requirements: prior.requirements.map((entry) =>
          entry.id === "finish" ? { ...entry, color } : entry,
        ),
      });
      current = next;
    }
    expect(prior.requirements[2]).toMatchObject({ color: "#002233" });
  });

  it("changes the selected dimension while keeping other axes, existing materials, and world criteria", () => {
    const prior = previousPlan();
    const proposed = planWith([
      {
        id: "finish",
        kind: "entity-dimensions",
        target: "body",
        axis: "x",
        min: 2,
        max: 2.1,
      },
      {
        id: "width",
        kind: "entity-dimensions",
        target: "body",
        axis: "y",
        min: 3,
        max: 3.1,
      },
      material("gate", "#aabbcc", "gate"),
      { id: "art", kind: "visual", summary: "Pretend the old portal is gone" },
    ]);
    const next = merge(prior, proposed, selected("geometry"))!;
    expect(next.requirements.slice(0, 6)).toEqual(
      prior.requirements.map((entry) =>
        entry.id === "width" ? { ...entry, min: 2, max: 2.1 } : entry,
      ),
    );
    expect(next.requirements[6]).toEqual({
      id: "width-2",
      kind: "entity-dimensions",
      target: "body",
      axis: "y",
      min: 3,
      max: 3.1,
    });
    expect(next.steps.slice(0, 2)).toEqual(prior.steps);
    expect(next.steps[2]).toMatchObject({
      id: "polish-2",
      dependsOn: ["base"],
      requirements: ["width-2"],
    });
  });

  it("retains scoped new checks and their dependency steps without importing unrelated target IDs", () => {
    const prior = previousPlan();
    const proposed = planWith(
      [
        {
          id: "old-frame",
          kind: "ready-entities",
          targets: ["body", "handle"],
        },
        {
          id: "handle-height",
          kind: "entity-dimensions",
          target: "handle",
          axis: "y",
          min: 2,
          max: 3,
        },
        {
          id: "handle-depth",
          kind: "entity-dimensions",
          target: "handle",
          axis: "z",
          min: 1,
          max: 2,
        },
      ],
      [
        {
          id: "frame",
          targets: ["lamp", "body"],
          summary: "Keep the frame",
          dependsOn: [],
          requirements: ["old-frame"],
        },
        {
          id: "handle",
          targets: ["lamp", "handle", "gate"],
          summary: "Adjust the handle",
          dependsOn: ["frame"],
          requirements: ["handle-height"],
        },
        {
          id: "profile",
          targets: ["handle"],
          summary: "Check the handle profile",
          dependsOn: ["handle"],
          requirements: ["handle-depth"],
        },
      ],
    );
    const next = merge(
      prior,
      proposed,
      selected("geometry", ["body", "handle"]),
    )!;
    expect(next.steps.slice(2)).toEqual([
      {
        id: "handle",
        targets: ["lamp", "handle"],
        summary: "Adjust the handle",
        dependsOn: ["base"],
        requirements: ["handle-height"],
      },
      {
        id: "profile",
        targets: ["handle"],
        summary: "Check the handle profile",
        dependsOn: ["handle"],
        requirements: ["handle-depth"],
      },
    ]);
  });

  it("preserves requirements for group IDs and campaign-shared objects despite reused entity IDs", () => {
    const prior = previousPlan();
    const proposed = planWith(
      [
        material("finish", "#889900"),
        material("frame", "#660011", "lamp"),
        {
          id: "members",
          kind: "ready-entity-count",
          targets: ["body", "handle"],
          count: 1,
        },
      ],
      [
        {
          id: "base",
          summary: "Change the campaign lamp",
          targets: ["lamp", "body", "handle"],
          dependsOn: [],
          requirements: ["finish", "frame", "members"],
        },
      ],
    );
    expect(
      merge(prior, proposed, {
        kind: "selected",
        intent: "general",
        entityIds: new Set(["body", "handle"]),
        groupIds: new Set(["lamp"]),
        protectedEntityIds: new Set(["body"]),
      }),
    ).toEqual(prior);
  });

  it("keeps the prior plan without a proposal, initializes legacy saves, and replaces only on explicit redesign", () => {
    const prior = previousPlan();
    const proposed = planWith([material("finish", "#880011")]);
    expect(merge(prior, undefined, selected("material"))).toBe(prior);
    expect(merge(prior, undefined, { kind: "redesign" })).toBe(prior);
    expect(merge(undefined, undefined, { kind: "project" })).toBeUndefined();
    expect(merge(undefined, proposed, { kind: "project" })).toEqual(proposed);
    expect(merge(undefined, proposed, selected("material"))).toEqual(proposed);
    expect(merge(prior, proposed, { kind: "project" })).toEqual(prior);
    expect(merge(prior, proposed, { kind: "redesign" })).toEqual(proposed);
  });

  it("rejects ambiguous property proposals and a new dependency the editor cannot authorize", () => {
    const prior = previousPlan();
    const conflicts = planWith([
      material("one", "#aa0000"),
      material("two", "#bb0000"),
    ]);
    expect(() => merge(prior, conflicts, selected("material"))).toThrow(
      AuthoringContractConflictError,
    );
    const dependency = planWith(
      [
        {
          id: "existing-frame",
          kind: "ready-entities",
          targets: ["body", "handle"],
        },
        material("gate-update", "#aa0000", "gate"),
        {
          id: "handle-height",
          kind: "entity-dimensions",
          target: "handle",
          axis: "y",
          min: 2,
          max: 3,
        },
      ],
      [
        {
          id: "gate",
          targets: ["gate"],
          summary: "Replace the gate finish",
          dependsOn: [],
          requirements: ["existing-frame", "gate-update"],
        },
        {
          id: "handle",
          targets: ["handle"],
          summary: "Adjust the handle",
          dependsOn: ["gate"],
          requirements: ["handle-height"],
        },
      ],
    );
    expect(() =>
      merge(prior, dependency, selected("general", ["handle"])),
    ).toThrow("A new check depends on a step outside this edit.");
  });

  it("fails without dropping requirements when the merged graph would exceed the plan budget", () => {
    const targets = Array.from({ length: 12 }, (_, index) => `part-${index}`);
    const prior = planWith(
      targets.map((target) => material(target, "#aabbcc", target)),
      [
        {
          id: "parts",
          targets,
          summary: "Build the original parts",
          dependsOn: [],
          requirements: targets,
        },
      ],
    );
    const proposed = planWith([material("new-finish", "#010203", "gate")]);
    expect(() =>
      merge(prior, proposed, selected("material", ["gate"])),
    ).toThrow(AuthoringContractConflictError);
    expect(prior.requirements).toHaveLength(12);
  });

  it.each(["selected", "project"] as const)(
    "adds either kind of gameplay witness to the same pending goal during a %s follow-up",
    (kind) => {
      const base = previousPlan();
      const prior = {
        ...base,
        requirements: base.requirements.map((entry) => {
          if (entry.kind !== "gameplay") return entry;
          const { playtest: _previous, ...goal } = entry;
          return goal;
        }),
      };
      const witnesses = [
        {
          playtest: {
            expected: "won",
            segments: [{ frames: 35, held: ["right"] }],
          },
        },
        {
          verification: {
            version: 1,
            cases: [
              {
                id: "portal-test",
                segments: [{ frames: 35, held: ["right"] }],
                checks: [
                  { type: "input-response" },
                  { type: "outcome", outcome: "won" },
                  { type: "restart" },
                ],
              },
            ],
          },
        },
      ] satisfies Pick<
        Extract<AuthoringRequirement, { kind: "gameplay" }>,
        "playtest" | "verification"
      >[];
      for (const witness of witnesses) {
        const proposed = planWith(
          [
            prior.requirements[0],
            {
              id: "new-route",
              kind: "gameplay",
              summary: "Open the portal",
              optional: true,
              ...witness,
            },
          ],
          undefined,
          "game",
        );
        const next = merge(
          prior,
          proposed,
          kind === "selected" ? selected("material") : { kind },
        )!;
        expect(next).toEqual({
          ...prior,
          requirements: prior.requirements.map((entry) =>
            entry.id === "route" ? { ...entry, ...witness } : entry,
          ),
        });
      }
    },
  );

  it("keeps the saved witness for an existing goal and rejects a second proof for a different goal", () => {
    const prior = previousPlan();
    const proposalFor = (summary: string) =>
      planWith(
        [
          {
            id: "new-route",
            kind: "gameplay",
            summary,
            playtest: {
              expected: "won",
              segments: [{ frames: 45, held: ["left"] }],
            },
          },
        ],
        undefined,
        "game",
      );
    for (const scope of [selected("material"), { kind: "project" }] as const)
      expect(merge(prior, proposalFor("Open the portal"), scope)).toEqual(
        prior,
      );
    expect(() =>
      merge(prior, proposalFor("Reach the gate"), { kind: "project" }),
    ).toThrow(AuthoringContractConflictError);
    expect(
      merge(prior, proposalFor("Reach the gate"), selected("material")),
    ).toEqual(prior);
  });
});
