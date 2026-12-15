import { projectPlaybackEntities } from "../../../lib/campaign-world";
import { ensureCatalogRelease } from "@/lib/server/catalog-release";
import { bundleGeneratedAssets } from "../../../lib/generated-bundle";
import { requireCloudGeneratedModels } from "../../../lib/server/generated-registry";
import { readCloudGeneratedModel } from "../../../lib/server/generated-storage";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { PoolClient } from "pg";
import { z } from "zod";
import {
  requireUser,
  database,
  checkOrigin,
  apiError,
  boundedJSON,
  HttpError,
} from "@/lib/server/auth";
import { projectSchema } from "@/lib/protocol";
import { PLAYER_BOOT_SCRIPT_TAG } from "@/lib/player-boot";
import { projectSnapshotToken } from "@/lib/server/project-snapshot-token";
import {
  makeSurfaceMaterialIndex,
  referencedSurfaceMaterials,
  surfaceMaterialPath,
} from "@/lib/surface-materials";
import { readSurfaceMaterialPackage } from "@/lib/server/surface-material-files";
import { bundleCatalogAssets } from "../../../lib/asset-bundle";
import {
  projectNeedsRigidBodies,
  RIGID_BODY_ENGINE_FILE,
  RIGID_BODY_LICENSE_FILE,
} from "../../../lib/game-rigid-body-files";
import {
  makePublicationManifest,
  PUBLICATION_MANIFEST_FILE,
  verifyPublicationArtifacts,
  PublicationCapacityError,
  PublicationVerificationError,
  isPublicationDigest,
  LARGE_MANIFEST_VERSION,
  PUBLICATION_MAX_TOTAL_BYTES,
  toVercelDeploymentFile,
  type PublicationFile,
} from "../../../lib/server/publication-artifact";
import { uploadVercelPublicationFiles } from "../../../lib/server/publication-vercel-upload";
import {
  createPublicationMetadata,
  MAX_PUBLICATION_REQUEST_BYTES,
  parsePublicationMetadata,
  publicationThumbnailSchema,
} from "../../../lib/publication-metadata";
import {
  recoverPublicationDeployment,
  PublicationRecoveryError,
  type RecoveryDeployment,
} from "../../../lib/server/publication-recovery";
export const maxDuration = 60;
const PUBLICATION_RECOVERY_BUDGET_MS = 15000;
const PUBLICATION_TRANSFER_BUDGET_MS = 30000;
const publicPath = (id: string) => `/o/${encodeURIComponent(id)}`;
// A reservation outlives the 60 s function limit only if its request died
// before releasing it; expire it so a crashed publish cannot hold a slot.
const PUBLISH_RESERVATION_TTL = "5 minutes";
function publishedWorldLimit() {
  return Number(process.env.MAX_PUBLISHED_ORBS?.trim() || 5);
}
function dailyPublishLimit() {
  const configured = process.env.ORBSIE_PUBLISH_DAILY_LIMIT?.trim();
  if (!configured) return undefined;
  const limit = Number(configured);
  if (!Number.isSafeInteger(limit) || limit < 0) {
    console.error(
      JSON.stringify({
        event: "publish-config-invalid",
        variable: "ORBSIE_PUBLISH_DAILY_LIMIT",
      }),
    );
    // Fail closed: a broken ceiling must not silently allow unlimited publishes.
    throw new HttpError(
      503,
      "Publishing is temporarily unavailable. Your world is saved.",
    );
  }
  return limit;
}
/**
 * Reserves a publication slot inside the caller's transaction, before any
 * Vercel request. Under a per-owner advisory lock, a world's first publish
 * counts the owner's published worlds plus other worlds with an in-flight
 * first publish, so concurrent publishes of different worlds cannot both pass
 * the quota and create Vercel projects. With ORBSIE_PUBLISH_DAILY_LIMIT set,
 * every deployment attempt in the last 24 hours also counts against one global
 * ceiling. Callers release the reservation on every failure path, or commit it
 * together with the orb update.
 */
