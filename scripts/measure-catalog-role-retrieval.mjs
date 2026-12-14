import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { build } from "esbuild";
const [snapshotPath, outputPath] = process.argv.slice(2);
if (!snapshotPath || !outputPath)
  throw Error("Pass SNAPSHOT.json NEW_REPORT.json.");
const snapshot = JSON.parse(await readFile(snapshotPath, "utf8"));
const labelsBytes = await readFile(
  "tests/fixtures/catalog/quality-retrieval-labels-v1.json",
);
const { labels } = JSON.parse(labelsBytes);
const result = await build({
  bundle: true,
  write: false,
  platform: "node",
  format: "esm",
  stdin: {
    resolveDir: process.cwd(),
    loader: "ts",
    contents: `
import {installCatalogRelease,activeCatalogRelease} from './src/lib/asset-catalog';
import {createAssetRetrievalIndex} from './src/lib/server/asset-retrieval-index';
export function measure(snapshot, labels) {
 installCatalogRelease(snapshot);
 const entries=activeCatalogRelease().search;
 const index=createAssetRetrievalIndex(entries);
 return {models:entries.length, results:labels.map(label=>{
 const rank=(query)=>index.search(query,5).map(({id})=>id);
 const ids=rank(label.query), roleIds=rank(label.roleId.replaceAll('-',' ')+' '+label.query);
 const check=(found)=>label.status==='accepted' ? label.acceptableIdGroups.every(group=>group.some(id=>found.includes(id))) : null;
 return {caseId:label.caseId,roleId:label.roleId,status:label.status,ids,roleIds,passed:check(ids),rolePassed:check(roleIds)};
 })};
}`,
  },
});
const { measure } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
);
const measured = measure(snapshot, labels);
const report = {
  ...measured,
  labelsSha256: createHash("sha256").update(labelsBytes).digest("hex"),
  answerable: measured.results.filter((r) => r.passed !== null).length,
  hits: measured.results.filter((r) => r.passed === true).length,
  roleHits: measured.results.filter((r) => r.rolePassed === true).length,
  realModelCalls: 0,
};
assert(report.results.length === 200);
await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", {
  flag: "wx",
});
console.log(
  JSON.stringify({
    models: report.models,
    answerable: report.answerable,
    hits: report.hits,
    roleHits: report.roleHits,
  }),
);
