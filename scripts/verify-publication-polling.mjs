import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { ORBSIE_ACCOUNT_HEADER } from "../src/lib/account-request.ts";
import { projectSnapshotToken } from "../src/lib/server/project-snapshot-token.ts";

// Deterministic publication polling regression. Every account, project, and
// publication response is synthetic; no provider, model, or external write is
// reachable from this check.
const base = process.env.TEST_URL || "http://localhost:3014";
const evidenceDir =
  process.env.POLL_EVIDENCE_DIR || "/tmp/orbsie-publication-poll";
const firstProjectId = "publication-poll-regression";
const secondProjectId = "publication-poll-other-world";
const firstRevision = 7;
const servedRevision = 7;
const accountId = "publisher-fixture";
const firstProject = {
  version: 1,
  id: firstProjectId,
  title: "Publication polling world",
  seed: 42,
  revision: firstRevision,
  entities: [],
  environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
  messages: [],
};
const future = ["#7faa64", "#67985e", "#5d8757"].map((ground) => ({
  ...firstProject,
  environment: { ...firstProject.environment, ground },
}));
const secondProject = {
  ...firstProject,
  id: secondProjectId,
  title: "Another fixture world",
};
const cloudRecord = (snapshot) => ({
  id: snapshot.id,
  title: snapshot.title,
  revision: snapshot.revision,
  snapshot,
  snapshotToken: projectSnapshotToken(snapshot),
});
const cloudProjects = new Map([[secondProject.id, cloudRecord(secondProject)]]);

await mkdir(evidenceDir, { recursive: true });

const browser = await chromium.launch({
  headless: true,
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
});
const page = await context.newPage();
const unexpectedApi = [];
const publicationGets = [];
const publicationPosts = [];
const publishedRevisions = [];
const cloudSaves = [];
const inferenceRequests = [];
let holdCloudSave = true;
let releaseCloudSave;
let invalidNextSaveReceipt = false;
let publicationByProject = new Map([[firstProjectId, null]]);
let shareClosed = false;
let holdNextPublicationGet = false;
let delayedPublicationGetStarted = false;
let releaseDelayedPublicationGet;
let failNextPublicationGet = false;

page.on("request", (request) => {
  if (request.url().includes("/api/generate"))
    inferenceRequests.push(request.url());
});

await context.route("**/api/**", async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const path = url.pathname;
  const method = request.method();
  let status = 200;
  let body;

  if (path === "/api/config" && method === "GET") {
    body = { accounts: true, publishing: true, google: false };
  } else if (path === "/api/auth/get-session" && method === "GET") {
    body = {
      user: {
        id: accountId,
        name: "Fixture publisher",
        isAnonymous: false,
      },
    };
  } else if (path === "/api/trial" && method === "GET") {
    body = { enabled: false };
  } else if (path === "/api/projects" && method === "GET") {
    const id = url.searchParams.get("id");
    const project = cloudProjects.get(id);
    if (!id) {
      body = { projects: [...cloudProjects.values()] };
    } else if (project) {
      body = { project };
    } else {
      status = 404;
      body = { error: "World not found." };
    }
  } else if (path === "/api/projects" && method === "PUT") {
    expect(request.headers()[ORBSIE_ACCOUNT_HEADER]).toBe(accountId);
    const save = request.postDataJSON();
    cloudSaves.push(save);
    const previous = cloudProjects.get(save.project.id);
    expect(save.baseRevision).toBe(previous?.revision ?? null);
    expect(save.baseSnapshotToken).toBe(previous?.snapshotToken ?? null);
    const cloud = cloudRecord(save.project);
    cloudProjects.set(cloud.id, cloud);
    body = {
      revision: cloud.revision,
      snapshotToken: invalidNextSaveReceipt
        ? projectSnapshotToken({ ...cloud.snapshot, title: "Other scene" })
        : cloud.snapshotToken,
    };
    invalidNextSaveReceipt = false;
    if (holdCloudSave) {
      holdCloudSave = false;
      await new Promise((resolve) => {
        releaseCloudSave = resolve;
      });
    }
  } else if (path === "/api/publish" && method === "POST") {
    expect(request.headers()[ORBSIE_ACCOUNT_HEADER]).toBe(accountId);
    const { projectId, revision, snapshotToken } = request.postDataJSON();
    const cloud = cloudProjects.get(projectId);
    expect(revision).toBe(cloud?.revision);
    expect(snapshotToken).toBe(cloud?.snapshotToken);
    publicationPosts.push(projectId);
    publishedRevisions.push(revision);
    publicationByProject.set(projectId, {
      state: "QUEUED",
      servedRevision: firstRevision - 1,
      url: `/o/${projectId}`,
      deploymentUrl: "https://fixture-deployment.example.test/queued",
    });
    body = publicationByProject.get(projectId);
  } else if (path === "/api/publish" && method === "GET") {
    const projectId = url.searchParams.get("projectId");
    if (holdNextPublicationGet && projectId === firstProjectId) {
      holdNextPublicationGet = false;
      delayedPublicationGetStarted = true;
      await new Promise((resolve) => {
        releaseDelayedPublicationGet = resolve;
      });
    }
    const publication = publicationByProject.get(projectId);
    if (failNextPublicationGet && projectId === firstProjectId) {
      failNextPublicationGet = false;
      publicationGets.push({
        projectId,
        state: "NETWORK_ERROR",
        servedRevision: null,
        afterShareClosed: shareClosed,
      });
      await route.abort("failed");
      return;
    }
    publicationGets.push({
      projectId,
      state: publication?.state ?? "404",
      servedRevision: publication?.servedRevision ?? null,
      afterShareClosed: shareClosed,
    });
    if (!publication) {
      status = 404;
      body = { error: "Publication not found" };
    } else {
      body = publication;
    }
  } else {
    unexpectedApi.push(`${method} ${path}`);
    status = 500;
    body = { error: `Unexpected fixture request: ${method} ${path}` };
  }

  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
});

