import { describe, expect, it } from "vitest";
import { adoptPrehydrationDraft } from "../src/lib/prehydration-draft";
import { createPromptStore } from "../src/components/shell/prompt-store";

// The landing composer is server-rendered. Text typed before React hydrates
// is only in the DOM; the controlled field's next render cleared it and left
// Create disabled (since 9602fd40). The browser check is
// scratchpad W8-RELIABILITY/probe/prehydration-typing.mjs.
describe("prompt typed before hydration", () => {
  it("becomes the draft, so the field keeps it and Create is enabled", () => {
    const draft = createPromptStore();
    let renders = 0;
    draft.subscribe(() => renders++);
    expect(
      adoptPrehydrationDraft(
        { value: "A tiny lighthouse on a rocky island" },
        draft,
      ),
    ).toBe(true);
    expect(draft.get()).toBe("A tiny lighthouse on a rocky island");
    expect(renders).toBe(1);
  });

  it("keeps a draft the app already holds and ignores blank or missing fields", () => {
    const held = createPromptStore("Restored request");
    expect(adoptPrehydrationDraft({ value: "typed" }, held)).toBe(false);
    expect(held.get()).toBe("Restored request");

    const empty = createPromptStore();
    expect(adoptPrehydrationDraft({ value: "" }, empty)).toBe(false);
    expect(adoptPrehydrationDraft({ value: "  \n " }, empty)).toBe(false);
    expect(adoptPrehydrationDraft(null, empty)).toBe(false);
    expect(adoptPrehydrationDraft(undefined, empty)).toBe(false);
    expect(empty.get()).toBe("");
  });
});
