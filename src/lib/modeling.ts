import { z } from "zod";
import {
  browserLoftMeshCounts,
  MAX_BROWSER_LOFT_PROFILE_POINTS,
  MAX_BROWSER_LOFT_SECTIONS,
} from "./browser-loft-validation";
import { polygonProfileIssue } from "./browser-polygon-profile";

const coordinate = z.number().finite().min(-100).max(100);
const point = z.tuple([coordinate, coordinate, coordinate]);
const profilePoint = z.tuple([coordinate, coordinate]);
const MAX_PROFILE_POINTS = 128;
const positiveScale = z.number().finite().min(0.001).max(20);
const scale = z.tuple([positiveScale, positiveScale, positiveScale]);
const finishFactor = z.number().finite().min(0).max(1);
export const MODELING_FRAMES_PER_SECOND = 24;
export const MODELING_FIRST_FRAME = 1;
const MAX_MODELING_FRAME = 601;
const MAX_PART_KEYFRAMES = 64;
const MAX_JOB_KEYFRAMES = 256;
const transformKeyframes = z
  .array(
    z
      .strictObject({
        frame: z
          .number()
          .int()
          .min(MODELING_FIRST_FRAME)
          .max(MAX_MODELING_FRAME),
        position: point.optional(),
        rotation: point.optional(),
        scale: scale.optional(),
      })
      .refine(
        (key) => key.position || key.rotation || key.scale,
        "Each keyframe requires a position, rotation, or scale.",
      ),
  )
  .min(1)
  .max(MAX_PART_KEYFRAMES)
  .refine(
    (keys) =>
      keys.every((key, index) => !index || keys[index - 1].frame < key.frame),
    "Keyframes must have strictly increasing frame numbers.",
  );
const loftSections = z
  .array(
    z.strictObject({
      position: point,
      rotation: point.optional(),
      profile: z
        .array(profilePoint)
        .min(3)
        .max(MAX_BROWSER_LOFT_PROFILE_POINTS),
    }),
  )
  .min(2)
  .max(MAX_BROWSER_LOFT_SECTIONS);

/** Data-only modeling language. No Python, paths, imports, URLs or expressions. */
export const modelingPartSchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    shape: z.enum([
      "box",
      "sphere",
      "cylinder",
      "cone",
      "torus",
      "mesh",
      "extrude",
      "lathe",
      "revolve",
      "loft",
    ]),
    position: point.default([0, 0, 0]),
    rotation: point.default([0, 0, 0]),
    scale: scale.default([1, 1, 1]),
    keyframes: transformKeyframes.optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    roughness: finishFactor.optional(),
    metalness: finishFactor.optional(),
    vertices: z.array(point).min(3).max(4096).optional(),
    faces: z
      .array(z.array(z.number().int().min(0).max(4095)).min(3).max(16))
      .min(1)
      .max(8192)
      .optional(),
    profile: z.array(profilePoint).min(3).max(MAX_PROFILE_POINTS).optional(),
    sections: loftSections.optional(),
    depth: z.number().finite().min(0.001).max(20).optional(),
    sweepDegrees: z.number().finite().gt(0).lt(360).optional(),
    segments: z.number().int().min(3).max(64).default(16),
    bevel: z.number().finite().min(0).max(0.5).default(0),
    subdivision: z.number().int().min(0).max(2).default(0),
  })
  .strict()
  .superRefine((part, context) => {
    const issue = (message: string) =>
      context.addIssue({ code: "custom", message });
    if (part.shape === "mesh") {
      if (!part.vertices || !part.faces)
        issue("Mesh parts require vertices and faces.");
      if (
        part.faces?.some(
          (face) =>
            face.some((index) => index >= (part.vertices?.length ?? 0)) ||
            new Set(face).size !== face.length,
        )
      )
        issue("Mesh faces must reference distinct existing vertices.");
    } else if (part.vertices || part.faces)
      issue("Only mesh parts may supply vertices and faces.");
    if (
      part.shape === "extrude" ||
      part.shape === "lathe" ||
      part.shape === "revolve"
    ) {
      if (!part.profile) issue("Profile shapes require profile points.");
      if (part.shape === "extrude" && part.depth === undefined)
        issue("Extrusions require depth.");
      if (part.shape === "lathe" && part.depth !== undefined)
        issue("Lathe profiles define height; depth is only for extrusions.");
      if (
        part.shape === "lathe" &&
        part.profile?.some(([radius]) => radius < 0)
      )
        issue("Lathe radii must be nonnegative.");
    } else if (part.profile || part.depth !== undefined)
      issue("Only profile shapes may supply a profile or depth.");
    if (part.shape === "revolve") {
      if (part.sweepDegrees === undefined)
        issue("Revolve parts require a partial sweep in degrees.");
      if (part.depth !== undefined)
        issue("Revolve profiles define height; depth is only for extrusions.");
      if (part.profile?.some(([radius]) => radius < 0))
        issue("Revolve radii must be nonnegative.");
      else if (part.profile && part.profile.length <= MAX_PROFILE_POINTS) {
        // Zod can run this refinement after reporting an oversized array.
        const profileIssue = polygonProfileIssue(
          part.profile,
          "Revolve profile",
        );
        if (profileIssue) issue(profileIssue);
      }
    } else if (part.sweepDegrees !== undefined)
      issue("Only revolve parts may supply sweep degrees.");
    if (part.shape === "loft") {
      if (!part.sections) issue("Loft parts require profile sections.");
      else if (part.sections.length <= MAX_BROWSER_LOFT_SECTIONS) {
        const pointCount = part.sections[0]?.profile.length;
        for (const [index, section] of part.sections.entries()) {
          const profile = section.profile;
          const message =
            profile.length !== pointCount
              ? "Loft profiles must contain the same number of vertices."
              : profile.length >= 3 &&
                  profile.length <= MAX_BROWSER_LOFT_PROFILE_POINTS
                ? polygonProfileIssue(profile, "Loft profile", true)
                : undefined;
          if (message)
            context.addIssue({
              code: "custom",
              path: ["sections", index, "profile"],
              message,
            });
        }
      }
    } else if (part.sections)
      issue("Only loft parts may supply profile sections.");
  });

