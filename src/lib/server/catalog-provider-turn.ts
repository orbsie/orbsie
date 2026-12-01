import { SceneProtocolError } from "../generation-diagnostics";
import { CATALOG_TOOL_MAX_ARGUMENT_BYTES } from "./asset-catalog-tools";

const MAX_TOOL_CALLS = 2;
const MAX_TRANSCRIPT_BYTES = 128 * 1024;
const MIN_CONTINUATION_TOKENS = 128;

type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

type CatalogToolHistory = [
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

export function invalidCatalogToolTurn() {
  return new SceneProtocolError("tool_calls", {
    protocolSubreason: "catalog-tool-turn-invalid",
    message:
      "The catalog lookup could not be completed. Try again to continue building.",
  });
}

/** Capture only the first native tool turn. The scene stream stays independent. */
export function createCatalogProviderTurn() {
  const calls: (ToolCall | undefined)[] = [];
  const encoder = new TextEncoder();
  let content = "";
  let reasoning = "";
  let transcriptBytes = 0;
  let completionTokens: number | undefined;
  let invalid = false;
  return {
    observe(usage: unknown, delta?: Record<string, unknown>) {
      const used = record(usage)?.completion_tokens;
      if (typeof used === "number" && Number.isSafeInteger(used) && used > 0)
        completionTokens = used;

      if (!delta || invalid) return;
      const text = typeof delta.content === "string" ? delta.content : "";
      const details =
        typeof delta.reasoning_content === "string"
          ? delta.reasoning_content
          : typeof delta.reasoning === "string"
            ? delta.reasoning
            : "";
      transcriptBytes +=
        encoder.encode(text).byteLength + encoder.encode(details).byteLength;
      if (transcriptBytes > MAX_TRANSCRIPT_BYTES) {
        invalid = true;
        return;
      }
      content += text;
      reasoning += details;

      if (delta.tool_calls === undefined || delta.tool_calls === null) return;
      if (
        !Array.isArray(delta.tool_calls) ||
        delta.tool_calls.length > MAX_TOOL_CALLS
      )
        throw invalidCatalogToolTurn();
      for (const raw of delta.tool_calls) {
        const fragment = record(raw);
        const index = fragment?.index;
        if (
          !fragment ||
          typeof index !== "number" ||
          !Number.isInteger(index) ||
          index < 0 ||
          index >= MAX_TOOL_CALLS ||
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
          call.function[field] += piece;
        }
        if (
          call.function.name.length > 64 ||
          encoder.encode(call.function.arguments).byteLength >
            CATALOG_TOOL_MAX_ARGUMENT_BYTES
        )
          throw invalidCatalogToolTurn();
      }
    },

    get hasCalls() {
      return calls.length > 0;
    },

    continuation(
      maxTokens: number,
      execute: (name: string, args: string) => string,
    ) {
      const toolCalls: ToolCall[] = [];
      if (invalid || !calls.length) throw invalidCatalogToolTurn();
      for (const call of calls) {
        if (
          !call?.id ||
          !/^[a-zA-Z0-9_-]{1,64}$/.test(call.function.name) ||
          toolCalls.some(({ id }) => id === call.id)
        )
          throw invalidCatalogToolTurn();
        toolCalls.push(call);
      }
      const remaining = maxTokens - (completionTokens ?? maxTokens);
      if (remaining < MIN_CONTINUATION_TOKENS)
        throw new SceneProtocolError("tool_calls", {
          protocolSubreason: "catalog-tool-budget-unavailable",
          message:
            "The catalog lookup left too little verified model budget to finish this turn.",
        });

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
      return { messages, maxTokens: remaining, callCount: toolCalls.length };
    },
  };
}
