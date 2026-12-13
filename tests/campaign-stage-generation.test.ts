import { afterEach, expect, it, vi } from "vitest";
import { blankProject } from "../src/lib/protocol";
import { generateCampaignStage } from "../src/lib/server/campaign-stage-generation";
import { DEEPSEEK_FLASH_1017_MODEL } from "../src/lib/server/free-provider-config";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function stage() {
  return generateCampaignStage({
    key: "synthetic-campaign-key",
    model: DEEPSEEK_FLASH_1017_MODEL,
    prompt: "Update this campaign level's lighting.",
    project: blankProject(),
    capturePlan: false,
    signal: new AbortController().signal,
  });
}

it.each([
  { configured: undefined, allowance: 65_536 },
  { configured: "16384", allowance: 16_384 },
  { configured: "10000", allowance: 10_000 },
  { configured: "4096", allowance: 4_096 },
  { configured: "512", allowance: 512 },
])(
  "sends only the $allowance-token campaign allowance",
  async ({ configured, allowance }) => {
    vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", configured);
    const fetcher = vi.fn<typeof fetch>(async () => {
      const content = JSON.stringify({
        commands: [{ type: "commit_revision", message: "Level ready." }],
      });
      return new Response(
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
      );
    });
    vi.stubGlobal("fetch", fetcher);

    expect(await stage()).toMatchObject({ project: expect.any(Object) });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toMatchObject({
      model: DEEPSEEK_FLASH_1017_MODEL,
      max_tokens: allowance,
    });
  },
);

it("rejects an invalid campaign budget before sending an inference request", async () => {
  vi.stubEnv("ORBSIE_GENERATION_MAX_TOKENS", "512.5");
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  await expect(stage()).rejects.toThrow(/invalid generation output budget/i);
  expect(fetcher).not.toHaveBeenCalled();
});
