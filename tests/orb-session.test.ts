import { describe, expect, it, vi } from "vitest";
import { decodeWorld, shareWorld } from "../src/lib/export";
import { blankProject } from "../src/lib/protocol";
import { orbSessionId, projectIdForOrbSession } from "../src/lib/orb-session";

describe("Orb session URLs", () => {
  it("assigns a readable reversible identity without truncating UUIDs", () => {
    const ids = [
      "00000000-0000-4000-8000-000000000001",
      "00000000-0000-4000-8000-000000000002",
      "ffffffff-ffff-4fff-bfff-ffffffffffff",
      "existing-orb_demo-9",
    ];
    const sessions = ids.map(orbSessionId);
    expect(new Set(sessions).size).toBe(ids.length);
    for (const [index, session] of sessions.entries()) {
      expect(session).toMatch(/^[a-z]+-[a-z]+-[ui].+$/);
      expect(projectIdForOrbSession(session!)).toBe(ids[index]);
    }
    expect(
      projectIdForOrbSession("amber-reef-ua000".replace("amber", "bogus")),
    ).toBeUndefined();
    expect(
      projectIdForOrbSession("amber-reef-uzzzzzzzzzzzzzzzzzzzzzzzzz"),
    ).toBeUndefined();
    expect(projectIdForOrbSession("amber-reef-i../../secret")).toBeUndefined();
  });

  it("shares a snapshot with the same session identity across revisions and removes chat", () => {
    vi.stubGlobal("location", { origin: "https://orbsie.test" });
    try {
      const project = blankProject();
      const a = new URL(shareWorld(project));
      const b = new URL(
        shareWorld({
          ...project,
          revision: 17,
          title: "Edited title",
          messages: [{ role: "user", text: "Private conversation" }],
        }),
      );
      expect(a.searchParams.get("session")).toBe(b.searchParams.get("session"));
      expect(projectIdForOrbSession(b.searchParams.get("session"))).toBe(
        project.id,
      );
      expect(decodeWorld(b.hash.slice(5))).toMatchObject({
        id: project.id,
        revision: 17,
        title: "Edited title",
        messages: [],
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
