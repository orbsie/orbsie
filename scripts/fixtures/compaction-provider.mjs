// Load in the isolated Next.js process with Node's --import flag. The
// browser imports the synthetic identity below without installing a stub.
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  figureId,
  gameCommands,
  gamePrompt,
  ghostId,
  pellets,
  wallId,
} from "./model-to-game.mjs";

export const model = "openai/gpt-6-astra";
export const credential = "fixture-openrouter-compaction-no-real-account";
export const cases = [
  { id: "complete", prompt: gamePrompt },
  { id: "exhausted", prompt: `${gamePrompt}. Make the maze walls indigo.` },
];

const modelsUrl = "https://openrouter.ai/api/v1/models";
const completionUrl = "https://openrouter.ai/api/v1/chat/completions";
const totalRounds = 3;
const truncatedIdPrefix = "fixture-truncated-";
const [firstPellet] = pellets;
const ghostStart = gameCommands.findIndex(
  ({ type, entity }) => type === "reserve_entity" && entity.id === ghostId,
);
const secondPelletStart = gameCommands.findIndex(
  ({ type, id }) => type === "set_transform" && id === pellets[1].id,
);
assert(ghostStart > 1 && secondPelletStart > ghostStart);
const rounds = [
  gameCommands.slice(0, ghostStart),
  gameCommands.slice(ghostStart, secondPelletStart),
  gameCommands.slice(secondPelletStart),
];
const namedEntities = new Set([
  figureId,
  ghostId,
  wallId,
  ...pellets.map(({ id }) => id),
]);

function contentText(message) {
  if (typeof message.content === "string") return message.content;
  return Array.isArray(message.content)
    ? message.content.map(({ text }) => text ?? "").join("\n")
    : "";
}

function userContext(message) {
  if (message.role !== "user") return undefined;
  try {
    return JSON.parse(contentText(message));
  } catch {
    return undefined;
  }
}

// Emit only fixture IDs, scalar counts, and structural metadata. This never
// records model prompt text, authorization headers, or request bodies.
function findScenes(value, scenes) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value.entities)) {
    const entities = value.entities
      .filter(({ id }) => namedEntities.has(id))
      .map(({ id, stage, position, behavior }) => ({
        id,
        stage,
        position,
        behavior: behavior?.type,
      }));
    scenes.push({
      revision: value.revision,
      entities,
    });
  }
  for (const child of Object.values(value)) findScenes(child, scenes);
}

function describeRequest(body) {
  const users = body.messages.flatMap((message) => {
    const content = userContext(message);
    if (!content) return [];
    const scenes = [];
    findScenes(content, scenes);
    return [
      {
        keys: Object.keys(content).sort(),
        repeatedStartingContext: Array.isArray(content.recentConversation),
        continuationReason:
          content.continuation?.reason === "output-limit"
            ? "output-limit"
            : undefined,
        acceptedCommands: Number.isSafeInteger(
          content.continuation?.acceptedCommands,
        )
          ? content.continuation.acceptedCommands
          : undefined,
        sceneSnapshots: scenes,
      },
    ];
  });
  return {
    model: body.model,
    maxTokens: body.max_tokens,
    stream: body.stream,
    responseFormat: body.response_format?.type,
    bytes: Buffer.byteLength(JSON.stringify(body)),
    messageRoles: body.messages.map(({ role }) => role),
    users,
    partialTailLeaked: body.messages.some((message) =>
      contentText(message).includes(truncatedIdPrefix),
    ),
  };
}

