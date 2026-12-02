import { setOrbSession } from "./orb-session";

export type ProjectValue<T> = { projectId: string; value: T };

export function scopedValue<T>(
  record: ProjectValue<T> | null,
  projectId: string,
): T | null {
  return record?.projectId === projectId ? record.value : null;
}

// Track transitions synchronously, including switching away and back while a request waits.
export function createProjectScope(projectId: string) {
  let generation = 0;
  return {
    select(nextId: string) {
      if (nextId === projectId) return false;
      projectId = nextId;
      generation++;
      return true;
    },
    capture() {
      const started = generation;
      return () => started === generation;
    },
  };
}

const pendingPublicationStates = [
  "QUEUED",
  "INITIALIZING",
  "BUILDING",
  "VERIFYING",
] as const;
const publicationStates = [
  ...pendingPublicationStates,
  "READY",
  "ERROR",
  "CANCELED",
  "PROTECTED",
] as const;

export type Publication = {
  release?: { revision: number; href: string; snapshotToken?: string };
  state: (typeof publicationStates)[number];
  retryable: boolean;
  error?: string;
};

export function publicationPending(publication: Publication) {
  return pendingPublicationStates.some((state) => state === publication.state);
}

type PublicationRequest = {
  projectId: string;
  origin: string;
  method?: "POST";
};

function readRelease(
  data: Record<string, unknown>,
  request: PublicationRequest | undefined,
): Publication["release"] {
  const revision = data.servedRevision;
  if (
    !request ||
    typeof revision !== "number" ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !request.projectId
  )
    return;

  const path = `/o/${encodeURIComponent(request.projectId)}`;
  const url = new URL(path, request.origin);
  if (url.pathname !== path) return;
  // The status route omits url for pending and failed deployments. Its
  // servedRevision still identifies the release already promoted at this path.
  if (
    data.url === undefined
      ? data.state === "READY"
      : data.url !== path && data.url !== url.href
  )
    return;
  const token = data.servedSnapshotToken;
  return {
    revision,
    href: setOrbSession(url, request.projectId).href,
    ...(typeof token === "string" && /^[a-f0-9]{64}$/.test(token)
      ? { snapshotToken: token }
      : {}),
  };
}

export async function readPublication(
  response: Response,
  current: () => boolean,
  request?: PublicationRequest,
): Promise<Publication | null | undefined> {
  if (!current()) return undefined;
  if (response.status === 404 && request?.method !== "POST") return null;
  const body: unknown = await response.json().catch(() => null);
  if (!current()) return undefined;
  const data =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const error = typeof data.error === "string" ? data.error : undefined;
  if (!response.ok) throw Error(error || "Publication request failed.");
  const state = publicationStates.find((state) => state === data.state);
  const release = readRelease(data, request);
  // POST submits or reuses an attempt. Only the status GET verifies it.
  if (!state || (state === "READY" && (!release || request?.method === "POST")))
    throw Error("The publication status response was invalid.");
  return {
    state,
    release,
    retryable: state === "VERIFYING" && data.retryable === true,
    error,
  };
}
