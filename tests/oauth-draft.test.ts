import { expect, it } from "vitest";
import { encodeOAuthDraft, decodeOAuthDraft } from "../src/lib/oauth-draft";
import { OPENROUTER_OAUTH_TTL_MS } from "../src/lib/openrouter-oauth";
const draft = {
  version: 1 as const,
  state: "a".repeat(43),
  createdAt: 1000,
  prompt: "Make a garden 🌷",
  projectId: "world-1",
  selectedId: "tree-1",
};
it("round trips scoped authoring input without allowing credential fields", () => {
  expect(decodeOAuthDraft(encodeOAuthDraft(draft), draft, 1001)).toEqual(draft);
  expect(() =>
    encodeOAuthDraft({ ...draft, key: "secret" } as typeof draft),
  ).toThrow();
});
it("restores a matched same-tab draft after authorization expires", () => {
  expect(
    decodeOAuthDraft(
      encodeOAuthDraft(draft),
      draft,
      draft.createdAt + OPENROUTER_OAUTH_TTL_MS + 1,
    ),
  ).toEqual(draft);
});
it("ignores future, malformed and mismatched context", () => {
  const encoded = encodeOAuthDraft(draft);
  expect(
    decodeOAuthDraft(encoded, { ...draft, state: "b".repeat(43) }, 1001),
  ).toBeNull();
  expect(
    decodeOAuthDraft(encoded, { ...draft, createdAt: 999 }, 1001),
  ).toBeNull();
  expect(decodeOAuthDraft(encoded, draft, 999)).toBeNull();
  expect(decodeOAuthDraft("{", draft)).toBeNull();
  expect(decodeOAuthDraft("x".repeat(30001), draft)).toBeNull();
});