function providerResponse(round, completed, structured) {
  const commands = rounds[round - 1];
  const emitted =
    completed || round !== totalRounds
      ? commands
      : commands.filter(({ type }) => type !== "commit_revision");
  // The second response repeats one accepted command. The server must keep
  // one maze without reapplying the duplicate to the current draft.
  const repeatedLayout = round === 2 ? [rounds[0].at(-1)] : [];
  const raw = [...repeatedLayout, ...emitted].map((command) =>
    JSON.stringify(command),
  );
  const partial = `{"type":"reserve_entity","entity":{"id":"${truncatedIdPrefix}${round}`;
  const text = structured
    ? `{"commands":[${raw.join(",")}${completed ? "]}" : "," + partial}`
    : `${raw.join("\n")}\n${completed ? "" : partial}`;
  const framed = (value) => `data: ${JSON.stringify(value)}\n\n`;
  const encoder = new TextEncoder();
  let timer;
  return new Response(
    new ReadableStream({
      start(controller) {
        // Give the editor time to display each intermediate continuation
        // status before the next upstream response lands.
        timer = setTimeout(
          () => {
            controller.enqueue(
              encoder.encode(
                framed({
                  choices: [
                    { index: 0, delta: { content: text }, finish_reason: null },
                  ],
                }),
              ),
            );
            controller.enqueue(
              encoder.encode(
                framed({
                  choices: [
                    {
                      index: 0,
                      delta: {},
                      finish_reason: completed ? "stop" : "length",
                    },
                  ],
                }),
              ),
            );
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
          },
          round === 1 ? 0 : 2200,
        );
      },
      cancel() {
        clearTimeout(timer);
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

const logPath = process.env.ORBSIE_COMPACTION_PROVIDER_LOG;
if (logPath !== undefined) {
  assert(isAbsolute(logPath), "The fixture log must be an absolute path.");
  const originalFetch = globalThis.fetch;
  let calls = 0;
  const record = (event) =>
    appendFileSync(logPath, JSON.stringify(event) + "\n", { mode: 0o600 });
  record({ type: "preload-ready" });
  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    const method =
      init?.method ?? (input instanceof Request ? input.method : "GET");
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    if (
      url.href === modelsUrl &&
      method === "GET" &&
      !headers.has("authorization")
    ) {
      record({ type: "catalog" });
      return Response.json({
        data: [
          {
            id: model,
            name: "GPT-6 Astra",
            architecture: {
              input_modalities: ["text"],
              output_modalities: ["text"],
            },
            pricing: { prompt: "0", completion: "0" },
            supported_parameters: ["response_format", "reasoning"],
          },
        ],
      });
    }
    if (
      url.href !== completionUrl ||
      method !== "POST" ||
      headers.get("authorization") !== `Bearer ${credential}`
    ) {
      // Next may make its own local requests. Never follow a redirect from
      // an allowed local fetch out of the isolated test server.
      if (url.origin === "http://127.0.0.1:3193")
        return originalFetch(input, { ...init, redirect: "error" });
      record({ type: "blocked-request", host: url.hostname });
      throw Error("The fixture blocked an unexpected network request.");
    }

    const call = calls++;
    const scenario = cases[Math.floor(call / totalRounds)];
    const round = (call % totalRounds) + 1;
    if (!scenario || typeof init?.body !== "string") {
      record({ type: "invalid-provider-request", call: call + 1 });
      return Response.json(
        { error: "Unplanned provider fixture request." },
        { status: 400 },
      );
    }
    const body = JSON.parse(init.body);
    const shape = describeRequest(body);
    const request = {
      type: "completion",
      scenario: scenario.id,
      round,
      ...shape,
    };
    record(request);
    const [system, user] = body.messages;
    const context = user && userContext(user);
    if (
      body.model !== model ||
      body.max_tokens !== 32768 ||
      body.stream !== true ||
      shape.responseFormat !== "json_object" ||
      body.messages.length !== 2 ||
      system.role !== "system" ||
      user.role !== "user" ||
      context?.instruction !== scenario.prompt ||
      shape.partialTailLeaked
    ) {
      record({ type: "invalid-provider-request", call: call + 1 });
      return Response.json(
        { error: "Provider fixture request failed admission." },
        { status: 400 },
      );
    }
    if (round > 1) {
      const [compact] = shape.users;
      const ready = shape.users
        .flatMap(({ sceneSnapshots }) =>
          sceneSnapshots.flatMap(({ entities }) => entities),
        )
        .filter(({ stage }) => stage === "ready");
      const wall = ready.some(({ id }) => id === wallId);
      const ghost = ready.some(({ id }) => id === ghostId);
      const pellet = ready.some(
        ({ id, position, behavior }) =>
          id === firstPellet.id &&
          behavior === "collect" &&
          JSON.stringify(position) === JSON.stringify(firstPellet.position),
      );
      if (
        compact?.continuationReason !== "output-limit" ||
        !(compact?.acceptedCommands > 0) ||
        compact.sceneSnapshots.length !== 1 ||
        compact.repeatedStartingContext ||
        !wall ||
        (round === 3 && (!ghost || !pellet))
      ) {
        record({
          type: "invalid-continuation-scene",
          call: call + 1,
          wall,
          ghost,
          pellet,
        });
        return Response.json(
          { error: "Continuation lost an accepted checkpoint." },
          { status: 400 },
        );
      }
    }
    return providerResponse(
      round,
      scenario.id === "complete" && round === totalRounds,
      shape.responseFormat === "json_object",
    );
  };
}
