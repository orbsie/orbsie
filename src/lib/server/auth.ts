import { betterAuth, type BetterAuthOptions } from "better-auth";
import { anonymous } from "better-auth/plugins";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { ORBSIE_ACCOUNT_HEADER } from "../account-request";
import { strictDatabaseUrl } from "./database-url";
let pool: Pool | undefined;
let auth: ReturnType<typeof betterAuth> | undefined;
export function database() {
  if (!process.env.DATABASE_URL)
    throw Error("Cloud storage is not configured.");
  return (pool ??= new Pool({
    connectionString: strictDatabaseUrl(process.env.DATABASE_URL),
    max: 10,
  }));
}
export function getAuth() {
  if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET) return null;
  return (auth ??= betterAuth<BetterAuthOptions>({
    database: database(),
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    // Kept so existing guest rows and sessions still resolve (ChatGPT logout
    // and cancel revoke them); requireUser refuses them for cloud features.
    plugins: [
      anonymous({
        disableDeleteAnonymousUser: true,
        generateName: () => "Guest",
      }),
    ],
    // Nothing in Orbsie mints guest sessions any more. Closing the public
    // endpoint stops scripts from creating unlimited guest identities.
    disabledPaths: ["/sign-in/anonymous"],
    databaseHooks: {
      session: {
        delete: {
          before: async (session) => {
            // Run before the session FK cascades away the runtime cleanup metadata.
            // Logout must still revoke the app session when the host API is unavailable.
            if (process.env.ORBSIE_CHATGPT_HOSTED !== "1") return;
            try {
              const { createChatGPTHostManager } =
                await import("./chatgpt-host-manager");
              await createChatGPTHostManager({
                artifactDirectory: `${process.cwd()}/.orbsie/chatgpt-host`,
              }).teardownSession({
                ownerId: session.userId,
                sessionId: session.id,
              });
            } catch {
              // Sandbox lifetime is bounded independently; never log host credentials.
              console.warn(
                "ChatGPT session cleanup failed; runtime expiry remains enforced.",
              );
            }
          },
        },
      },
    },
    socialProviders:
      process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: process.env.GOOGLE_CLIENT_ID,
              clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            },
          }
        : undefined,
    rateLimit: { enabled: true, window: 60, max: 30 },
  }));
}
export async function requireUser(request: Request) {
  const auth = getAuth();
  if (!auth)
    throw new HttpError(
      503,
      "Cloud accounts are not configured yet. Your local world is safe.",
    );
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session)
    throw new HttpError(
      401,
      "Sign in to publish or save to your cloud library.",
    );
  // Guest sessions cannot own cloud saves, generated models, generation runs
  // or published worlds: anyone could mint unlimited guests.
  if ((session.user as { isAnonymous?: unknown }).isAnonymous === true)
    throw new HttpError(
      403,
      "Create an account to save or publish worlds. Your local world is safe.",
    );
  const expectedAccountId = request.headers.get(ORBSIE_ACCOUNT_HEADER);
  if (expectedAccountId !== null && expectedAccountId !== session.user.id)
    throw new HttpError(
      409,
      "Your Orbsie account changed. Reload this page and try again.",
    );
  return session.user;
}
export function isAdminEmail(email: string | null | undefined) {
  const configured = process.env.ORBSIE_ADMIN_EMAILS ?? "";
  if (!email || configured.trim() === "") return false;
  const list = configured
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
  return list.includes(email.trim().toLowerCase());
}
export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const allowed = process.env.BETTER_AUTH_URL ?? new URL(request.url).origin;
  if (!origin || origin !== allowed)
    throw new HttpError(403, "This request must come from your Orbsie app.");
}
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function causeNames(error: unknown) {
  const names: string[] = [];
  let cause = error instanceof Error ? error.cause : undefined;
  while (cause !== undefined && names.length < 3) {
    names.push(cause instanceof Error ? cause.name : typeof cause);
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return names;
}
function errorField(error: unknown, field: "code" | "constraint") {
  if (!error || typeof error !== "object" || !(field in error))
    return undefined;
  const value = (error as Record<typeof field, unknown>)[field];
  return typeof value === "string" ? value.slice(0, 120) : undefined;
}
/**
 * Maps an error to its JSON response. Unexpected errors (anything that is not
 * an HttpError) are logged as one structured line with a short request id that
 * the response also returns, so a user report can be matched to the log.
 * Deliberate 5xx HttpErrors (upstream Vercel or storage failures) are logged
 * too, with their cause chain. Only identifiers are logged: never messages,
 * pg detail, request bodies or tokens.
 */
export function apiError(error: unknown, route?: string) {
  if (error instanceof HttpError) {
    if (error.status >= 500)
      console.error(
        JSON.stringify({
          event: "api-error",
          route: route ?? null,
          status: error.status,
          causes: causeNames(error),
        }),
      );
    return Response.json({ error: error.message }, { status: error.status });
  }
  const requestId = randomUUID().replaceAll("-", "").slice(0, 16);
  console.error(
    JSON.stringify({
      event: "api-error",
      route: route ?? null,
      status: 500,
      name: error instanceof Error ? error.name : typeof error,
      code: errorField(error, "code") ?? null,
      constraint: errorField(error, "constraint") ?? null,
      causes: causeNames(error),
      requestId,
    }),
  );
  return Response.json(
    {
      error: "The request could not be completed. Your saved world is safe.",
      requestId,
    },
    { status: 500 },
  );
}
export async function boundedJSON(request: Request, max = 500000) {
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Invalid request.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "",
    bytes = 0,
    done = false;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        done = true;
        text += decoder.decode();
        break;
      }
      bytes += chunk.value.byteLength;
      if (bytes > max) throw new HttpError(413, "This request is too large.");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Invalid request.");
  } finally {
    if (!done) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
