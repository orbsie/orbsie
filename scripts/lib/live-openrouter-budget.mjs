// Optional Node preload for an isolated local acceptance server. Never logs content or keys.
import { writeFileSync } from "node:fs";
export function validateLiveInference(url, body, calls, limit) {
  if (url !== "https://openrouter.ai/api/v1/chat/completions")
    throw Error("Live acceptance permits only the OpenRouter chat endpoint.");
  if (
    body.model !== "deepseek/deepseek-v4.1-flash-1017" ||
    !Number.isInteger(body.max_tokens) ||
    body.max_tokens < 1 ||
    body.max_tokens > 4096 ||
    calls >= limit
  )
    throw Error("Live acceptance model, output, or call budget exceeded.");
}
if (process.env.ORBSIE_LIVE_BUDGET_REPORT) {
  const limit = Number(process.env.ORBSIE_LIVE_CALL_LIMIT ?? "2");
  if (![1, 2, 3].includes(limit))
    throw Error("Invalid live acceptance call limit.");
  const report = {
    model: "deepseek/deepseek-v4.1-flash-1017",
    limit,
    requests: [],
    blocked: 0,
  };
  const save = () =>
    writeFileSync(
      process.env.ORBSIE_LIVE_BUDGET_REPORT,
      JSON.stringify(report, null, 2) + "\n",
      { mode: 0o600 },
    );
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const method =
      init?.method ?? (input instanceof Request ? input.method : "GET");
    if (
      method.toUpperCase() === "POST" &&
      /openrouter\.ai|ai-gateway\.vercel\.sh/.test(new URL(url).hostname)
    ) {
      let body;
      try {
        body = JSON.parse(
          typeof init?.body === "string"
            ? init.body
            : await input.clone().text(),
        );
        validateLiveInference(url, body, report.requests.length, limit);
      } catch {
        report.blocked++;
        save();
        throw Error(
          "Live acceptance rejected a request outside its fixed budget.",
        );
      }
      const entry = {
        number: report.requests.length + 1,
        outputCap: body.max_tokens,
        startedAt: new Date().toISOString(),
        status: "pending",
      };
      report.requests.push(entry);
      save();
      try {
        const response = await nativeFetch(input, init);
        entry.status = response.status;
        save();
        return response;
      } catch {
        entry.status = "transport-error";
        save();
        throw Error("Live acceptance upstream transport failed.");
      }
    }
    return nativeFetch(input, init);
  };
  save();
}
