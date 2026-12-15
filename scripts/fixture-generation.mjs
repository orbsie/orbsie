/** Test-only HTTP fixture transport. Never imported by the application/player. */
import { createServer } from "node:http";
import { build } from "esbuild";
let transport;
const FIXTURES = new Set(["legacy", "modern", "late-rejection", "stream-cut"]);
/** Caller streams from `options.stream`, addressed by registration index. */
const callerStreams = [];
/**
 * Route /api/generate to a deterministic local stream.
 *
 * `options.fixture` (or ORBSIE_FIXTURE_VARIANT) selects the first-build
 * stream; follow-up edits always use the scripted edit stream:
 * - "legacy" (default): the original untyped island or garden stream;
 * - "modern": a typed set_game program and a verification suite on commit;
 * - "late-rejection": ten ready objects, then a set_game the server rejects,
 *   then the commit. Like the real server, editors that send
 *   X-Orbsie-Stream-Features: rejected-records get a scene_command_rejected
 *   record, a scene_command_skips summary and a neutral commit; others get
 *   the legacy all-or-nothing error record;
 * - "stream-cut": ten ready objects, then the connection drops.
 *
 * `options.stream` replaces both with a caller's own world, for checks that
 * need a purpose-built course: `{ create, edits, hold }`. The first build
 * streams the `create` commands; the n-th follow-up edit streams `edits[n]`
 * whatever its prompt. When `hold` (a promise) is given, the first build
 * waits for it before its last command, so a check can run while that
 * generation is still open.
 */
export async function installFixtureGeneration(context, options = {}) {
  const stream = options.stream;
  if (stream && options.fixture !== undefined)
    throw new Error("Pass either a generation fixture or a stream, not both.");
  if (stream && !(Array.isArray(stream.create) && stream.create.length > 0))
    throw new Error("A fixture stream needs its first-build commands.");
  const fixture = stream
    ? "stream"
    : (options.fixture ?? process.env.ORBSIE_FIXTURE_VARIANT ?? "legacy");
  if (!stream && !FIXTURES.has(fixture))
    throw new Error(`Unknown generation fixture "${fixture}".`);
  if (!transport) {
    const bundled = await build({
      entryPoints: ["src/lib/fixtures.ts"],
      bundle: true,
      write: false,
      platform: "node",
      format: "esm",
    });
    const { fixtureCommands, fixtureEdit, fixtureVariantCommands } =
      await import(
        `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
      );
    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      const { project, prompt, selected } = JSON.parse(body);
      const params = new URL(request.url ?? "/", "http://fixture").searchParams;
      const variant = params.get("fixture") ?? "legacy";
      const caller =
        variant === "stream" ? callerStreams[Number(params.get("id"))] : null;
      const editing = project.entities.length > 0;
      if (
        variant === "stream" &&
        (!caller || (editing && caller.editsServed >= caller.edits.length))
      ) {
        response.writeHead(409, { "Content-Type": "application/json" });
        response.end(
          JSON.stringify({ error: "Unexpected fixture generation request." }),
        );
        return;
      }
      const features = String(request.headers["x-orbsie-stream-features"])
        .split(",")
        .map((feature) => feature.trim());
      const garden = prompt.toLowerCase().includes("garden");
      const commands = caller
        ? editing
          ? caller.edits[caller.editsServed++]
          : caller.create
        : editing
          ? fixtureEdit(project, prompt, selected)
          : variant === "legacy"
            ? fixtureCommands(garden)
            : fixtureVariantCommands(
                variant === "stream-cut" ? "late-rejection" : variant,
                garden,
              );
      response.writeHead(200, {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store",
      });
      let operation = 0;
      let skippedGame = false;
      for (const command of commands) {
        if (response.destroyed) break;
        await new Promise((resolve) =>
          setTimeout(resolve, command.type === "reserve_entity" ? 170 : 240),
        );
        if (caller?.hold && !editing && command === commands.at(-1)) {
          await caller.hold;
          if (response.destroyed) break;
        }
        operation += 1;
        if (!editing && command.type === "set_game") {
          if (variant === "stream-cut") {
            response.destroy();
            return;
          }
          if (variant === "late-rejection") {
            const diagnostic = {
              code: "INVALID_SCENE_PROTOCOL",
              operation,
              application: {
                reason: "missing-game-entity",
                missingEntityRefs: 1,
                unreadyEntityRefs: 0,
              },
              protocolSubreason: "command-apply-rejected",
              commandType: "set_game",
            };
            if (!features.includes("rejected-records")) {
              response.end(
                JSON.stringify({
                  error:
                    "The model returned a scene change that could not be applied.",
                  failure: "parser-failure",
                  code: "INVALID_SCENE_PROTOCOL",
                  diagnostic: { ...diagnostic, finishReason: "stop" },
                }) + "\n",
              );
              return;
            }
            response.write(
              JSON.stringify({
                type: "scene_command_rejected",
                version: 1,
                operation,
                commandType: "set_game",
                failure: "rejected",
                diagnostic,
              }) + "\n",
            );
            skippedGame = true;
            continue;
          }
        }
        if (skippedGame && command.type === "commit_revision") {
          // Like the server: report what is still missing, and never let the
          // commit claim the skipped game.
          response.write(
            JSON.stringify({
              type: "scene_command_skips",
              version: 1,
              unresolved: [{ commandType: "set_game" }],
            }) + "\n",
          );
          response.write(
            JSON.stringify({
              type: "commit_revision",
              message: "Here’s the world so far.",
            }) + "\n",
          );
          continue;
        }
        response.write(JSON.stringify(command) + "\n");
      }
      response.end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    server.unref();
    transport = `http://127.0.0.1:${server.address().port}/api/generate`;
  }
  await context.route("**/api/trial", (route) =>
    route.fulfill({ json: { enabled: true, remaining: 3, limit: 3 } }),
  );
  const streamId = stream
    ? callerStreams.push({
        create: stream.create,
        edits: stream.edits ?? [],
        hold: stream.hold,
        editsServed: 0,
      }) - 1
    : null;
  await context.route("**/api/generate", (route) =>
    route.continue({
      url:
        fixture === "legacy"
          ? transport
          : stream
            ? `${transport}?fixture=stream&id=${streamId}`
            : `${transport}?fixture=${encodeURIComponent(fixture)}`,
    }),
  );
}
