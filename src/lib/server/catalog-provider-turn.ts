import { MAX_CATALOG_LOOKUP_ROUNDS } from "../generation-rounds";
import { SceneProtocolError } from "../generation-diagnostics";
import { CATALOG_TOOL_MAX_ARGUMENT_BYTES } from "./asset-catalog-tools";

const MAX_TOOL_CALLS = 2;
const MAX_TRANSCRIPT_BYTES = 128 * 1024;
export const MIN_CATALOG_CONTINUATION_TOKENS = 128;
export const MAX_CATALOG_HISTORY_BYTES = 32 * 1024;

/** The server can reduce or disable lookups without changing client requests. */
export function catalogLookupRoundLimit() {
  const configured = process.env.ORBSIE_CATALOG_LOOKUP_ROUNDS;
  if (configured === undefined || configured === "")
    return process.env.ORBSIE_GENERATION_CONTINUATIONS === "0"
      ? 0
      : MAX_CATALOG_LOOKUP_ROUNDS;
  if (!/^\d+$/.test(configured)) return 0;
  return Math.min(MAX_CATALOG_LOOKUP_ROUNDS, Number(configured));
}

type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type CatalogToolHistory = [
  {
    role: "assistant";
    content: string | null;
    reasoning_content?: string;
    tool_calls: ToolCall[];
  },
  ...{ role: "tool"; tool_call_id: string; content: string }[],
];

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Record<string, unknown>;
}

export function catalogToolBudgetUnavailable() {
  return new SceneProtocolError("tool_calls", {
    protocolSubreason: "catalog-tool-budget-unavailable",
    message:
      "The catalog lookup used the available model allowance for this turn.",
  });
}

export function invalidCatalogToolTurn() {
  return new SceneProtocolError("tool_calls", {
    protocolSubreason: "catalog-tool-turn-invalid",
    message:
      "The catalog lookup could not be completed. Try again to continue building.",
  });
}

/** Collect an indexed Chat Completions tool call and its trailing usage. */
export function createCatalogProviderTurn(nativeOpenAI = false) {
  const maxCalls = nativeOpenAI ? 1 : MAX_TOOL_CALLS;
  const calls: (ToolCall | undefined)[] = [];
  const encoder = new TextEncoder();
  let content = "";
  let reasoning = "";
  let transcriptBytes = 0;
  let completionTokens: number | undefined;
  let invalid = false;
  let sawCall = false;
  let sceneContentSeen = false;

  function observeDelta(delta: Record<string, unknown>) {
    const text = typeof delta.content === "string" ? delta.content : "";
    const details =
      typeof delta.reasoning_content === "string"
        ? delta.reasoning_content
        : typeof delta.reasoning === "string"
          ? delta.reasoning
          : "";
    sceneContentSeen ||= Boolean(text.trim());
    if (!nativeOpenAI) {
      transcriptBytes +=
        encoder.encode(text).byteLength + encoder.encode(details).byteLength;
      if (transcriptBytes > MAX_TRANSCRIPT_BYTES)
        throw invalidCatalogToolTurn();
      content += text;
      reasoning += details;
    }

    if (delta.tool_calls === undefined || delta.tool_calls === null) return;
    if (!Array.isArray(delta.tool_calls) || delta.tool_calls.length > maxCalls)
      throw invalidCatalogToolTurn();
    for (const raw of delta.tool_calls) {
      const fragment = record(raw);
      const index = fragment?.index;
      if (
        !fragment ||
        typeof index !== "number" ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= maxCalls ||
        (fragment.type != null && fragment.type !== "function")
      )
        throw invalidCatalogToolTurn();
      const call = (calls[index] ??= {
        id: "",
        type: "function",
        function: { name: "", arguments: "" },
      });
      if (fragment.id != null) {
        if (
          typeof fragment.id !== "string" ||
          !/^[a-zA-Z0-9_-]{1,128}$/.test(fragment.id) ||
          (call.id && fragment.id !== call.id)
        )
          throw invalidCatalogToolTurn();
        call.id = fragment.id;
      }
      if (fragment.function == null) continue;
      const fn = record(fragment.function);
      if (!fn) throw invalidCatalogToolTurn();
      for (const field of ["name", "arguments"] as const) {
        const piece = fn[field];
        if (piece == null) continue;
        if (typeof piece !== "string") throw invalidCatalogToolTurn();
        const next = call.function[field] + piece;
        const limit = field === "name" ? 64 : CATALOG_TOOL_MAX_ARGUMENT_BYTES;
        if (next.length > limit || encoder.encode(next).byteLength > limit)
          throw invalidCatalogToolTurn();
        call.function[field] = next;
      }
    }
  }

  function remainingTokens(maxTokens: number) {
    const remaining = maxTokens - (completionTokens ?? maxTokens);
    if (remaining < MIN_CATALOG_CONTINUATION_TOKENS)
      throw catalogToolBudgetUnavailable();
    return remaining;
  }

  return {
    observe(usage: unknown, delta?: Record<string, unknown>) {
      const used = record(usage)?.completion_tokens;
      if (typeof used === "number" && Number.isSafeInteger(used) && used > 0)
        completionTokens = Math.max(completionTokens ?? 0, used);
      if (!delta || invalid) return;
      if (delta.tool_calls != null)
        sawCall ||=
          !Array.isArray(delta.tool_calls) || delta.tool_calls.length > 0;
      try {
        observeDelta(delta);
      } catch (error) {
        if (!nativeOpenAI || !(error instanceof SceneProtocolError))
          throw error;
        // Read through the usage trailer before evaluating a tool-free recovery.
        invalid = true;
      }
    },

    get hasCalls() {
      return sawCall;
    },

    remainingTokens,

    exchange(execute: (name: string, args: string) => string) {
      const toolCalls: ToolCall[] = [];
      if (invalid || !calls.length || (nativeOpenAI && sceneContentSeen))
        throw invalidCatalogToolTurn();
      for (const call of calls) {
        if (
          !call?.id ||
          !/^[a-zA-Z0-9_-]{1,64}$/.test(call.function.name) ||
          toolCalls.some(({ id }) => id === call.id)
        )
          throw invalidCatalogToolTurn();
        toolCalls.push(call);
      }
      const messages: CatalogToolHistory = [
        {
          role: "assistant",
          content: content || null,
          ...(reasoning ? { reasoning_content: reasoning } : {}),
          tool_calls: toolCalls,
        },
      ];
      for (const call of toolCalls) {
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: execute(call.function.name, call.function.arguments),
        });
      }
      return { messages, callCount: toolCalls.length };
    },
  };
}
