import { expect, it } from "vitest";
import {
  scopedValue,
  createProjectScope,
  readPublication,
} from "../src/lib/project-state";

it("never supplies A's revision as B's base even when revision numbers coincide", () => {
  const baseline = { projectId: "A", value: 4 };
  expect(scopedValue(baseline, "A")).toBe(4);
  expect(scopedValue(baseline, "B")).toBeNull();
});
it("hides A's READY publication and URL immediately when B is selected", () => {
  const publication = {
    projectId: "A",
    value: { state: "READY", servedRevision: 4, url: "https://a.example" },
  };
  expect(scopedValue(publication, "B")).toBeNull();
});
it("clears a missing publication", async () => {
  expect(
    await readPublication(new Response(null, { status: 404 }), () => true),
  ).toBeNull();
});
it("ignores JSON decoding that completes after switching away and back", async () => {
  const scope = createProjectScope("A");
  const current = scope.capture();
  let resolve!: (value: unknown) => void;
  const response = {
    status: 200,
    ok: true,
    json: () =>
      new Promise((r) => {
        resolve = r;
      }),
  } as Response;
  const pending = readPublication(response, current);
  scope.select("B");
  scope.select("A");
  resolve({ state: "READY", url: "https://obsolete.example" });
  expect(await pending).toBeUndefined();
  expect(current()).toBe(false);
  expect(scope.capture()()).toBe(true);
});
it("keeps requests valid across edits of the same project", () => {
  const scope = createProjectScope("A");
  const current = scope.capture();
  scope.select("A");
  expect(current()).toBe(true);
});

it("binds the shareable release to the served snapshot, including during a later attempt", async () => {
  const projectId = "brass-arch";
  const request = { projectId, origin: "https://orbsie.example" };
  const snapshotToken = "a".repeat(64);
  const href =
    "https://orbsie.example/o/brass-arch?session=glossy-meadow-ibrass-arch";
  const ready = { state: "READY", url: "/o/brass-arch", servedRevision: 4 };
  const pending = { state: "QUEUED", servedRevision: 4 };
  for (const body of [ready, pending]) {
    const parsed = await readPublication(
      Response.json({ ...body, servedSnapshotToken: snapshotToken }),
      () => true,
      request,
    );
    expect(parsed?.release).toEqual({ revision: 4, href, snapshotToken });
  }
  for (const token of [undefined, "a".repeat(63), "A".repeat(64)]) {
    const parsed = await readPublication(
      Response.json({ ...ready, servedSnapshotToken: token }),
      () => true,
      request,
    );
    expect(parsed?.release).toEqual({ revision: 4, href });
  }
});
