import { gameProgramSchema } from "../../src/lib/game-program";
import { blankProject, projectSchema } from "../../src/lib/protocol";
import { hingedDoorScene } from "./game-rigid-body-door";

function object(
  id: string,
  position: number[],
  shape: "box" | "sphere",
  scale: number[],
  color: string,
  behavior: "static" | "solid" = "static",
) {
  return {
    id,
    label: id,
    position,
    color,
    behavior: { type: behavior },
    stage: "ready",
    geometry: {
      kind: "custom",
      parts: [{ shape, position: [0, 0, 0], scale, color }],
    },
  };
}

export const physicsDoorGame = gameProgramSchema.parse({
  instructions:
    "Click the launch pad, then press Up to send the ball through the gate.",
  spawn: [3.8, 0.42, -4],
  physics: hingedDoorScene,
  rules: [
    {
      id: "launch",
      trigger: { type: "click", entityId: "launch-pad" },
      actions: [
        { type: "apply_impulse", entityId: "ball", impulse: [0, 0, 4] },
      ],
    },
    {
      id: "boost",
      trigger: { type: "input", action: "up" },
      actions: [
        { type: "apply_impulse", entityId: "ball", impulse: [0, 0, 4] },
      ],
    },
    {
      id: "swing",
      trigger: {
        type: "object-contact",
        firstId: "ball",
        secondId: "door",
        phase: "enter",
      },
      actions: [
        { type: "add_score", amount: 5 },
        { type: "set_color", entityId: "door", color: "#89e382" },
      ],
    },
    {
      id: "reach-exit",
      trigger: {
        type: "object-contact",
        firstId: "ball",
        secondId: "exit-sensor",
        phase: "enter",
      },
      actions: [{ type: "add_score", amount: 3 }],
    },
    {
      id: "clear-exit",
      trigger: {
        type: "object-contact",
        firstId: "exit-sensor",
        secondId: "ball",
        phase: "exit",
      },
      actions: [{ type: "win" }],
    },
    {
      id: "restart",
      trigger: { type: "input", action: "left" },
      actions: [{ type: "reset" }],
    },
  ],
});

const colors: Readonly<Record<string, string>> = {
  ball: "#ffb766",
  door: "#c87035",
  ground: "#416655",
  "exit-sensor": "#8bcfe0",
  "hinge-post": "#624e44",
};

export function physicsDoorProject() {
  return projectSchema.parse({
    ...blankProject(),
    entities: [
      ...hingedDoorScene.bodies.map(({ id, position, collider }) => {
        const color = colors[id];
        if (id === "exit-sensor") {
          return object(id, position, "box", [1.3, 0.08, 0.4], color);
        }
        if (!collider)
          return object(id, position, "box", [0.15, 1.25, 0.22], color);
        if (collider.shape === "sphere")
          return object(
            id,
            position,
            "sphere",
            [collider.radius, collider.radius, collider.radius],
            color,
            "solid",
          );
        return object(
          id,
          position,
          "box",
          collider.halfExtents.map((extent) => extent * 2),
          color,
          "solid",
        );
      }),
      object(
        "launch-pad",
        [2.4, 0.2, -1.4],
        "box",
        [0.65, 0.4, 0.65],
        "#995cf2",
      ),
    ],
  });
}
