import { afterEach, expect, it, vi } from "vitest";
import { apiError, HttpError } from "../src/lib/server/auth";

afterEach(() => vi.restoreAllMocks());

it("logs an unexpected error once with a request id and returns that id", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = Object.assign(new Error("boom with secret detail"), {
    code: "23505",
    constraint: "orbs_pkey",
    detail: "Key (id)=(private-world) already exists.",
  });

  const response = apiError(error, "PUT /api/projects");

  expect(response.status).toBe(500);
  const body = await response.json();
  expect(body.error).toBe(
    "The request could not be completed. Your saved world is safe.",
  );
  expect(body.requestId).toMatch(/^[a-f0-9]{16}$/);
  expect(log).toHaveBeenCalledOnce();
  const line = String(log.mock.calls[0][0]);
  expect(JSON.parse(line)).toEqual({
    event: "api-error",
    route: "PUT /api/projects",
    status: 500,
    name: "Error",
    code: "23505",
    constraint: "orbs_pkey",
    causes: [],
    requestId: body.requestId,
  });
  expect(line).not.toContain("boom");
  expect(line).not.toContain("private-world");
});

it("logs apiError(new Error('boom')) exactly once without any request body", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});

  const response = apiError(new Error("boom"));

  expect(log).toHaveBeenCalledOnce();
  const logged = JSON.parse(String(log.mock.calls[0][0]));
  expect(logged.requestId).toMatch(/^[a-f0-9]{16}$/);
  expect(logged.route).toBeNull();
  expect(Object.keys(logged)).not.toContain("body");
  expect(String(log.mock.calls[0][0])).not.toContain("boom");
  expect((await response.json()).requestId).toBe(logged.requestId);
});

it("keeps client errors quiet and free of request ids", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});

  const response = apiError(new HttpError(409, "Save this revision first."));

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "Save this revision first." });
  expect(log).not.toHaveBeenCalled();
});

it("logs upstream 5xx failures with their cause chain but not their copy", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const upstream = new HttpError(
    502,
    "Vercel could not complete publication (500). Your previous release is safe.",
  );
  upstream.cause = new TypeError("fetch failed: token=secret");

  const response = apiError(upstream, "POST /api/publish");

  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({ error: upstream.message });
  expect(log).toHaveBeenCalledOnce();
  const line = String(log.mock.calls[0][0]);
  expect(JSON.parse(line)).toEqual({
    event: "api-error",
    route: "POST /api/publish",
    status: 502,
    causes: ["TypeError"],
  });
  expect(line).not.toContain("secret");
  expect(line).not.toContain("Vercel could not");
});
