import { imageInputSupport } from "./input-modalities";

export type Capability = {
  supported: boolean | "unknown";
  source: "catalog" | "provider-contract" | "unspecified";
};
export type ModelCapabilities = {
  text: Capability;
  streamingText: Capability;
  tools: Capability;
  structuredOutput: Capability;
  /** OpenRouter's response_format=json_object request shape. */
  jsonObject?: Capability;
  /** OpenRouter's structured_outputs response_format=json_schema request shape. */
  jsonSchema?: Capability;
  /** Catalog-advertised image input support; unknown is not authorization. */
  imageInput?: Capability;
};
const unknown = (): Capability => ({
  supported: "unknown",
  source: "unspecified",
});
export function modelCapabilities(
  model: Record<string, unknown>,
  provider: "openrouter" | "gateway",
): ModelCapabilities {
  const architecture =
    model.architecture && typeof model.architecture === "object"
      ? (model.architecture as Record<string, unknown>)
      : {};
  const modalities =
    model.modalities && typeof model.modalities === "object"
      ? (model.modalities as Record<string, unknown>)
      : {};
  const output = architecture.output_modalities ?? modalities.output;
  const input =
    provider === "openrouter"
      ? architecture.input_modalities
      : modalities.input;
  const text: Capability = Array.isArray(output)
    ? { supported: output.includes("text"), source: "catalog" }
    : provider === "gateway" && typeof model.type === "string"
      ? { supported: model.type === "language", source: "catalog" }
      : unknown();
  const parameters = Array.isArray(model.supported_parameters)
    ? model.supported_parameters
    : undefined;
  const tags = Array.isArray(model.tags) ? model.tags : [];
  const tools: Capability = parameters
    ? { supported: parameters.includes("tools"), source: "catalog" }
    : tags.includes("tool-use")
      ? { supported: true, source: "catalog" }
      : unknown();
  const advertisedStructuredOutput =
    parameters?.includes("structured_outputs") ||
    parameters?.includes("response_format");
  const structuredOutput: Capability = advertisedStructuredOutput
    ? { supported: true, source: "catalog" }
    : provider === "openrouter" && parameters
      ? { supported: false, source: "catalog" }
      : unknown();
  const jsonObject: Capability =
    provider === "openrouter" && parameters
      ? {
          supported: parameters.includes("response_format"),
          source: "catalog",
        }
      : unknown();
  const jsonSchema: Capability =
    provider === "openrouter" && parameters
      ? {
          supported: parameters.includes("structured_outputs"),
          source: "catalog",
        }
      : unknown();
  const imageSupported = imageInputSupport(input);
  const deepSeekFlashOpenRouter =
    provider === "openrouter" &&
    model.id === "deepseek/deepseek-v4.1-flash-1017";
  const imageInput: Capability =
    imageSupported === "unknown" && deepSeekFlashOpenRouter
      ? { supported: true, source: "provider-contract" }
      : {
          supported: imageSupported,
          source: imageSupported === "unknown" ? "unspecified" : "catalog",
        };
  const streamingText: Capability =
    text.supported === false
      ? { supported: false, source: "catalog" }
      : provider === "openrouter" && text.supported === true
        ? { supported: true, source: "provider-contract" }
        : unknown();
  return {
    text,
    streamingText,
    tools,
    structuredOutput,
    jsonObject,
    jsonSchema,
    imageInput,
  };
}
/** The relay validates complete NDJSON records; native tools/schema are optional. */
export function modelSupportsGeneration(model: {
  capabilities?: ModelCapabilities;
}) {
  return (
    model.capabilities?.text.supported !== false &&
    model.capabilities?.streamingText.supported !== false
  );
}
