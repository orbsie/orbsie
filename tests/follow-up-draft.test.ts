import { expect, it } from "vitest";
import {
  readFollowUpDraft,
  writeFollowUpDraft,
} from "../src/lib/follow-up-draft";

it("retains a queued prompt only for its saved project and account", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  const scope = { projectId: "world-1", accountId: "creator" };
  const draft = {
    ...scope,
    text: "Make this part turquoise.",
    selected: "lantern-body",
    targetLabel: "Lantern body",
    campaignScope: { kind: "level" as const, id: "later-scene" },
  };
  writeFollowUpDraft(draft, storage);
  expect(readFollowUpDraft(scope, storage)).toEqual(draft);
  expect(
    readFollowUpDraft({ ...scope, projectId: "world-2" }, storage),
  ).toBeUndefined();
  expect(
    readFollowUpDraft({ ...scope, accountId: null }, storage),
  ).toBeUndefined();

  const sharedDraft = {
    ...draft,
    campaignScope: {
      kind: "shared-asset" as const,
      id: "3D_" + "x".repeat(77),
    },
  };
  writeFollowUpDraft(sharedDraft, storage);
  expect(readFollowUpDraft(scope, storage)).toEqual(sharedDraft);

  const key = [...values.keys()][0];
  values.set(key, JSON.stringify({ ...draft, status: "ready" }));
  expect(readFollowUpDraft(scope, storage)).toBeUndefined();
  writeFollowUpDraft(null, storage);
  expect(readFollowUpDraft(scope, storage)).toBeUndefined();
});
