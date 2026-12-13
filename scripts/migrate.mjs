import { Pool } from "pg";
import { getMigrations } from "better-auth/db/migration";
import { anonymous } from "better-auth/plugins";
import { readFile } from "node:fs/promises";
if (!process.env.DATABASE_URL)
  throw Error("Set DATABASE_URL before running migrations.");
const database = new Pool({ connectionString: process.env.DATABASE_URL });
const migration = await getMigrations({
  database,
  emailAndPassword: { enabled: true },
  plugins: [
    anonymous({
      disableDeleteAnonymousUser: true,
      generateName: () => "Guest",
    }),
  ],
});
await migration.runMigrations();
await database.query(await readFile("scripts/schema.sql", "utf8"));
await database.query(await readFile("scripts/trial-schema.sql", "utf8"));
await database.query(
  await readFile("scripts/authoring-run-schema.sql", "utf8"),
);
await database.query(await readFile("scripts/campaign-run-schema.sql", "utf8"));
await database.query(await readFile("scripts/waitlist-schema.sql", "utf8"));
await database.query(await readFile("scripts/generation-schema.sql", "utf8"));
await database.query(
  await readFile("scripts/generation-diagnostics-schema.sql", "utf8"),
);
await database.query(
  await readFile("scripts/raw-provider-output-schema.sql", "utf8"),
);
await database.query(await readFile("scripts/chatgpt-host-schema.sql", "utf8"));
await database.query(
  await readFile("scripts/chatgpt-credential-schema.sql", "utf8"),
);
await database.end();
console.log("Orbsie account and project tables are ready.");
