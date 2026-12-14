type JsonRecord = Record<string, unknown>;

export type OpenAIResponsesReasoningItem = {
  readonly type: "reasoning";
  readonly id?: string;
  readonly summary: readonly unknown[];
  readonly encrypted_content: string;
};

type ChatMessage = {
  readonly role: string;
  readonly content?: unknown;
  readonly tool_calls?: readonly {
    readonly id: string;
    readonly type: string;
    readonly function: { readonly name: string; readonly arguments: string };
  }[];
  readonly tool_call_id?: string;
};

type ChatToolDefinition = {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description?: string;
    readonly parameters?: Readonly<Record<string, unknown>>;
  };
};

type ChatResponseFormat =
  | { readonly type: "json_object" }
  | {
      readonly type: "json_schema";
      readonly json_schema: {
        readonly name: string;
        readonly strict?: boolean;
        readonly schema: Readonly<Record<string, unknown>>;
      };
    };

export type ChatCompletionRequestPayload = {
  readonly model: string;
  readonly stream?: boolean;
  readonly max_completion_tokens?: number;
  readonly max_tokens?: number;
  readonly reasoning_effort?: string;
  readonly service_tier?: string;
  readonly store?: boolean;
  readonly response_format?: ChatResponseFormat;
  readonly tools?: readonly ChatToolDefinition[];
  readonly parallel_tool_calls?: boolean;
  readonly tool_choice?: string;
  readonly messages: readonly ChatMessage[];
};

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function toResponsesContentParts(content: unknown): JsonRecord[] {
  if (typeof content === "string") {
    return [{ type: "input_text", text: content }];
  }
  if (!Array.isArray(content)) return [];
  const parts: JsonRecord[] = [];
  for (const part of content) {
    if (!isRecord(part)) continue;
    if (part.type === "text" && typeof part.text === "string") {
      parts.push({ type: "input_text", text: part.text });
    } else if (
      part.type === "image_url" &&
      isRecord(part.image_url) &&
      typeof part.image_url.url === "string"
    ) {
      parts.push({ type: "input_image", image_url: part.image_url.url });
    }
  }
  return parts;
}

/**
 * Translate Orbsie's internal Chat Completions payload into an OpenAI
 * `/v1/responses` request so reasoning models (e.g. `gpt-6-astra` with low
 * reasoning effort) can invoke native function tools.
 */
export function buildOpenAIResponsesRequest(
  chat: ChatCompletionRequestPayload,
  reasoningByCallId?: ReadonlyMap<string, readonly OpenAIResponsesReasoningItem[]>,
): JsonRecord {
  const instructionBlocks: string[] = [];
  const input: JsonRecord[] = [];
  let sawNonSystem = false;

  for (const message of chat.messages) {
    if (message.role === "system") {
      const text = typeof message.content === "string" ? message.content : "";
      if (!sawNonSystem) {
        if (text) instructionBlocks.push(text);
      } else if (text) {
        input.push({
          type: "message",
          role: "developer",
          content: [{ type: "input_text", text }],
        });
      }
      continue;
    }
    sawNonSystem = true;
    if (message.role === "user") {
      input.push({
        type: "message",
        role: "user",
        content: toResponsesContentParts(message.content),
      });
    } else if (message.role === "assistant") {
      if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
        const echoed = new Set<string>();
        for (const call of message.tool_calls) {
          for (const item of reasoningByCallId?.get(call.id) ?? []) {
            const key = item.id ?? item.encrypted_content;
            if (echoed.has(key)) continue;
            echoed.add(key);
            input.push({
              type: "reasoning",
              ...(item.id ? { id: item.id } : {}),
              summary: item.summary,
              encrypted_content: item.encrypted_content,
            });
          }
        }
        for (const call of message.tool_calls) {
          input.push({
            type: "function_call",
            call_id: call.id,
            name: call.function.name,
            arguments: call.function.arguments,
          });
        }
      } else if (typeof message.content === "string" && message.content) {
        input.push({
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: message.content }],
        });
      }
    } else if (message.role === "tool" && typeof message.tool_call_id === "string") {
      input.push({
        type: "function_call_output",
        call_id: message.tool_call_id,
        output: typeof message.content === "string" ? message.content : "",
      });
    }
  }

  let textFormat: JsonRecord | undefined;
  if (chat.response_format?.type === "json_object") {
    textFormat = { type: "json_object" };
  } else if (chat.response_format?.type === "json_schema") {
    const spec = chat.response_format.json_schema;
    textFormat = {
      type: "json_schema",
      name: spec.name,
      ...(spec.strict !== undefined ? { strict: spec.strict } : {}),
      schema: spec.schema,
    };
  }

  const tools = chat.tools?.map((tool) => ({
    type: "function" as const,
    name: tool.function.name,
    ...(tool.function.description !== undefined
      ? { description: tool.function.description }
      : {}),
    ...(tool.function.parameters !== undefined
      ? { parameters: tool.function.parameters }
      : {}),
    strict: false,
  }));

  const maxOutputTokens = chat.max_completion_tokens ?? chat.max_tokens;
  return {
    model: chat.model,
    stream: true,
    store: false,
    service_tier: chat.service_tier ?? "default",
    ...(maxOutputTokens !== undefined
      ? { max_output_tokens: maxOutputTokens }
      : {}),
    reasoning: { effort: chat.reasoning_effort ?? "low" },
    include: ["reasoning.encrypted_content"],
    ...(instructionBlocks.length > 0
      ? { instructions: instructionBlocks.join("\n\n") }
      : {}),
    input,
    ...(textFormat ? { text: { format: textFormat } } : {}),
    ...(tools?.length ? { tools } : {}),
    ...(tools?.length && chat.parallel_tool_calls !== undefined
      ? { parallel_tool_calls: chat.parallel_tool_calls }
      : {}),
    ...(tools?.length && chat.tool_choice !== undefined
      ? { tool_choice: chat.tool_choice }
      : {}),
  };
}

