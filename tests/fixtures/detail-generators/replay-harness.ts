// Shared replay harness for the detail-generator identity checks. It drives
// generateCommands with a stubbed provider fetch and records the exact scene
// records and provider request bodies, so a change that should be invisible
// while DETAIL_GENERATORS_MODEL_FACING is off can be proven byte-identical.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import {
  applyModelOperation,
  projectSchema,
  type Command,
  type Cursor,
  type Project,
} from "../../../src/lib/protocol";
import {
  fixtureCommands,
  fixtureVariantCommands,
} from "../../../src/lib/fixtures";
import { DEEPSEEK_FLASH_1017_MODEL } from "../../../src/lib/server/free-provider-config";
import { generateCommands } from "../../../src/lib/server/generation";

export const REPLAY_GOLDEN_PATH = new URL(
  "./replay-identity.json",
  import.meta.url,
);

const ASTRA_COMMANDS = new URL(
  "../../../docs/evidence/oneshot-integration-20261213/live-astra/create-commands.json",
  import.meta.url,
);

export function fixedProject(id = "detail-replay-project"): Project {
  return projectSchema.parse({
    version: 1,
    id,
    title: "Detail replay",
    seed: 42,
    revision: 0,
    entities: [],
    environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
    messages: [],
  });
}

export function astraCommands(): unknown[] {
  return JSON.parse(readFileSync(ASTRA_COMMANDS, "utf8"));
}

function sha256(text: string) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function providerResponse(records: unknown[], outputFormat: string) {
  const content =
    outputFormat === "ndjson"
      ? records.map((record) => JSON.stringify(record)).join("\n") + "\n"
      : JSON.stringify({ commands: records });
  return new Response(
    `data: ${JSON.stringify({
      choices: [{ delta: { content }, finish_reason: "stop" }],
    })}\n\ndata: [DONE]\n\n`,
  );
}

export type ReplayCase = {
  name: string;
  model: string;
  outputFormat: "json-object" | "ndjson";
  browserModeling: boolean;
  surfaceSlotEditing: boolean;
  prompt: string;
  selected?: string;
  project: () => Project;
  records: () => unknown[];
};

export type ReplayResult = {
  records: string;
  recordsSha256: string;
  requests: { bytes: number; sha256: string; systemSha256: string }[];
};

export async function runReplay(replay: ReplayCase): Promise<ReplayResult> {
  const bodies: string[] = [];
  const records = replay.records();
  const fetcher = vi.fn(async (_url: unknown, init?: RequestInit) => {
    bodies.push(String(init?.body ?? ""));
    return providerResponse(records, replay.outputFormat);
  });
  vi.stubGlobal("fetch", fetcher);
  try {
    const stream = await generateCommands({
      provider: "openrouter",
      model: replay.model,
      key: "fixture-only",
      browserModeling: replay.browserModeling,
      surfaceSlotEditing: replay.surfaceSlotEditing,
      project: replay.project(),
      prompt: replay.prompt,
      ...(replay.selected ? { selected: replay.selected } : {}),
      signal: new AbortController().signal,
      outputFormat: replay.outputFormat,
    });
    const text = await new Response(stream).text();
    return {
      records: text,
      recordsSha256: sha256(text),
      requests: bodies.map((body) => {
        let system = "";
        try {
          const parsed = JSON.parse(body) as {
            messages?: { role: string; content: unknown }[];
          };
          system = JSON.stringify(
            parsed.messages?.find(({ role }) => role === "system")?.content ??
              "",
          );
        } catch {
          system = "";
        }
        return {
          bytes: Buffer.byteLength(body),
          sha256: sha256(body),
          systemSha256: sha256(system),
        };
      }),
    };
  } finally {
    vi.unstubAllGlobals();
  }
}

/** Apply canonical commands to a project, as the editor does after streaming. */
export function applyCommands(project: Project, commands: Iterable<unknown>) {
  let cursor: Cursor = { runId: "detail-replay", sequence: 0, seen: new Set() };
  let current = project;
  for (const command of commands) {
    if ((command as { type?: string }).type === "commit_revision") continue;
    ({ project: current, cursor } = applyModelOperation(
      current,
      {
        version: 1,
        projectId: current.id,
        runId: cursor.runId,
        operationId: `op-${cursor.sequence + 1}`,
        sequence: cursor.sequence + 1,
        baseRevision: current.revision,
        command: command as Command,
      },
      cursor,
    ));
  }
  return current;
}

function astraFollowUpProject() {
  // Browser-procedural source would need the browser worker; keep the
  // direct recipes, which are what snapshots and patches see.
  const commands = astraCommands().filter((command) => {
    const geometry = (command as { geometry?: { job?: { backend?: string } } })
      .geometry;
    return geometry?.job?.backend !== "browser-procedural";
  });
  const project = applyCommands(
    fixedProject("detail-replay-follow-up"),
    commands,
  );
  // Follow-up snapshots carry ready objects.
  return projectSchema.parse({
    ...project,
    entities: project.entities.map((entity) => ({ ...entity, stage: "ready" })),
  });
}

const commit = { type: "commit_revision", message: "Done." };

export const replayCases: ReplayCase[] = [
  {
    name: "astra-create-json-object",
    model: "synthetic",
    outputFormat: "json-object",
    browserModeling: true,
    surfaceSlotEditing: true,
    prompt: "Build the Clockwork Courier delivery puzzle.",
    project: () => fixedProject(),
    records: astraCommands,
  },
  {
    name: "astra-create-deepseek-core-pass",
    model: DEEPSEEK_FLASH_1017_MODEL,
    outputFormat: "json-object",
    browserModeling: true,
    surfaceSlotEditing: true,
    prompt:
      "Build the Clockwork Courier delivery puzzle with a stone floor and wooden dock.",
    project: () => fixedProject(),
    records: astraCommands,
  },
  {
    name: "astra-create-ndjson",
    model: "synthetic",
    outputFormat: "ndjson",
    browserModeling: true,
    surfaceSlotEditing: false,
    prompt: "Build the Clockwork Courier delivery puzzle.",
    project: () => fixedProject(),
    records: astraCommands,
  },
  {
    name: "astra-follow-up-selected",
    model: DEEPSEEK_FLASH_1017_MODEL,
    outputFormat: "json-object",
    browserModeling: true,
    surfaceSlotEditing: true,
    prompt: "Make the gate a little taller.",
    selected: "gate",
    project: astraFollowUpProject,
    records: () => [
      { type: "set_transform", id: "gate", scale: [1, 1.2, 1] },
      commit,
    ],
  },
  {
    name: "fixture-garden-ndjson",
    model: "synthetic",
    outputFormat: "ndjson",
    browserModeling: false,
    surfaceSlotEditing: false,
    prompt: "Make a small garden.",
    project: () => fixedProject(),
    records: () => [...fixtureCommands(true)],
  },
  {
    name: "fixture-modern-deepseek",
    model: DEEPSEEK_FLASH_1017_MODEL,
    outputFormat: "json-object",
    browserModeling: true,
    surfaceSlotEditing: true,
    prompt: "Make a little island game with stone paths.",
    project: () => fixedProject(),
    records: () => [...fixtureVariantCommands("modern")],
  },
];
