import { expect, chromium } from "@playwright/test";

// Run against a loopback Next server with no credentials. All account and
// publication requests are fixtures. The editor and its routing run normally.
const base = new URL(process.env.TEST_URL ?? "http://127.0.0.1:43147");
if (
  base.protocol !== "http:" ||
  !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)
) {
  throw Error("Use a loopback HTTP server for this fixture.");
}
const project = {
  version: 1,
  id: "editor-publication-fixture",
  title: "Publication fixture",
  revision: 8,
  seed: 42,
  entities: [],
  environment: { sky: "#dceee9", ground: "#91b977", water: "#59bdbb" },
  messages: [],
};
const other = { ...project, id: "another-orb", title: "Another fixture Orb" };
const publicPath = "/o/" + project.id;
const release = {
  state: "READY",
  servedRevision: 7,
  url: publicPath,
  deploymentUrl: "https://served.example.test",
};
let latest = release;
let otherStatus = null;
let holdStatus;
const posts = [];
const statusReads = [];
const failures = [];
const pageErrors = [];
const browser = await chromium.launch({
  args: [
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async () => {} },
    });
  });
  const watch = (page) =>
    page.on("pageerror", (error) => pageErrors.push(error.stack));
  const fulfill = (route, json, status = 200) =>
    route.fulfill({ status, json });

  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    if (url.origin === base.origin) {
      if (method === "GET") {
        switch (path) {
          case "/api/config":
            return fulfill(route, { accounts: true, publishing: true });
          case "/api/auth/get-session":
            return fulfill(route, {
              user: {
                id: "fixture-publisher",
                name: "Fixture publisher",
                isAnonymous: false,
              },
            });
          case "/api/projects": {
            const projects = [project, other].map((snapshot) => ({
              ...snapshot,
              snapshot,
              snapshotToken: "a".repeat(64),
            }));
            return fulfill(route, {
              projects,
              project: projects.find(
                (p) => p.id === url.searchParams.get("id"),
              ),
            });
          }
          case "/api/trial":
            return fulfill(route, { enabled: false });
          case "/api/publish": {
            const id = url.searchParams.get("projectId");
            const status = id === project.id ? latest : otherStatus;
            if (id === project.id && holdStatus) {
              const hold = holdStatus;
              holdStatus = undefined;
              hold.started();
              await hold.until;
            }
            statusReads.push({ id, state: status?.state });
            return status
              ? fulfill(route, status)
              : fulfill(route, { error: "No publication" }, 404);
          }
          case publicPath:
            return route.fulfill({ body: "Verified public Orb fixture" });
          default:
            if (!path.startsWith("/api/")) return route.continue();
        }
      }
      if (path === "/api/publish" && method === "POST") {
        const { projectId, revision } = request.postDataJSON();
        posts.push({ projectId, revision });
        latest = {
          state: "QUEUED",
          servedRevision: release.servedRevision,
          url: publicPath,
          deploymentUrl: "https://pending.example.test",
        };
        return fulfill(route, latest);
      }
    }
    failures.push(method + " " + request.url());
    return route.abort();
  });

  const start = async () => {
    const page = await context.newPage();
    watch(page);
    await page.goto(base.href);
    await selectOrb(page, project);
    return page;
  };
  const selectOrb = async (page, orb) => {
    await page
      .getByRole("button", {
        name: /^(Your worlds|Your account and cloud worlds)$/,
      })
      .click();
    await page
      .getByRole("button", { name: new RegExp(orb.title + ".*Cloud") })
      .click();
    await expect(page.locator(".workspace-heading h2")).toHaveText(orb.title);
  };
  const openShare = (page) =>
    page.getByRole("button", { name: "Share Orb", exact: true }).click();
  const closeShare = (page) =>
    page.getByRole("button", { name: "Close dialog" }).click();
  const publishedLink = (page) =>
    page.getByRole("link", { name: "Open published Orb" });
  const expectStableLink = async (page) => {
    await expect(publishedLink(page)).toBeVisible({ timeout: 4000 });
    const url = new URL(await publishedLink(page).getAttribute("href"), base);
    expect(url.origin).toBe(base.origin);
    expect(url.pathname).toBe(publicPath);
    expect(url.searchParams.has("session")).toBe(true);
  };
  const expectStatus = (page, state) =>
    expect(page.locator(".publish-box [role=status]")).toContainText(
      "Publication: " + state.toLowerCase(),
    );
  const delayNextStatus = () => {
    const started = Promise.withResolvers();
    const delayed = Promise.withResolvers();
    holdStatus = { started: started.resolve, until: delayed.promise };
    return { started: started.promise, release: delayed.resolve };
  };

  const page = await start();
  await openShare(page);
  await expectStableLink(page);
  await expectStatus(page, "READY");
  await expect(page.getByText("Published revision 7")).toBeVisible();
  console.log("PASS relative READY URL renders in the editor");

  await closeShare(page);
  const oldStatus = delayNextStatus();
  await openShare(page);
  await oldStatus.started;
  await page.getByRole("button", { name: "Publish updated Orb" }).click();
  await expectStatus(page, "QUEUED");
  oldStatus.release();
  await expectStableLink(page);
  await expect(
    page.getByRole("button", { name: "Publication in progress" }),
  ).toBeDisabled();
  await expect(page.getByLabel("Play URL")).not.toBeVisible();
  expect(posts).toEqual([{ projectId: project.id, revision: 8 }]);
  await page.getByRole("button", { name: /Copy a play link/ }).click();
  expect(new URL(await page.getByLabel("Play URL").inputValue()).hash).toMatch(
    /^#orb=/,
  );

  const pending = (state) => ({
    state,
    servedRevision: release.servedRevision,
    deploymentUrl: release.deploymentUrl,
  });
  latest = pending("BUILDING");
  await expectStatus(page, "BUILDING");
  await expectStableLink(page);
  await closeShare(page);
  const readsWhenClosed = statusReads.length;
  latest = pending("VERIFYING");
  await expect
    .poll(() =>
      statusReads.slice(readsWhenClosed).some((r) => r.state === "VERIFYING"),
    )
    .toBe(true);
  console.log(
    "PASS publish submits once, ignores stale status, and polls after Share closes",
  );

  for (const state of ["BUILDING", "VERIFYING", "PROTECTED", "ERROR"]) {
    latest = pending(state);
    await page.reload();
    await openShare(page);
    await expectStatus(page, state);
    await expectStableLink(page);
    await expect(page.getByText("Published revision 7")).toBeVisible();
    await expect(page.getByLabel("Play URL")).not.toBeVisible();
    if (["BUILDING", "VERIFYING"].includes(state)) {
      await expect(
        page.getByRole("button", { name: "Publication in progress" }),
      ).toBeDisabled();
    } else {
      await expect(
        page.getByRole("button", { name: "Retry publication" }),
      ).toBeEnabled();
    }
  }
  console.log(
    "PASS cold status fetch retains revision 7 through four later attempt states",
  );

  latest = {
    ...pending("VERIFYING"),
    retryable: true,
    error: "This deployment is missing immutable integrity metadata.",
  };
  await closeShare(page);
  await openShare(page);
  await expectStatus(page, "VERIFYING");
  await expect(
    page.getByRole("button", { name: "Retry publication" }),
  ).toBeEnabled();

  latest = {
    ...release,
    servedRevision: 8,
    url: new URL(publicPath, base).href,
  };
  await expectStatus(page, "READY");
  await expect(page.getByText("Published revision 8")).toBeVisible();
  await expectStableLink(page);
  await expect(
    page.getByRole("button", { name: /^(Publish|Retry publication)/ }),
  ).not.toBeVisible();
  await page.getByRole("button", { name: /Copy a play link/ }).click();
  expect(new URL(await page.getByLabel("Play URL").inputValue()).pathname).toBe(
    publicPath,
  );

  await closeShare(page);
  const priorOrbStatus = delayNextStatus();
  await openShare(page);
  await priorOrbStatus.started;
  await closeShare(page);
  await selectOrb(page, other);
  priorOrbStatus.release();
  await openShare(page);
  await expect(
    page.getByRole("button", { name: "Publish Orb", exact: true }),
  ).toBeEnabled();
  await expect(publishedLink(page)).not.toBeVisible();
  await expect(page.getByLabel("Play URL")).not.toBeVisible();
  console.log("PASS switching project discards a delayed prior-world response");

  await closeShare(page);
  otherStatus = {
    state: "BUILDING",
    servedRevision: null,
    url: "/o/" + other.id,
    deploymentUrl: "https://pending.example.test",
  };
  await openShare(page);
  await expectStatus(page, "BUILDING");
  await expect(publishedLink(page)).not.toBeVisible();
  await expect(
    page.getByRole("button", { name: "Publication in progress" }),
  ).toBeDisabled();

  const invalidReleases = [
    { url: "https://bad.example.test/o/" + other.id, servedRevision: 8 },
    { url: "//" + base.host + "/o/" + other.id, servedRevision: 8 },
    { url: publicPath, servedRevision: 8 },
    { url: "/o/" + other.id + "?redirect=elsewhere", servedRevision: 8 },
    { url: "javascript:alert(1)", servedRevision: 8 },
    { url: "/o/" + other.id, servedRevision: "8" },
    { servedRevision: 8 },
  ];
  for (const invalid of invalidReleases) {
    await closeShare(page);
    otherStatus = { state: "READY", ...invalid };
    await openShare(page);
    await expect(
      page.getByText("Publication status could not be loaded."),
    ).toBeVisible();
    await expect(publishedLink(page)).not.toBeVisible();
    await expect(page.getByText("Publication: ready")).not.toBeVisible();
  }
  console.log(
    "PASS unpublished and invalid responses produce no public link or ready state",
  );

  await closeShare(page);
  await selectOrb(page, project);
  await openShare(page);
  await expectStableLink(page);
  await publishedLink(page).click();
  await expect(page.locator("body")).toContainText(
    "Verified public Orb fixture",
  );
  expect(new URL(page.url()).pathname).toBe(publicPath);
  expect(posts).toEqual([{ projectId: project.id, revision: 8 }]);
  expect(pageErrors).toEqual([]);
  expect(failures).toEqual([]);
  console.log(
    "PASS public link opens the stable Orbsie route with no unexpected requests",
  );
} finally {
  if (pageErrors.length) console.error(pageErrors.join("\n"));
  await browser.close();
}