export const modelingJobSchema = z
  .object({
    version: z.literal(1),
    parts: z.array(modelingPartSchema).min(1).max(32),
  })
  .strict()
  .superRefine((job, context) => {
    if (new Set(job.parts.map((part) => part.id)).size !== job.parts.length)
      context.addIssue({
        code: "custom",
        message: "Modeling part IDs must be unique.",
      });
    const vertices = job.parts.reduce(
      (sum, part) => sum + (part.vertices?.length ?? 0),
      0,
    );
    const faces = job.parts.reduce(
      (sum, part) => sum + (part.faces?.length ?? 0),
      0,
    );
    if (vertices > 8192 || faces > 16384)
      context.addIssue({
        code: "custom",
        message: "The modeling job exceeds its mesh input budget.",
      });
    const keyframes = job.parts.reduce(
      (sum, part) => sum + (part.keyframes?.length ?? 0),
      0,
    );
    if (keyframes > MAX_JOB_KEYFRAMES)
      context.addIssue({
        code: "custom",
        path: ["parts"],
        message: "The modeling job exceeds its 256-keyframe budget.",
      });
    const estimatedTriangles = job.parts.reduce((sum, part) => {
      const modifierMultiplier = 4 ** part.subdivision * (part.bevel ? 6 : 1);
      if (part.shape === "loft")
        return (
          sum +
          browserLoftMeshCounts(part.sections ?? []).triangles *
            modifierMultiplier
        );
      const segments = part.segments;
      const profileSize = part.profile?.length ?? 0;
      const base =
        part.shape === "mesh"
          ? (part.faces ?? []).reduce(
              (total, face) => total + face.length - 2,
              0,
            )
          : part.shape === "lathe"
            ? 2 * Math.max(0, profileSize - 1) * segments
            : part.shape === "revolve"
              ? 2 * profileSize * segments + 2 * Math.max(0, profileSize - 2)
              : part.shape === "extrude"
                ? 4 * profileSize
                : part.shape === "sphere" || part.shape === "torus"
                  ? 2 * segments * segments
                  : part.shape === "box"
                    ? 12
                    : 4 * segments;
      return sum + base * modifierMultiplier;
    }, 0);
    if (estimatedTriangles > 100000)
      context.addIssue({
        code: "custom",
        message: "The modeling job exceeds its estimated construction budget.",
      });
  });
export type ModelingPart = z.infer<typeof modelingPartSchema>;
export type ModelingJob = z.infer<typeof modelingJobSchema>;
