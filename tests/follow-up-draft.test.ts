import { expect, it } from "vitest";
import {
  readFollowUpDraft,
  wasFollowUpApplied,
  writeFollowUpDraft,
} from "../src/lib/follow-up-draft";
import { blankProject } from "../src/lib/protocol";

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

it("keeps an interrupted scoped attempt and recognizes its durable result once", () => {
  const before = blankProject();
  const draft = {
    accountId: null,
    projectId: before.id,
    selected: "warden",
    text: "Make the Warden slower",
    attempt: { revision: before.revision, messageIndex: 0 },
  };
  const after = {
    ...before,
    revision: before.revision + 2,
    messages: [
      { role: "user" as const, text: draft.text, entityId: "warden" },
      { role: "assistant" as const, text: "Scene updated." },
    ],
  };
  expect(wasFollowUpApplied(draft, before)).toBe(false);
  expect(
    wasFollowUpApplied(draft, {
      ...after,
      messages: after.messages.slice(0, 1),
    }),
  ).toBe(false);
  expect(
    wasFollowUpApplied({ ...draft, selected: "another-actor" }, after),
  ).toBe(false);
  expect(wasFollowUpApplied(draft, after)).toBe(true);
});