const report = {
  base,
  checks: [],
  publicationGets,
  publicationPosts,
  publishedRevisions,
  cloudSaves,
  unexpectedApi,
  inferenceRequests,
};

try {
  await page.goto(base);
  await page.evaluate(
    ({ project, future }) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open("keyval-store", 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore("keyval");
        };
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const record = {
            project,
            history: [],
            future,
            savedAt: Date.now(),
          };
          const transaction = db.transaction("keyval", "readwrite");
          const store = transaction.objectStore("keyval");
          store.put(record, "orbsie-draft");
          store.put({ [project.id]: project }, "orbsie-library");
          store.put({ [project.id]: record }, "orbsie-history");
          transaction.oncomplete = () => {
            db.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
    { project: firstProject, future },
  );
  await page.reload();
  await page.getByRole("button", { name: "Continue your saved world" }).click();
  await expect(page.locator(".workspace-heading h2")).toHaveText(
    "Publication polling world",
  );
  report.checks.push("opened a local-only fixture world");

  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Publish Orb", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Publish Orb", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Saving to your account…", exact: true }),
  ).toBeDisabled();
  await expect.poll(() => cloudSaves.length).toBe(1);
  expect(cloudSaves[0]).toEqual({
    project: firstProject,
    baseRevision: null,
    baseSnapshotToken: null,
  });
  expect(publicationPosts).toEqual([]);
  releaseCloudSave();
  await expect(page.getByText(/Publication: queued/)).toBeVisible();
  expect(publicationPosts).toEqual([firstProjectId]);
  report.checks.push(
    "saved the local draft before queuing its exact snapshot token",
  );

  // The deployment becomes ready after the user leaves Share. The only way
  // to learn this before reopening Share is the background GET below.
  publicationByProject.set(firstProjectId, {
    state: "READY",
    servedRevision,
    servedSnapshotToken: projectSnapshotToken(firstProject),
    url: `/o/${firstProjectId}`,
    deploymentUrl: "https://fixture-deployment.example.test/ready",
  });
  shareClosed = true;
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect
    .poll(
      () =>
        publicationGets.filter(
          (entry) =>
            entry.projectId === firstProjectId &&
            entry.afterShareClosed &&
            entry.state === "READY",
        ).length,
      { timeout: 8000, intervals: [250, 500, 1000] },
    )
    .toBeGreaterThan(0);
  report.checks.push("background polling retrieved READY after Share closed");

  const getsBeforeReopen = publicationGets.length;
  shareClosed = false;
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  await expect
    .poll(() => publicationGets.length, { timeout: 4000 })
    .toBeGreaterThan(getsBeforeReopen);
  expect(
    publicationGets
      .slice(getsBeforeReopen)
      .some(
        (entry) =>
          entry.projectId === firstProjectId &&
          entry.state === "READY" &&
          entry.servedRevision === servedRevision,
      ),
  ).toBe(true);
  const publishedLink = page.getByRole("link", {
    name: /Open published Orb/,
  });
  await expect(publishedLink).toBeVisible();
  const publicLink = new URL(await publishedLink.getAttribute("href"), base);
  expect(publicLink.origin).toBe(new URL(base).origin);
  expect(publicLink.pathname).toBe(`/o/${firstProjectId}`);
  expect(publicLink.searchParams.get("session")).toBeTruthy();
  report.checks.push("reopened Share with served revision and stable link");
  await page.screenshot({ path: `${evidenceDir}/ready-share.png` });

  const publishUpdate = page.getByRole("button", {
    name: "Publish updated Orb",
    exact: true,
  });
  const checking = page.getByRole("button", {
    name: "Checking publication…",
    exact: true,
  });
  await expect(checking).not.toBeVisible();
  await expect(publishUpdate).not.toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  publicationByProject.set(firstProjectId, {
    ...publicationByProject.get(firstProjectId),
    servedSnapshotToken: projectSnapshotToken(future[0]),
  });
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  await expect(publishUpdate).toBeEnabled();
  await expect(publishedLink).toBeVisible();
  await page.getByRole("button", { name: /Copy a play link/ }).click();
  const copiedLink = await page.getByLabel("Play URL").inputValue();
  expect(copiedLink).not.toBe(publicLink.href);
  report.checks.push(
    "an older same-revision snapshot stayed linked without hiding Publish or taking over Copy",
  );

  await page.getByRole("button", { name: "Close dialog" }).click();
  const redo = page.getByRole("button", { name: "Redo last change" });
  await redo.click();
  publicationByProject.set(firstProjectId, {
    state: "ERROR",
    servedRevision: firstRevision,
    error: "Fixture replacement failed",
  });
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const retry = page.getByRole("button", {
    name: "Retry publication",
    exact: true,
  });
  await expect(retry).toBeEnabled();
  invalidNextSaveReceipt = true;
  await retry.click();
  await expect(
    page.getByRole("alert").filter({
      hasText: "acknowledgement could not be verified",
    }),
  ).toBeVisible();
  await expect(retry).toBeEnabled();
  await expect(publishedLink).toBeVisible();
  expect(cloudSaves).toHaveLength(2);
  expect(publishedRevisions).toEqual([firstRevision]);
  report.checks.push(
    "rejected a wrong token for the same revision and retained the served release",
  );

  // The save itself reached the account even though its acknowledgement was
  // invalid. A fresh GET can prove exact equality without repeating the PUT.
  await retry.click();
  await expect(page.getByText(/Publication: queued/)).toBeVisible();
  expect(cloudSaves).toHaveLength(2);
  expect(publishedRevisions).toEqual([firstRevision, firstRevision + 1]);
  report.checks.push(
    "reused a GET-verified exact cloud snapshot without a second PUT",
  );

  await page.getByRole("button", { name: "Close dialog" }).click();
  const intermediateRelease = cloudProjects.get(firstProjectId);
  publicationByProject.set(firstProjectId, {
    state: "READY",
    servedRevision: intermediateRelease.revision,
    servedSnapshotToken: intermediateRelease.snapshotToken,
    url: `/o/${firstProjectId}`,
  });
  await redo.click();
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  await expect(publishUpdate).toBeEnabled();
  releaseCloudSave = undefined;
  holdCloudSave = true;
  await publishUpdate.click();
  await expect.poll(() => typeof releaseCloudSave).toBe("function");
  const savedWhileClosing = cloudProjects.get(firstProjectId);
  expect(savedWhileClosing.revision).toBe(firstRevision + 2);
  await page.getByRole("button", { name: "Close dialog" }).click();
  await redo.click();
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Saving to your account…", exact: true }),
  ).toBeDisabled();
  releaseCloudSave();
  await expect(publishUpdate).toBeEnabled();
  expect(publishedRevisions).toEqual([firstRevision, firstRevision + 1]);
  await publishUpdate.click();
  await expect(page.getByText(/Publication: queued/)).toBeVisible();
  expect(cloudSaves.at(-1)).toEqual({
    project: { ...future[2], revision: firstRevision + 3 },
    baseRevision: savedWhileClosing.revision,
    baseSnapshotToken: savedWhileClosing.snapshotToken,
  });
  expect(publishedRevisions).toEqual([
    firstRevision,
    firstRevision + 1,
    firstRevision + 3,
  ]);
  report.checks.push(
    "retained a delayed PUT receipt after dismissal and published only the newer draft on explicit retry",
  );

  // Hold a status response while switching projects. The stale first-world
  // response must not populate the second world's Share dialog.
  shareClosed = true;
  await page.getByRole("button", { name: "Close dialog" }).click();
  publicationByProject.set(firstProjectId, {
    state: "QUEUED",
    servedRevision: firstRevision - 1,
    url: `/o/${firstProjectId}`,
    deploymentUrl: "https://fixture-deployment.example.test/queued-again",
  });
  holdNextPublicationGet = true;
  shareClosed = false;
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  await expect
    .poll(() => delayedPublicationGetStarted, { timeout: 4000 })
    .toBe(true);
  shareClosed = true;
  await page.getByRole("button", { name: "Close dialog" }).click();
  await page
    .getByRole("button", { name: "Your account and cloud worlds" })
    .click();
  await page
    .getByRole("button", { name: /Another fixture world.*Revision 7 · Cloud/ })
    .click();
  await expect(page.locator(".workspace-heading h2")).toHaveText(
    "Another fixture world",
  );
  releaseDelayedPublicationGet?.();
  await page.waitForTimeout(300);
  shareClosed = false;
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Publish Orb", exact: true }),
  ).toBeVisible();
  await expect(publishedLink).not.toBeVisible();
  report.checks.push("project switch discarded delayed stale publication");

  // A transient background failure must remain local to the polling task. It
  // must not place a Share-specific error into the account dialog.
  shareClosed = true;
  await page.getByRole("button", { name: "Close dialog" }).click();
  publicationByProject.set(firstProjectId, {
    state: "QUEUED",
    servedRevision: firstRevision - 1,
    url: `/o/${firstProjectId}`,
    deploymentUrl: "https://fixture-deployment.example.test/queued-error-case",
  });
  await page
    .getByRole("button", { name: "Your account and cloud worlds" })
    .click();
  await page
    .getByRole("button", {
      name: /Publication polling world.*Revision 10 · Cloud/,
    })
    .click();
  await expect(page.locator(".workspace-heading h2")).toHaveText(
    "Publication polling world",
  );
  shareClosed = false;
  await page.getByRole("button", { name: "Share Orb", exact: true }).click();
  await expect(page.getByText(/Publication: queued/)).toBeVisible();
  shareClosed = true;
  await page.getByRole("button", { name: "Close dialog" }).click();
  failNextPublicationGet = true;
  await page
    .getByRole("button", { name: "Your account and cloud worlds" })
    .click();
  await expect
    .poll(
      () =>
        publicationGets.filter(
          (entry) =>
            entry.projectId === firstProjectId &&
            entry.state === "NETWORK_ERROR",
        ).length,
      { timeout: 5000 },
    )
    .toBeGreaterThan(0);
  await expect(
    page.getByText("Publication status could not be loaded.", { exact: true }),
  ).not.toBeVisible();
  const queuedBeforeRetry = publicationGets.filter(
    (entry) => entry.projectId === firstProjectId && entry.state === "QUEUED",
  ).length;
  await expect
    .poll(
      () =>
        publicationGets.filter(
          (entry) =>
            entry.projectId === firstProjectId && entry.state === "QUEUED",
        ).length,
      { timeout: 6000, intervals: [500, 1000, 2000] },
    )
    .toBeGreaterThan(queuedBeforeRetry);
  report.checks.push(
    "background status failure did not spill into account dialog and retried",
  );

  expect(unexpectedApi).toEqual([]);
  expect(inferenceRequests).toEqual([]);
  report.checks.push("fixture run made no unexpected API or model requests");
  console.log(JSON.stringify(report));
} catch (error) {
  report.error = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await writeFile(
    `${evidenceDir}/report.json`,
    JSON.stringify(report, null, 2),
  );
  releaseCloudSave?.();
  await context.close();
  await browser.close();
}
