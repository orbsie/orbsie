// Installed only inside the isolated local Next.js process by Node --import.
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  gameCommands,
  gamePrompt,
  ghostId,
  pellets,
  wallId,
} from "./model-to-game.mjs";

export const origin = "http://127.0.0.1:3194";
export const generationCap = 65_536;
export const desktopModel = "gpt-6-astra";
export const phoneModel = "gpt-6-sol";
export const desktopModels = [desktopModel, "gpt-6-luna"];
export const phoneModels = [phoneModel];
export const fixtureKeys = {
  desktop: "sk-fixture-openai-desktop-account-000000",
  phone: "sk-fixture-openai-mobile-account-000000",
  rejected: "sk-fixture-openai-rejected-account-000000",
};

const modelsEndpoint = "https://api.openai.com/v1/models";
const completionEndpoint = "https://api.openai.com/v1/chat/completions";
const truncatedPrefix = "fixture-truncated-openai-";
const ghostStart = gameCommands.findIndex(
  ({ type, entity }) => type === "reserve_entity" && entity.id === ghostId,
);
const secondPelletStart = gameCommands.findIndex(
  ({ type, id }) => type === "set_transform" && id === pellets[1].id,
);
const firstRound = gameCommands.slice(0, ghostStart);
const responses = [
  firstRound,
  // The provider repeats a complete command from before the cutoff.
  [firstRound.at(-1), ...gameCommands.slice(ghostStart, secondPelletStart)],
  gameCommands.slice(secondPelletStart),
];

function sse(round) {
  const complete = round === 3;
  const commands = responses[round - 1]
    .map((record) => JSON.stringify(record))
    .join(",");
  const suffix = complete
    ? "]}"
    : `,{"type":"reserve_entity","entity":{"id":"${truncatedPrefix}${round}`;
  const event = (delta, finishReason) => {
    const frame = {
      choices: [{ index: 0, delta, finish_reason: finishReason }],
    };
    return `data: ${JSON.stringify(frame)}\n\n`;
  };
  const encoder = new TextEncoder();
  let timer;
  const stream = new ReadableStream({
    start(controller) {
      timer = setTimeout(
        () => {
          controller.enqueue(
            encoder.encode(
              event({ content: `{"commands":[${commands}${suffix}` }, null),
            ),
          );
          controller.enqueue(
            encoder.encode(event({}, complete ? "stop" : "length")),
          );
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        },
        round === 1 ? 0 : 300,
      );
    },
    cancel() {
      clearTimeout(timer);
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream" },
  });
}

const logPath = process.env.ORBSIE_OPENAI_FIXTURE_LOG;
if (logPath !== undefined) {
  assert(isAbsolute(logPath), "The fixture log path must be absolute.");
  const originalFetch = globalThis.fetch;
  let completions = 0;
  const record = (event) =>
    appendFileSync(logPath, JSON.stringify(event) + "\n", { mode: 0o600 });
  record({ type: "preload-ready" });

  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    const method =
      init?.method ?? (input instanceof Request ? input.method : "GET");
    if (url.origin === origin)
      return originalFetch(input, { ...init, redirect: "error" });

    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    const account = Object.keys(fixtureKeys).find(
      (name) => headers.get("Authorization") === `Bearer ${fixtureKeys[name]}`,
    );
    if (url.href === modelsEndpoint && method === "GET" && account) {
      record({
        type: "catalog",
        account,
        status: account === "rejected" ? 401 : 200,
      });
      if (account === "rejected")
        return Response.json(
          {
            error: {
              message: "Rejected fixture credential.",
              code: "invalid_api_key",
            },
          },
          { status: 401 },
        );
      const permitted = account === "desktop" ? desktopModels : phoneModels;
      return Response.json({
        object: "list",
        data: [...permitted, "fixture-unrelated-model"].map((id) => ({
          id,
          object: "model",
          created: 0,
          owned_by: "openai",
        })),
      });
    }

    if (
      url.href === completionEndpoint &&
      method === "POST" &&
      account === "desktop"
    ) {
      const round = ++completions;
      if (round <= responses.length && typeof init?.body === "string") {
        const body = JSON.parse(init.body);
        const [system, user] = body.messages ?? [];
        const content =
          typeof user?.content === "string"
            ? user.content
            : user?.content?.find(({ type }) => type === "text")?.text;
        const context =
          typeof content === "string" ? JSON.parse(content) : undefined;
        const entities = context?.project?.entities ?? [];
        const firstPellet = entities.find(({ id }) => id === pellets[0].id);
        const readyWall = Boolean(
          entities.some(({ id, stage }) => id === wallId && stage === "ready"),
        );
        const readyGhost = Boolean(
          entities.some(({ id, stage }) => id === ghostId && stage === "ready"),
        );
        const collectible = firstPellet?.behavior?.type === "collect";
        const openRouterFields =
          Object.hasOwn(body, "max_tokens") ||
          Object.hasOwn(body, "reasoning") ||
          Object.hasOwn(body, "provider") ||
          headers.has("HTTP-Referer") ||
          headers.has("X-Title");
        const leakedTail = Boolean(content?.includes(truncatedPrefix));
        const compacted =
          context?.continuation?.reason === "output-limit" &&
          Number.isSafeInteger(context.continuation.acceptedCommands) &&
          context.continuation.acceptedCommands > 0 &&
          !Object.hasOwn(context, "recentConversation");
        const valid =
          body.model === desktopModel &&
          body.max_completion_tokens === generationCap &&
          body.reasoning_effort === "low" &&
          body.service_tier === "default" &&
          body.store === false &&
          body.stream === true &&
          body.response_format?.type === "json_object" &&
          body.messages?.length === 2 &&
          system.role === "system" &&
          user.role === "user" &&
          context?.instruction === gamePrompt &&
          !openRouterFields &&
          !leakedTail &&
          (round === 1 ||
            (compacted && readyWall && typeof user.content === "string")) &&
          (round !== 3 || (readyGhost && collectible));
        record({
          type: "completion",
          round,
          valid,
          model: desktopModel,
          maxCompletionTokens: Number.isSafeInteger(body.max_completion_tokens)
            ? body.max_completion_tokens
            : null,
          lowReasoning: body.reasoning_effort === "low",
          defaultServiceTier: body.service_tier === "default",
          storeDisabled: body.store === false,
          jsonObject: body.response_format?.type === "json_object",
          openRouterFields,
          compacted,
          readyWall,
          readyGhost,
          collectible,
          requestBytes: Buffer.byteLength(init.body),
        });
        if (valid) return sse(round);
      }
      record({ type: "invalid-completion", round });
      return Response.json(
        { error: "Unplanned direct OpenAI fixture request." },
        { status: 400 },
      );
    }

    // Never hand an external request or relative redirect to the native fetch.
    record({ type: "blocked-network", host: url.hostname });
    throw Error(
      "The direct OpenAI fixture blocked an unexpected network request.",
    );
  };
}