function mapResponsesUsage(raw: unknown): JsonRecord | undefined {
  if (!isRecord(raw)) return undefined;
  const outputTokens =
    typeof raw.output_tokens === "number" ? raw.output_tokens : undefined;
  const inputTokens =
    typeof raw.input_tokens === "number" ? raw.input_tokens : undefined;
  const totalTokens =
    typeof raw.total_tokens === "number" ? raw.total_tokens : undefined;
  if (outputTokens === undefined && inputTokens === undefined) return undefined;
  return {
    ...(inputTokens !== undefined ? { prompt_tokens: inputTokens } : {}),
    ...(outputTokens !== undefined ? { completion_tokens: outputTokens } : {}),
    ...(totalTokens !== undefined ? { total_tokens: totalTokens } : {}),
  };
}

/**
 * Adapt an OpenAI `/v1/responses` SSE stream into standard Chat Completions
 * `data: {...}\n\n` events so the downstream protocol parser, grace handling,
 * and catalog tool controller stay unified.
 */
export function createOpenAIResponsesToChatStream(
  onReasoningForCall?: (
    callId: string,
    items: readonly OpenAIResponsesReasoningItem[],
  ) => void,
): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  let nextToolIndex = 0;
  let sawToolCall = false;
  let sawRefusal = false;
  let emittedTerminal = false;
  const toolCallsByItemId = new Map<
    string,
    { index: number; callId: string; name: string; sawArgsDelta: boolean }
  >();
  const roundReasoning: OpenAIResponsesReasoningItem[] = [];

  function emit(
    controller: TransformStreamDefaultController<Uint8Array>,
    payload: JsonRecord | "[DONE]",
  ) {
    const line =
      payload === "[DONE]"
        ? "data: [DONE]\n\n"
        : `data: ${JSON.stringify(payload)}\n\n`;
    controller.enqueue(encoder.encode(line));
  }

  function handleData(
    text: string,
    controller: TransformStreamDefaultController<Uint8Array>,
  ) {
    if (!text || text === "[DONE]") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Forward malformed payload verbatim so generation's strict protocol error triggers.
      controller.enqueue(encoder.encode(`data: ${text}\n\n`));
      return;
    }
    if (!isRecord(parsed)) return;
    const type = typeof parsed.type === "string" ? parsed.type : "";

    if (type === "response.output_text.delta") {
      if (typeof parsed.delta === "string" && parsed.delta.length > 0) {
        emit(controller, { choices: [{ delta: { content: parsed.delta } }] });
      }
      return;
    }

    if (type === "response.refusal.delta") {
      sawRefusal = true;
      if (typeof parsed.delta === "string") {
        emit(controller, { choices: [{ delta: { refusal: parsed.delta } }] });
      }
      return;
    }

    if (type === "response.output_item.added" && isRecord(parsed.item)) {
      const item = parsed.item;
      if (item.type === "function_call") {
        const itemId =
          typeof item.id === "string" && item.id
            ? item.id
            : `fc_${nextToolIndex}`;
        const callId =
          typeof item.call_id === "string" && item.call_id
            ? item.call_id
            : itemId;
        const name = typeof item.name === "string" ? item.name : "";
        const index = nextToolIndex++;
        sawToolCall = true;
        toolCallsByItemId.set(itemId, {
          index,
          callId,
          name,
          sawArgsDelta: false,
        });
        emit(controller, {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index,
                    id: callId,
                    type: "function",
                    function: { name, arguments: "" },
                  },
                ],
              },
            },
          ],
        });
      }
      return;
    }

    if (type === "response.function_call_arguments.delta") {
      const itemId = typeof parsed.item_id === "string" ? parsed.item_id : "";
      const entry = toolCallsByItemId.get(itemId);
      if (entry && typeof parsed.delta === "string" && parsed.delta.length > 0) {
        entry.sawArgsDelta = true;
        emit(controller, {
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: entry.index,
                    function: { arguments: parsed.delta },
                  },
                ],
              },
            },
          ],
        });
      }
      return;
    }

    if (type === "response.output_item.done" && isRecord(parsed.item)) {
      const item = parsed.item;
      if (
        item.type === "reasoning" &&
        typeof item.encrypted_content === "string" &&
        item.encrypted_content.length > 0
      ) {
        roundReasoning.push({
          type: "reasoning",
          ...(typeof item.id === "string" && item.id ? { id: item.id } : {}),
          summary: Array.isArray(item.summary) ? item.summary : [],
          encrypted_content: item.encrypted_content,
        });
      } else if (item.type === "function_call") {
        const itemId = typeof item.id === "string" ? item.id : "";
        const callId =
          typeof item.call_id === "string" && item.call_id
            ? item.call_id
            : itemId;
        let entry = toolCallsByItemId.get(itemId);
        if (!entry) {
          const index = nextToolIndex++;
          const name = typeof item.name === "string" ? item.name : "";
          sawToolCall = true;
          entry = { index, callId, name, sawArgsDelta: false };
          toolCallsByItemId.set(itemId || callId, entry);
          emit(controller, {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index,
                      id: callId,
                      type: "function",
                      function: {
                        name,
                        arguments:
                          typeof item.arguments === "string"
                            ? item.arguments
                            : "",
                      },
                    },
                  ],
                },
              },
            ],
          });
          entry.sawArgsDelta = true;
        } else if (
          !entry.sawArgsDelta &&
          typeof item.arguments === "string" &&
          item.arguments.length > 0
        ) {
          entry.sawArgsDelta = true;
          emit(controller, {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: entry.index,
                      function: { arguments: item.arguments },
                    },
                  ],
                },
              },
            ],
          });
        }
        if (onReasoningForCall && roundReasoning.length > 0 && callId) {
          onReasoningForCall(callId, [...roundReasoning]);
        }
      }
      return;
    }

    if (type === "response.completed" || type === "response.incomplete") {
      if (emittedTerminal) return;
      emittedTerminal = true;
      const response = isRecord(parsed.response) ? parsed.response : undefined;
      const incompleteReason = isRecord(response?.incomplete_details)
        ? response.incomplete_details.reason
        : undefined;
      const finishReason =
        type === "response.incomplete" &&
        incompleteReason === "max_output_tokens"
          ? "length"
          : sawToolCall
            ? "tool_calls"
            : sawRefusal
              ? "refusal"
              : "stop";
      emit(controller, { choices: [{ finish_reason: finishReason }] });
      const usage = mapResponsesUsage(response?.usage);
      if (usage) emit(controller, { choices: [], usage });
      emit(controller, "[DONE]");
      return;
    }

    if (type === "response.failed" || type === "error") {
      const response = isRecord(parsed.response) ? parsed.response : undefined;
      const error = response?.error ?? parsed.error ?? { message: "Provider response failed." };
      emit(controller, { error });
      return;
    }
  }

  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const rawLine of lines) {
        const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
        if (line.startsWith("data:")) {
          handleData(line.slice(5).trim(), controller);
        }
      }
    },
    flush(controller) {
      buffer += decoder.decode();
      if (buffer) {
        const line = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
        if (line.startsWith("data:")) {
          handleData(line.slice(5).trim(), controller);
        }
      }
    },
  });
}
