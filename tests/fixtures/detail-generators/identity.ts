// Golden digests that prove the detail-generator framework is invisible while
// its model-facing flag is off. Regenerate only on a pristine base with
// DETAIL_GOLDEN_WRITE=1; a normal run compares against the committed file.
import { createHash } from "node:crypto";
import { z } from "zod";
import {
  commandSchema,
  modelCommandJSONSchemaForCapabilities,
  projectSchema,
} from "../../../src/lib/protocol";
import { strictSceneCommandJSONSchemaForCapabilities } from "../../../src/lib/server/strict-scene-schema";
import {
  commandJSONSchema,
  systemPromptForCapabilities,
} from "../../../src/lib/server/generation";
import type { GenerationOutputFormat } from "../../../src/lib/server/generation-output-format";

export const PROMPT_GOLDEN_PATH = new URL(
  "./prompt-identity.json",
  import.meta.url,
);

function sha256(text: string) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const formats: GenerationOutputFormat[] = [
  "ndjson",
  "json-object",
  "json-schema",
  "json-schema-strict",
];
const booleans = [false, true];

/** Every system prompt and advertised schema the server can send. */
export function promptIdentityDigests() {
  const digests: Record<string, { bytes: number; sha256: string }> = {};
  const record = (name: string, text: string) => {
    digests[name] = { bytes: Buffer.byteLength(text), sha256: sha256(text) };
  };
  for (const format of formats)
    for (const localModeling of booleans)
      for (const browserModeling of booleans)
        for (const recipePatches of booleans)
          for (const surfaceSlotEditing of booleans)
            for (const streamAssemblyParameters of booleans)
              for (const gameplay of booleans)
                record(
                  `system:${format}:${+localModeling}${+browserModeling}${+recipePatches}${+surfaceSlotEditing}${+streamAssemblyParameters}${+gameplay}`,
                  systemPromptForCapabilities(
                    localModeling,
                    browserModeling,
                    format,
                    recipePatches,
                    surfaceSlotEditing,
                    streamAssemblyParameters,
                    gameplay,
                  ),
                );
  for (const localModeling of booleans)
    for (const browserModeling of booleans)
      for (const recipePatches of booleans)
        for (const representation of ["expanded", "shared"] as const)
          for (const surfaceSlotEditing of booleans)
            for (const strictWire of booleans)
              record(
                `model-schema:${+localModeling}${+browserModeling}${+recipePatches}:${representation}:${+surfaceSlotEditing}${+strictWire}`,
                JSON.stringify(
                  modelCommandJSONSchemaForCapabilities(
                    localModeling,
                    browserModeling,
                    recipePatches,
                    representation,
                    surfaceSlotEditing,
                    strictWire,
                  ),
                ),
              );
  for (const localModeling of booleans)
    for (const browserModeling of booleans)
      for (const recipePatches of booleans)
        for (const surfaceSlotEditing of booleans)
          record(
            `strict-schema:${+localModeling}${+browserModeling}${+recipePatches}${+surfaceSlotEditing}`,
            JSON.stringify(
              strictSceneCommandJSONSchemaForCapabilities(
                localModeling,
                browserModeling,
                recipePatches,
                surfaceSlotEditing,
              ),
            ),
          );
  record("command-json-schema", JSON.stringify(commandJSONSchema));
  // The canonical command schema is not model facing, but recording it shows
  // exactly which persisted shapes the framework widened.
  record(
    "canonical-command-schema",
    JSON.stringify(z.toJSONSchema(commandSchema, { unrepresentable: "any" })),
  );
  record(
    "project-schema",
    JSON.stringify(z.toJSONSchema(projectSchema, { unrepresentable: "any" })),
  );
  return digests;
}
