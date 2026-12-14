#!/usr/bin/env node
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const [snapshotPath, reportPath] = process.argv.slice(2);
if (!snapshotPath || !reportPath || process.argv.length !== 4)
  throw Error(
    "Usage: node scripts/verify-catalog-starter-tools.mjs SNAPSHOT REPORT",
  );
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const folder = await mkdtemp(join(tmpdir(), "orbsie-starter-tools-"));
try {
  const runner = join(folder, "verify.mjs");
  await build({
    stdin: {
      resolveDir: root,
      sourcefile: "starter-tool-verification.ts",
      contents: `
import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {installCatalogRelease} from './src/lib/asset-catalog';
import {catalogSceneKits} from './src/lib/catalog-scene-kits';
import {createCatalogToolSession} from './src/lib/server/asset-catalog-tools';
import {CATALOG_ARTICULATION_PROFILE} from './src/lib/catalog-runtime-profile.mjs';
import {CATALOG_SURFACE_PROFILE} from './src/lib/catalog-material-profile.mjs';
import {CATALOG_DETAIL_FAMILY} from './src/lib/catalog-detail-family.mjs';
const bytes=await readFile(process.argv[2]);
const snapshot=JSON.parse(bytes.toString('utf8'));
installCatalogRelease(snapshot);
const rows=catalogSceneKits.map(kit=>{
  const session=createCatalogToolSession([],[],{
    runtimeProfile:CATALOG_ARTICULATION_PROFILE,
    materialProfile:CATALOG_SURFACE_PROFILE,
    detailFamily:CATALOG_DETAIL_FAMILY,
  });
  const raw=session.execute('search_scene_kits',JSON.stringify({query:kit.searchTerms[0],limit:1}));
  const payload=JSON.parse(raw);
  const match=payload.kits?.find(k=>k.id===kit.id);
  return {id:kit.id,bytes:Buffer.byteLength(raw),matched:Boolean(match),
    layout:Boolean(match?.starterLayout),placements:match?.starterLayout?.placements?.length??0};
});
const report={schemaVersion:'orbsie.catalog-starter-tool-check/v1',
  catalogVersion:snapshot.version,snapshotSha256:createHash('sha256').update(bytes).digest('hex'),
  providerRequests:0,passed:rows.length===12&&rows.every(r=>r.matched&&r.layout&&r.bytes<=8192),rows};
await writeFile(process.argv[3],JSON.stringify(report,null,2)+'\\n');
console.log(JSON.stringify({passed:report.passed,kits:rows.length,maximumBytes:Math.max(...rows.map(r=>r.bytes)),providerRequests:0}));
if(!report.passed)process.exitCode=1;
`,
    },
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: runner,
  });
  execFileSync(
    process.execPath,
    [runner, resolve(snapshotPath), resolve(reportPath)],
    {
      cwd: root,
      stdio: "inherit",
      timeout: 60_000,
    },
  );
} finally {
  await rm(folder, { recursive: true, force: true });
}
