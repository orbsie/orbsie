import { Pool } from "pg";
import { projectIdForOrbSession } from "../src/lib/orb-session.ts";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sessionId(value) {
  let token = value;
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value);
    const sessions = url.searchParams.getAll("session");
    if (url.pathname !== "/" || sessions.length !== 1) return;
    token = sessions[0];
  }
  if (
    /^[a-z]{1,12}-[a-z]{1,12}-u[a-z0-9]{1,25}$/.test(token) &&
    uuid.test(projectIdForOrbSession(token) ?? "")
  )
    return token;
}

async function main(args) {
  let filter;
  let column;
  if (args.length === 2) {
    const [option, value] = args;
    if (option === "--session") {
      filter = sessionId(value);
      column = "session_id";
    } else if (option === "--request" || option === "--run") {
      filter = uuid.test(value) ? value.toLowerCase() : undefined;
      column = option === "--request" ? "request_id" : "run_id";
    }
  }
  if (!filter || !column) {
    console.error(
      "Usage: node scripts/download-generation-diagnostics.mjs --session <Orbsie URL or session token> | --request <UUID> | --run <UUID>",
    );
    process.exitCode = 2;
    return;
  }
  if (!process.env.DATABASE_URL) {
    console.error("Set DATABASE_URL privately before retrieving diagnostics.");
    process.exitCode = 2;
    return;
  }

  const database = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
  try {
    const client = await database.connect();
    try {
      await client.query("BEGIN READ ONLY");
      // This table's write API validates the complete report against its allowlist.
      // Select only the report and receipt time. Identity buckets stay in the database.
      const result = await client.query(
        `SELECT received_at AS "receivedAt", report
         FROM public.orbsie_generation_incidents
         WHERE ${column} = $1 AND received_at >= now() - interval '14 days'
         ORDER BY received_at DESC, run_id
         LIMIT 20`,
        [filter],
      );
      await client.query("COMMIT");
      process.stdout.write(JSON.stringify(result.rows, null, 2) + "\n");
    } finally {
      client.release();
    }
  } finally {
    await database.end();
  }
}

try {
  await main(process.argv.slice(2));
} catch {
  // Driver and URL errors can contain hostnames or connection details.
  console.error("Generation diagnostics retrieval failed.");
  process.exitCode = 1;
}