// The publish_attempts table arrives through `npm run db:migrate`. Until an
// environment has it, keep publishing on the legacy path (the commit-time
// world-limit check still applies) instead of failing every publish. The
// probe is a catalog lookup and publishing is rare, so it is not cached.
async function publishAttemptsAvailable(client: PoolClient) {
  const result = await client.query(
    "SELECT to_regclass('public.publish_attempts') IS NOT NULL AS ready",
  );
  const ready = result.rows[0]?.ready === true;
  if (!ready)
    console.error(
      JSON.stringify({ event: "publish-reservations-unavailable" }),
    );
  return ready;
}
async function reservePublication(
  client: PoolClient,
  ownerId: string,
  orbId: string,
  needsWorldSlot: boolean,
  dailyLimit: number | undefined,
): Promise<string | undefined> {
  if (!(await publishAttemptsAvailable(client))) {
    // Without the table the optional global ceiling cannot be counted; fail
    // closed rather than allowing unlimited publishes.
    if (dailyLimit !== undefined)
      throw new HttpError(
        503,
        "Publishing is temporarily unavailable. Your world is saved.",
      );
    return undefined;
  }
  const id = randomUUID();
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
    `publish:${ownerId}`,
  ]);
  if (dailyLimit !== undefined)
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      "publish:global",
    ]);
  // Each cleanup touches only rows its held lock covers, so concurrent
  // reservations of different owners never lock the same rows (no deadlock).
  await client.query(
    `DELETE FROM publish_attempts
     WHERE owner_id=$2
       AND ((state='reserved' AND created_at < now() - $1::interval)
            OR created_at < now() - interval '1 day')`,
    [PUBLISH_RESERVATION_TTL, ownerId],
  );
  if (dailyLimit !== undefined)
    await client.query(
      "DELETE FROM publish_attempts WHERE created_at < now() - interval '1 day'",
    );
  if (needsWorldSlot) {
    const quota = await client.query(
      `SELECT (SELECT count(*) FROM orbs
               WHERE owner_id=$1 AND id<>$2 AND vercel_project_id IS NOT NULL)
            + (SELECT count(DISTINCT a.orb_id) FROM publish_attempts a
               WHERE a.owner_id=$1 AND a.orb_id<>$2 AND a.state='reserved'
                 AND NOT EXISTS (SELECT 1 FROM orbs o
                                 WHERE o.id=a.orb_id AND o.vercel_project_id IS NOT NULL))
            AS count`,
      [ownerId, orbId],
    );
    if (Number(quota.rows[0].count) >= publishedWorldLimit())
      throw new HttpError(
        429,
        "Your account has reached its published-world limit.",
      );
  }
  if (dailyLimit !== undefined) {
    const attempts = await client.query(
      "SELECT count(*) FROM publish_attempts WHERE created_at >= now() - interval '1 day'",
    );
    if (Number(attempts.rows[0].count) >= dailyLimit)
      throw new HttpError(
        429,
        "Orbsie has reached today's publishing limit. Try again tomorrow. Your world is saved.",
      );
  }
  await client.query(
    "INSERT INTO publish_attempts(id,owner_id,orb_id,state) VALUES($1,$2,$3,'reserved')",
    [id, ownerId, orbId],
  );
  return id;
}
async function releasePublication(reservation: string) {
  try {
    await database().query(
      "DELETE FROM publish_attempts WHERE id=$1 AND state='reserved'",
      [reservation],
    );
  } catch (error) {
    // The reservation expires on its own; never mask the publish outcome.
    console.error(
      JSON.stringify({
        event: "publish-reservation-release-failed",
        name: error instanceof Error ? error.name : typeof error,
      }),
    );
  }
}
function publicationFileBytes(file: PublicationFile) {
  return typeof file.data === "string"
    ? Buffer.byteLength(file.data)
    : file.data.byteLength;
}
function servedPublication(
  revision: number | null | undefined,
  metadata: unknown,
) {
  const parsed = parsePublicationMetadata(metadata);
  return {
    servedRevision: revision ?? null,
    servedSnapshotToken:
      parsed && parsed.revision === revision ? parsed.snapshotToken : undefined,
  };
}
function publicationResponse(
  deployment: Pick<RecoveryDeployment, "readyState" | "state" | "url">,
  deploymentId: string | undefined,
  projectId: string,
  served: ReturnType<typeof servedPublication>,
  vercelProjectId: string | null | undefined,
) {
  const state = deployment.readyState ?? deployment.state;
  return Response.json({
    state: state === "READY" ? "VERIFYING" : state,
    ...served,
    url: publicPath(projectId),
    deploymentUrl: `https://${deployment.url}`,
    deploymentId,
    vercelProjectId: vercelProjectId ?? null,
  });
}
async function vercel(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
) {
  const token = process.env.VERCEL_DEPLOY_TOKEN,
    team = process.env.VERCEL_TEAM_ID;
  if (!token || !team)
    throw new HttpError(
      503,
      "Dedicated publishing is not configured. Download or share a play link instead.",
    );
  const response = await fetch(
    `https://api.vercel.com${path}${path.includes("?") ? "&" : "?"}teamId=${encodeURIComponent(team)}`,
    {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(18000)])
        : AbortSignal.timeout(18000),
    },
  );
  if (!response.ok)
    throw new HttpError(
      response.status === 404 ? 404 : 502,
      response.status === 429
        ? "Vercel is rate limiting publication. Retry later."
        : response.status === 403
          ? "The publishing token lacks permission for this Vercel action. Use a team token that can create projects and deployments. Your previous release is safe."
          : `Vercel could not complete publication (${response.status}). Your previous release is safe.`,
    );
  return response.json();
}
export async function POST(request: Request) {
  let reservation: string | undefined;
  try {
    checkOrigin(request);
    const user = await requireUser(request);
    const parsed = z
      .object({
        projectId: z.string().min(1).max(80),
        revision: z.number().int().min(0),
        snapshotToken: z
          .string()
          .length(64)
          .regex(/^[a-f0-9]+$/)
          .optional(),
        thumbnail: publicationThumbnailSchema.optional(),
      })
      .safeParse(await boundedJSON(request, MAX_PUBLICATION_REQUEST_BYTES));
    if (!parsed.success)
      throw new HttpError(
        400,
        "Check your world and revision before publishing.",
      );
    const { projectId, revision, snapshotToken, thumbnail } = parsed.data;
    // Phase 1: short read + quota reservation so no DB connection or row lock
    // is held across external Vercel API calls or file transfers.
    let orb;
    {
      const readClient = await database().connect();
      let releaseError: Error | undefined;
      try {
        const result = await readClient.query(
          "SELECT * FROM orbs WHERE id=$1 AND owner_id=$2",
          [projectId, user.id],
        );
        orb = result.rows[0];
        if (!orb)
          throw new HttpError(
            404,
            "Save your world to your account before publishing.",
          );
        if (orb.revision !== revision)
          throw new HttpError(
            409,
            "Save this revision to the cloud before publishing.",
          );
        if (
          snapshotToken !== undefined &&
          projectSnapshotToken(orb.snapshot) !== snapshotToken
        )
          throw new HttpError(
            409,
            "The cloud save changed. Save or reopen this world, then try publishing again.",
          );
        const dailyLimit = dailyPublishLimit();
        // Reserve before any Vercel call. Once the optional daily ceiling is
        // reached this also answers a re-POST of a still-pending revision
        // with 429; its status stays available from GET.
        if (!orb.vercel_project_id || dailyLimit !== undefined) {
          await readClient.query("BEGIN");
          try {
            const reserved = await reservePublication(
              readClient,
              user.id,
              projectId,
              !orb.vercel_project_id,
              dailyLimit,
            );
            await readClient.query("COMMIT");
            reservation = reserved;
          } catch (error) {
            try {
              await readClient.query("ROLLBACK");
            } catch (rollbackError) {
              releaseError =
                rollbackError instanceof Error
                  ? rollbackError
                  : new Error(String(rollbackError));
            }
            throw error;
          }
        }
      } finally {
        readClient.release(releaseError);
      }
    }
    const served = servedPublication(
      orb.published_revision,
      orb.published_metadata,
    );
    const pending: RecoveryDeployment | undefined =
      orb.deployment_id && orb.publication_revision === revision
        ? await vercel(`/v13/deployments/${orb.deployment_id}`)
        : undefined;
    const reusable =
      pending &&
      !["ERROR", "CANCELED"].includes(
        pending.readyState ?? pending.state ?? "",
      ) &&
      pending.meta?.orbId === projectId &&
      pending.meta?.orbRevision === String(revision) &&
      isPublicationDigest(pending.meta?.artifactDigest)
        ? pending
        : undefined;
    if (snapshotToken === undefined && reusable) {
      return publicationResponse(
        reusable,
        reusable.id,
        projectId,
        served,
        orb.vercel_project_id,
      );
    }
    await ensureCatalogRelease();
    const snapshot = projectSchema.parse(orb.snapshot);
    const publicSnapshot = { ...snapshot, messages: [] };
    const publicSnapshotToken = projectSnapshotToken(publicSnapshot);
    const publicationMetadata = createPublicationMetadata({
      title: snapshot.title,
      creator: user.name,
      thumbnail,
      revision,
      snapshotToken: publicSnapshotToken,
    });
    const generatedModels = await requireCloudGeneratedModels(
      user.id,
      snapshot,
    );
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${PLAYER_BOOT_SCRIPT_TAG}<title>Orbsie world</title><link rel="stylesheet" href="runtime.css"></head><body><div id="root"></div><script type="module" src="runtime.js"></script></body></html>`;
    const entities = projectPlaybackEntities(snapshot);
    const materials = referencedSurfaceMaterials(entities);
    const files: PublicationFile[] = [
      { file: "index.html", data: html },
      {
        file: "project.json",
        data: JSON.stringify({
          ...publicSnapshot,
          surfaceMaterialIndex: makeSurfaceMaterialIndex(materials),
        }),
      },
      {
        file: "runtime.js",
        data: await readFile(
          process.cwd() + "/public/player/runtime.js",
          "utf8",
        ),
      },
      {
        file: "runtime.css",
        data: await readFile(
          process.cwd() + "/public/player/runtime.css",
          "utf8",
        ),
      },
    ];
    files.push({
      file: "generated-geometry-worker.js",
      data: await readFile(
        process.cwd() + "/public/player/generated-geometry-worker.js",
        "utf8",
      ),
    });
    files.push({
      file: "asset-geometry-worker.js",
      data: await readFile(
        process.cwd() + "/public/player/asset-standalone-worker.js",
        "utf8",
      ),
    });
    if (projectNeedsRigidBodies(snapshot)) {
      files.push(
        {
          file: RIGID_BODY_ENGINE_FILE,
          data: await readFile(process.cwd() + "/public/player/rigid-body.js"),
        },
        {
          file: RIGID_BODY_LICENSE_FILE,
          data: await readFile(
            process.cwd() + "/public/player/rigid-body-LICENSE.txt",
          ),
        },
      );
    }
    const generatedFiles = await bundleGeneratedAssets(
      { entities },
      async (hash) => {
        const metadata = generatedModels.get(hash);
        if (!metadata)
          throw new HttpError(
            409,
            "Save every generated model to your account before publishing.",
          );
        return readCloudGeneratedModel(user.id, metadata);
      },
    );
    const runtimeAndGeneratedBytes = [
      ...files,
      ...Object.entries(generatedFiles).map(([file, data]) => ({ file, data })),
    ].reduce((total, file) => total + publicationFileBytes(file), 0);
    const knownBytes =
      runtimeAndGeneratedBytes +
      materials.reduce((bytes, material) => bytes + material.bytes, 0);
    if (knownBytes > PUBLICATION_MAX_TOTAL_BYTES)
      throw new PublicationCapacityError(
        "This world exceeds the 64 MiB publishing limit. Remove or simplify some models and try again.",
      );
    const catalogFiles = await bundleCatalogAssets(
      snapshot,
      undefined,
      PUBLICATION_MAX_TOTAL_BYTES - knownBytes,
    );
    const assetFiles: PublicationFile[] = Object.entries(catalogFiles)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([file, data]) => ({ file, data }));
    const publicationFiles = [
      ...files,
      ...assetFiles,
      ...Object.entries(generatedFiles).map(([file, data]) => ({ file, data })),
    ];
    const texturePaths = materials.map(surfaceMaterialPath);
    for (let offset = 0; offset < texturePaths.length; offset += 6) {
      const batch = texturePaths.slice(offset, offset + 6);
      publicationFiles.push(
        ...(await Promise.all(
          batch.map(async (file) => ({
            file,
            data: await readSurfaceMaterialPackage(file),
          })),
        )),
      );
    }
    const artifact = makePublicationManifest(
      projectId,
      revision,
      publicationFiles,
    );
    // The stored deployment may become visible here before Vercel lists it.
    if (reusable && reusable.meta?.artifactDigest === artifact.digest) {
      const pendingMetadata = parsePublicationMetadata(
        orb.publication_metadata,
      );
      if (
        pendingMetadata?.revision !== revision ||
        pendingMetadata.snapshotToken !== publicSnapshotToken
      ) {
        const updateClient = await database().connect();
        try {
          await updateClient.query(
            "UPDATE orbs SET publication_metadata=$1 WHERE id=$2",
            [
              JSON.stringify(
                pendingMetadata?.revision === revision
                  ? { ...pendingMetadata, snapshotToken: publicSnapshotToken }
                  : publicationMetadata,
              ),
              projectId,
            ],
          );
        } finally {
          updateClient.release();
        }
      }
      return publicationResponse(
        reusable,
        orb.deployment_id,
        projectId,
        served,
        orb.vercel_project_id,
      );
    }
    const name = `orb-${createHash("sha256").update(projectId).digest("hex").slice(0, 20)}`;
    let target = orb.vercel_project_id;
    if (!target) {
      try {
        const existing = await vercel(`/v9/projects/${name}`);
        target = existing.id;
      } catch (e) {
        if (!(e instanceof HttpError) || e.status !== 404) throw e;
        const created = await vercel("/v11/projects", "POST", {
          name,
          framework: null,
          buildCommand: "",
          installCommand: "",
          ssoProtection: null,
        });
        target = created.id;
      }
    }
    // Recover an accepted deployment after a request timeout by its immutable
    // artifact digest. An incomplete search must fail closed before POST.
    let recovered;
    try {
      const recoverySignal = AbortSignal.any([
        request.signal,
        AbortSignal.timeout(PUBLICATION_RECOVERY_BUDGET_MS),
      ]);
      recovered = await recoverPublicationDeployment({
        orbId: projectId,
        vercelProjectId: target,
        revision,
        artifactDigest: artifact.digest,
        signal: recoverySignal,
        isUpstreamError: (error) => error instanceof HttpError,
        listDeployments: (params, signal) =>
          vercel(
            `/v7/deployments?${params.toString()}`,
            "GET",
            undefined,
            signal,
          ),
      });
    } catch (error) {
      if (error instanceof PublicationRecoveryError)
        throw new HttpError(503, error.message);
      throw error;
    }
    let deployment = recovered;
    if (!deployment) {
      let deploymentFiles;
      let transferSignal: AbortSignal | undefined;
      if (artifact.manifest.version === LARGE_MANIFEST_VERSION) {
        transferSignal = AbortSignal.any([
          request.signal,
          AbortSignal.timeout(PUBLICATION_TRANSFER_BUDGET_MS),
        ]);
        const token = process.env.VERCEL_DEPLOY_TOKEN!;
        const team = process.env.VERCEL_TEAM_ID!;
        deploymentFiles = await uploadVercelPublicationFiles({
          files: publicationFiles,
          manifestData: artifact.data,
          token,
          teamId: team,
          signal: transferSignal,
        });
      } else {
        deploymentFiles = [
          ...publicationFiles.map(toVercelDeploymentFile),
          { file: PUBLICATION_MANIFEST_FILE, data: artifact.data },
        ];
      }
      deployment = await vercel(
        "/v13/deployments",
        "POST",
        {
          name,
          project: target,
          target: "production",
          files: deploymentFiles,
          projectSettings: {
            framework: null,
            buildCommand: "",
            installCommand: "",
            outputDirectory: null,
          },
          meta: {
            orbRevision: String(revision),
            orbId: projectId,
            artifactDigest: artifact.digest,
          },
        },
        transferSignal,
      );
    }
    if (!deployment)
      throw new HttpError(502, "Vercel did not return a deployment record.");
    const deploymentId =
      typeof deployment.id === "string" && deployment.id.length > 0
        ? deployment.id
        : deployment.uid;
    // Phase 2: short atomic commit transaction under FOR UPDATE after Vercel
    // work finishes, re-checking revision, snapshot token, and quota.
    {
      const commitClient = await database().connect();
      let releaseError: Error | undefined;
      try {
        await commitClient.query("BEGIN");
        const locked = await commitClient.query(
          "SELECT * FROM orbs WHERE id=$1 AND owner_id=$2 FOR UPDATE",
          [projectId, user.id],
        );
        const current = locked.rows[0];
        if (!current)
          throw new HttpError(
            404,
            "Save your world to your account before publishing.",
          );
        if (current.revision !== revision)
          throw new HttpError(
            409,
            "Save this revision to the cloud before publishing.",
          );
        if (
          snapshotToken !== undefined &&
          projectSnapshotToken(current.snapshot) !== snapshotToken
        )
          throw new HttpError(
            409,
            "The cloud save changed. Save or reopen this world, then try publishing again.",
          );
        if (!current.vercel_project_id) {
          const quota = await commitClient.query(
            "SELECT count(*) FROM orbs WHERE owner_id=$1 AND vercel_project_id IS NOT NULL",
            [user.id],
          );
          if (Number(quota.rows[0].count) >= publishedWorldLimit())
            throw new HttpError(
              429,
              "Your account has reached its published-world limit.",
            );
        }
        await commitClient.query(
          "UPDATE orbs SET vercel_project_id=$1,deployment_id=$2,publication_revision=$3,publication_metadata=$4 WHERE id=$5",
          [
            target,
            deploymentId,
            revision,
            JSON.stringify(publicationMetadata),
            projectId,
          ],
        );
        if (reservation)
          await commitClient.query(
            "UPDATE publish_attempts SET state='committed' WHERE id=$1",
            [reservation],
          );
        await commitClient.query("COMMIT");
        reservation = undefined;
      } catch (error) {
        try {
          await commitClient.query("ROLLBACK");
        } catch (rollbackError) {
          releaseError =
            rollbackError instanceof Error
              ? rollbackError
              : new Error(String(rollbackError));
        }
        throw error;
      } finally {
        commitClient.release(releaseError);
      }
    }
    return publicationResponse(
      deployment,
      deploymentId,
      projectId,
      served,
      target,
    );
  } catch (e) {
    return apiError(
      e instanceof PublicationCapacityError ? new HttpError(413, e.message) : e,
      "POST /api/publish",
    );
  } finally {
    if (reservation) await releasePublication(reservation);
  }
}
export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    const id = new URL(request.url).searchParams.get("projectId");
    const result = await database().query(
      "SELECT deployment_id,public_url,publication_revision,published_revision,publication_metadata,published_metadata,vercel_project_id FROM orbs WHERE id=$1 AND owner_id=$2",
      [id, user.id],
    );
    const orb = result.rows[0];
    if (!orb?.deployment_id)
      throw new HttpError(404, "This world has not been published.");
    let served = servedPublication(
      orb.published_revision,
      orb.published_metadata,
    );
    const d = await vercel(`/v13/deployments/${orb.deployment_id}`);
    if (d.readyState === "READY") {
      const deploymentUrl =
        typeof d.url === "string" ? `https://${d.url}` : undefined;
      const expectedDigest = d.meta?.artifactDigest;
      const matchesAttempt =
        d.meta?.orbId === id &&
        d.meta?.orbRevision === String(orb.publication_revision);
      const retryable = !matchesAttempt || !isPublicationDigest(expectedDigest);
      if (
        !deploymentUrl ||
        !matchesAttempt ||
        typeof expectedDigest !== "string"
      )
        return Response.json({
          state: "VERIFYING",
          retryable,
          deploymentId: orb.deployment_id,
          ...served,
          deploymentUrl: orb.public_url,
          vercelProjectId: orb.vercel_project_id ?? null,
          error: retryable
            ? "This deployment is missing immutable integrity metadata. Publish this revision again to create a verifiable release."
            : "The deployment URL is unavailable. Verification will retry.",
        });
      // This exact deployment was verified when it was promoted, and no newer
      // attempt or metadata repair is pending: skip re-downloading the release.
      const reportedDeploymentId =
        typeof d.id === "string" && d.id.length > 0 ? d.id : d.uid;
      if (
        reportedDeploymentId === orb.deployment_id &&
        orb.public_url === deploymentUrl &&
        orb.published_revision === orb.publication_revision &&
        isDeepStrictEqual(
          orb.published_metadata ?? null,
          orb.publication_metadata ?? null,
        )
      )
        return Response.json({
          state: "READY",
          deploymentId: orb.deployment_id,
          ...served,
          url: publicPath(id!),
          deploymentUrl,
          vercelProjectId: orb.vercel_project_id ?? null,
        });
      try {
        await ensureCatalogRelease();
        await verifyPublicationArtifacts({
          deploymentUrl,
          projectId: id!,
          revision: orb.publication_revision,
          expectedDigest,
          signal: request.signal,
        });
      } catch (error) {
        const verification =
          error instanceof PublicationVerificationError
            ? error
            : new PublicationVerificationError(
                "The public deployment could not be verified yet.",
                "unavailable",
              );
        if (verification.kind === "protected")
          return Response.json({
            state: "PROTECTED",
            deploymentId: orb.deployment_id,
            ...served,
            deploymentUrl: orb.public_url,
            vercelProjectId: orb.vercel_project_id ?? null,
            error: verification.message,
          });
        return Response.json({
          state: "VERIFYING",
          retryable,
          deploymentId: orb.deployment_id,
          ...served,
          deploymentUrl: orb.public_url,
          vercelProjectId: orb.vercel_project_id ?? null,
          error: verification.message,
        });
      }
      const pendingMetadata = parsePublicationMetadata(
        orb.publication_metadata,
      );
      const promotedMetadata =
        pendingMetadata?.revision === orb.publication_revision
          ? JSON.stringify(pendingMetadata)
          : null;
      const promoted = await database().query(
        `UPDATE orbs
         SET public_url=$1, published_revision=publication_revision,
             published_metadata=CASE
               WHEN public_url=$1 AND published_revision=publication_revision
               THEN COALESCE($2::jsonb,published_metadata)
               ELSE $2::jsonb
             END
         WHERE id=$3 AND owner_id=$4 AND deployment_id=$5 AND publication_revision=$6
           AND NULLIF(publication_metadata,'null'::jsonb) IS NOT DISTINCT FROM $7::jsonb
         RETURNING published_revision,published_metadata`,
        [
          deploymentUrl,
          promotedMetadata,
          id,
          user.id,
          orb.deployment_id,
          orb.publication_revision,
          orb.publication_metadata == null
            ? null
            : JSON.stringify(orb.publication_metadata),
        ],
      );
      // A POST may have replaced the attempt or repaired its metadata during verification.
      if (!promoted.rows.length)
        return Response.json({
          state: "VERIFYING",
          deploymentId: orb.deployment_id,
          vercelProjectId: orb.vercel_project_id ?? null,
        });
      served = servedPublication(
        promoted.rows[0].published_revision,
        promoted.rows[0].published_metadata,
      );
    }
    return Response.json({
      state: d.readyState,
      deploymentId: orb.deployment_id,
      ...served,
      url: d.readyState === "READY" ? publicPath(id!) : undefined,
      deploymentUrl:
        d.readyState === "READY" ? `https://${d.url}` : orb.public_url,
      vercelProjectId: orb.vercel_project_id ?? null,
    });
  } catch (e) {
    return apiError(e, "GET /api/publish");
  }
}
