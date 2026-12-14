"use client";

import dynamic from "next/dynamic";
import {
  Bookmark,
  Box,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Search,
  X,
} from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CatalogPartPatch } from "@/lib/catalog-draft";
import type { CatalogPreviewCapture } from "./catalog-model-preview";
import { CatalogPartEditor } from "./catalog-part-editor";
import {
  CATALOG_STYLES,
  MAX_CATALOG_PREFERENCES,
  type CatalogBrowseEntry,
  type CatalogBrowseResponse,
  type CatalogReference,
  type CatalogStyle,
} from "@/lib/catalog-reference";
import {
  CATALOG_ASSET_ID_PATTERN,
  MAX_CATALOG_ASSET_ID_LENGTH,
  type PlaybackAsset,
} from "@/lib/asset-playback-catalog";
import type { CatalogInspection } from "@/lib/server/catalog-browser";
import styles from "./catalog-browser.module.css";

const CatalogModelPreview = dynamic(
  () =>
    import("./catalog-model-preview").then(
      (value) => value.CatalogModelPreview,
    ),
  {
    ssr: false,
    loading: () => (
      <div className={styles.stage}>
        <p role="status">Loading 3D preview…</p>
      </div>
    ),
  },
);

const PREFERENCES_KEY = "orbsie.catalog-browser/v1";
const BROWSE_PAGE_SIZE = 12;
const styleLabel: Record<CatalogStyle, string> = {
  stylized: "Stylized",
  realistic: "Realistic",
  other: "Unclassified",
};

type Preference = "pinned" | "hidden";
type Preferences = Map<string, Preference>;
type RequestState<T> = { key: string; result: T | null };

function loadPreferences(): Preferences {
  try {
    const raw = window.localStorage.getItem(PREFERENCES_KEY);
    if (!raw || raw.length > 20_000) return new Map();
    const saved: unknown = JSON.parse(raw);
    if (!Array.isArray(saved)) return new Map();
    return new Map(
      saved
        .slice(0, MAX_CATALOG_PREFERENCES)
        .filter(
          (entry): entry is [string, Preference] =>
            Array.isArray(entry) &&
            entry.length === 2 &&
            typeof entry[0] === "string" &&
            entry[0].length <= MAX_CATALOG_ASSET_ID_LENGTH &&
            CATALOG_ASSET_ID_PATTERN.test(entry[0]) &&
            (entry[1] === "pinned" || entry[1] === "hidden"),
        ),
    );
  } catch {
    return new Map();
  }
}

async function requestCatalog<T>(
  endpoint: "search" | "inspect",
  body: string,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/catalog/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "omit",
    redirect: "error",
    body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!response.ok) throw Error("The catalog is unavailable.");
  return response.json();
}

type DraftAction = (
  reference: CatalogReference,
  choice:
    | { mode: "model" }
    | { mode: "reference"; capture?: CatalogPreviewCapture }
    | { mode: "parts"; patch: CatalogPartPatch },
) => string | void;

type BrowserProps = {
  onDraft?: DraftAction;
  selectedLabel?: string;
  allowReuse?: boolean;
  allowReferenceCapture?: boolean;
  canScalePart?: (asset: PlaybackAsset) => boolean;
};

export function CatalogBrowser({
  onDraft,
  selectedLabel,
  allowReuse = true,
  allowReferenceCapture = true,
  canScalePart,
}: BrowserProps) {
  const scopeId = useId();
  const [query, setQuery] = useState("");
  const [style, setStyle] = useState<CatalogStyle | "">("");
  const [textures, setTextures] = useState<"" | "textured" | "untextured">("");
  const [visibility, setVisibility] = useState<"all" | Preference>("all");
  const [source, setSource] = useState<{ id: string; title: string }>();
  const [offset, setOffset] = useState(0);
  const [preferences, setPreferences] = useState<Preferences>(() => new Map());
  const [chosenId, setChosenId] = useState<string>();
  const [searchState, setSearchState] =
    useState<RequestState<CatalogBrowseResponse>>();
  const [inspectState, setInspectState] =
    useState<RequestState<CatalogInspection>>();
  const [searchRetry, setSearchRetry] = useState(0);
  const [inspectRetry, setInspectRetry] = useState(0);
  const [actionError, setActionError] = useState("");
  const [partEditorAsset, setPartEditorAsset] = useState<string>();
  const [partPreview, setPartPreview] = useState<CatalogPartPatch>();
  const list = useRef<HTMLUListElement>(null);
  const captureRef = useRef<(() => CatalogPreviewCapture) | null>(null);
  const partEditorButton = useRef<HTMLButtonElement>(null);

  useEffect(() => setPreferences(loadPreferences()), []);

  const visiblePrefs =
    visibility === "all"
      ? undefined
      : [...preferences]
          .filter(([, value]) => value === visibility)
          .map(([id]) => id);
  const hiddenIds =
    visibility === "all"
      ? [...preferences]
          .filter(([, value]) => value === "hidden")
          .map(([id]) => id)
      : undefined;
  const searchBody = JSON.stringify({
    query: query.trim(),
    limit: BROWSE_PAGE_SIZE,
    browse: {
      offset: query.trim() ? undefined : offset,
      style: style || undefined,
      textures: textures || undefined,
      sourceId: source?.id,
      include: visiblePrefs,
      exclude: hiddenIds,
    },
  });
  const searchKey = `${searchRetry}|${searchBody}`;
  const search =
    searchState?.key === searchKey ? searchState.result : undefined;
  const chosen =
    search?.entries.find(({ id }) => id === chosenId) ?? search?.entries[0];
  const inspectBody =
    chosen && JSON.stringify({ assetId: chosen.id, sha256: chosen.sha256 });
  const inspectKey = inspectBody && `${inspectRetry}|${inspectBody}`;
  const inspection =
    inspectKey && inspectState?.key === inspectKey
      ? inspectState.result
      : undefined;
  const variantKey = chosen && `${chosen.id}:${chosen.sha256}`;
  const [firstPart, ...otherParts] =
    inspection?.reference.capabilities.runtimeProfile?.parts ?? [];
  const editableParts =
    firstPart && otherParts.length > 0
      ? ([firstPart, ...otherParts] as const)
      : undefined;
  const editingParts =
    allowReuse && editableParts && partEditorAsset === variantKey;

  useEffect(() => {
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      void requestCatalog<CatalogBrowseResponse>(
        "search",
        searchBody,
        abort.signal,
      )
        .then((result) => {
          if (!abort.signal.aborted) setSearchState({ key: searchKey, result });
        })
        .catch(() => {
          if (!abort.signal.aborted)
            setSearchState({ key: searchKey, result: null });
        });
    }, 170);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [searchBody, searchKey]);

  useEffect(() => {
    if (!inspectBody || !inspectKey) return;
    const abort = new AbortController();
    void requestCatalog<CatalogInspection>("inspect", inspectBody, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setInspectState({ key: inspectKey, result });
      })
      .catch(() => {
        if (!abort.signal.aborted)
          setInspectState({ key: inspectKey, result: null });
      });
    return () => abort.abort();
  }, [inspectBody, inspectKey]);

  function chooseFilter(action: () => void) {
    action();
    setOffset(0);
    setChosenId(undefined);
    setActionError("");
    setPartEditorAsset(undefined);
    list.current?.scrollTo({ top: 0 });
  }

  function changePage(nextOffset: number) {
    setOffset(nextOffset);
    setChosenId(undefined);
    setActionError("");
    setPartEditorAsset(undefined);
    list.current?.scrollTo({ top: 0 });
  }

  function setPreference(id: string, value: Preference) {
    const next = new Map(preferences);
    const existing = next.get(id);
    next.delete(id);
    if (existing !== value) next.set(id, value);
    if (next.size > MAX_CATALOG_PREFERENCES) {
      const oldest = next.keys().next();
      if (!oldest.done) next.delete(oldest.value);
    }
    setPreferences(next);
    if (existing === "hidden" || value === "hidden" || visibility !== "all")
      setOffset(0);
    try {
      window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify([...next]));
    } catch {}
  }

  function draft(mode: "model" | "reference") {
    if (!inspection) return;
    let captured: CatalogPreviewCapture | undefined;
    if (mode === "reference" && allowReferenceCapture) {
      try {
        const result = captureRef.current?.();
        if (
          result?.images.length &&
          result.assetId === inspection.reference.variant.assetId &&
          result.sha256 === inspection.reference.variant.sha256
        )
          captured = result;
      } catch {
        // The description is still available when GPU capture fails.
      }
    }
    const choice =
      mode === "reference" ? { mode, capture: captured } : { mode };
    setActionError(onDraft?.(inspection.reference, choice) ?? "");
  }

  return (
    <div className={styles.browser}>
      <div className={styles.searchRow}>
        <label className={styles.searchField}>
          <Search size={18} aria-hidden="true" />
          <span className="sr-only">Search catalog models</span>
          <input
            type="search"
            placeholder="Search models by name or object"
            value={query}
            maxLength={320}
            onChange={(event) =>
              chooseFilter(() => setQuery(event.target.value))
            }
          />
        </label>
        <label className={styles.filterField}>
          <span>Style</span>
          <select
            value={style}
            onChange={(event) =>
              chooseFilter(() => setStyle(event.target.value as typeof style))
            }
          >
            <option value="">Any style</option>
            {CATALOG_STYLES.map((value) => (
              <option value={value} key={value}>
                {styleLabel[value]}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.filterField}>
          <span>Textures</span>
          <select
            value={textures}
            onChange={(event) =>
              chooseFilter(() =>
                setTextures(event.target.value as typeof textures),
              )
            }
          >
            <option value="">Any texture</option>
            <option value="textured">Textured</option>
            <option value="untextured">Untextured</option>
          </select>
        </label>
      </div>

      <div className={styles.columns}>
        <section className={styles.results} aria-label="Catalog results">
          <div className={styles.tabs} role="group" aria-label="Model lists">
            {(
              [
                ["all", "Browse"],
                ["pinned", "Pinned"],
                ["hidden", "Hidden"],
              ] as const
            ).map(([value, label]) => (
              <button
                type="button"
                key={value}
                aria-pressed={visibility === value}
                onClick={() => chooseFilter(() => setVisibility(value))}
              >
                {label}
              </button>
            ))}
          </div>
          {source && (
            <button
              type="button"
              className={styles.sourceChip}
              onClick={() => chooseFilter(() => setSource(undefined))}
              aria-label={`Clear source filter for ${source.title}`}
            >
              {source.title} <X size={14} aria-hidden="true" />
            </button>
          )}
          <ul ref={list} className={styles.entries} aria-label="Models">
            {search?.entries.map((entry) => (
              <CatalogResultRow
                key={entry.id}
                entry={entry}
                chosen={chosen?.id === entry.id}
                preference={preferences.get(entry.id)}
                onChoose={() => {
                  setActionError("");
                  if (entry.id !== chosen?.id) setPartEditorAsset(undefined);
                  setChosenId(entry.id);
                }}
              />
            ))}
          </ul>
          {search === undefined && (
            <p className={styles.resultsMessage} role="status">
              Finding models…
            </p>
          )}
          {search === null && (
            <div className={styles.resultsMessage}>
              <p role="status">The catalog couldn’t load.</p>
              <button
                type="button"
                onClick={() => setSearchRetry((value) => value + 1)}
              >
                Retry search
              </button>
            </div>
          )}
          {search?.entries.length === 0 && (
            <p className={styles.resultsMessage} role="status">
              {visibility === "pinned" && !visiblePrefs?.length
                ? "Pin models to find them here."
                : visibility === "hidden" && !visiblePrefs?.length
                  ? "Hidden models appear here."
                  : "No models match these filters."}
            </p>
          )}
          {!query.trim() && (offset > 0 || search?.nextOffset != null) && (
            <nav className={styles.pages} aria-label="Catalog pages">
              <button
                type="button"
                onClick={() => changePage(offset - BROWSE_PAGE_SIZE)}
                disabled={offset === 0}
                aria-label="Previous models"
              >
                <ChevronLeft size={17} aria-hidden="true" />
              </button>
              <span>Page {Math.floor(offset / BROWSE_PAGE_SIZE) + 1}</span>
              <button
                type="button"
                onClick={() =>
                  search?.nextOffset != null && changePage(search.nextOffset)
                }
                disabled={search?.nextOffset == null}
                aria-label="Next models"
              >
                <ChevronRight size={17} aria-hidden="true" />
              </button>
            </nav>
          )}
        </section>

        <section className={styles.detail} aria-labelledby={`${scopeId}-model`}>
          <div className={styles.modelHeader}>
            <div>
              {chosen && <p>{chosen.sourceTitle}</p>}
              <h2 id={`${scopeId}-model`}>
                {chosen?.label ?? "Model preview"}
              </h2>
            </div>
            {chosen && (
              <div
                className={styles.preferences}
                role="group"
                aria-label="Model preferences"
              >
                <button
                  type="button"
                  aria-label="Pin model"
                  title="Pin model"
                  aria-pressed={preferences.get(chosen.id) === "pinned"}
                  onClick={() => setPreference(chosen.id, "pinned")}
                >
                  <Bookmark size={17} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={
                    preferences.get(chosen.id) === "hidden"
                      ? "Show model"
                      : "Hide model"
                  }
                  title={
                    preferences.get(chosen.id) === "hidden"
                      ? "Show model"
                      : "Hide model"
                  }
                  onClick={() => setPreference(chosen.id, "hidden")}
                >
                  {preferences.get(chosen.id) === "hidden" ? (
                    <Eye size={17} aria-hidden="true" />
                  ) : (
                    <EyeOff size={17} aria-hidden="true" />
                  )}
                </button>
              </div>
            )}
          </div>

          {inspection ? (
            <>
              <CatalogModelPreview
                key={inspection.reference.variant.sha256}
                asset={inspection.playback}
                label={inspection.reference.descriptive.label}
                partEdit={editingParts ? partPreview : undefined}
                captureRef={
                  onDraft && allowReferenceCapture ? captureRef : undefined
                }
              />
              {!editingParts && (
                <CatalogModelFacts
                  inspection={inspection}
                  onBrowseSource={() =>
                    chooseFilter(() =>
                      setSource({
                        id: inspection.source.id,
                        title: inspection.source.title,
                      }),
                    )
                  }
                />
              )}
              {onDraft && (
                <div className={styles.actionArea}>
                  {editingParts && editableParts ? (
                    <CatalogPartEditor
                      parts={editableParts}
                      allowScale={canScalePart?.(inspection.playback) ?? true}
                      onPreview={setPartPreview}
                      onDraft={(patch) =>
                        setActionError(
                          onDraft(inspection.reference, {
                            mode: "parts",
                            patch,
                          }) ?? "",
                        )
                      }
                      onClose={() => {
                        setActionError("");
                        setPartEditorAsset(undefined);
                        window.requestAnimationFrame(() =>
                          partEditorButton.current?.focus(),
                        );
                      }}
                    />
                  ) : (
                    <>
                      <div className={styles.actions}>
                        <button
                          type="button"
                          disabled={!allowReuse}
                          onClick={() => draft("model")}
                        >
                          {selectedLabel
                            ? "Draft model swap"
                            : "Draft model placement"}
                        </button>
                        {editableParts && (
                          <button
                            ref={partEditorButton}
                            type="button"
                            disabled={!allowReuse}
                            onClick={() => {
                              setActionError("");
                              setPartEditorAsset(variantKey);
                            }}
                          >
                            Edit its parts
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => draft("reference")}
                        >
                          Use as visual reference
                        </button>
                      </div>
                      <p>
                        {allowReuse
                          ? "Adds an instruction to your prompt."
                          : "This draft requires original geometry."}{" "}
                        Visual reference asks for a new model from scratch.
                        {allowReferenceCapture &&
                          " Preview views are included when available and supported by your AI connection."}
                      </p>
                    </>
                  )}
                  {actionError && <p role="alert">{actionError}</p>}
                </div>
              )}
            </>
          ) : (
            <div className={styles.stage}>
              {inspection === null ? (
                <div className={styles.previewError}>
                  <p role="status">Model details are unavailable.</p>
                  <button
                    type="button"
                    onClick={() => setInspectRetry((value) => value + 1)}
                  >
                    Retry details
                  </button>
                </div>
              ) : chosen ? (
                <p role="status">Loading model details…</p>
              ) : (
                <Box size={28} strokeWidth={1.3} aria-hidden="true" />
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function CatalogResultRow({
  entry,
  chosen,
  preference,
  onChoose,
}: {
  entry: CatalogBrowseEntry;
  chosen: boolean;
  preference?: Preference;
  onChoose: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={chosen}
        className={styles.modelButton}
        onClick={onChoose}
      >
        <span className={styles.resultIcon}>
          {preference === "pinned" ? (
            <Bookmark size={18} aria-label="Pinned" />
          ) : (
            <Box size={18} strokeWidth={1.5} aria-hidden="true" />
          )}
        </span>
        <span className={styles.resultText}>
          <strong>{entry.label}</strong>
          <small>{entry.sourceTitle}</small>
        </span>
      </button>
    </li>
  );
}

const number = new Intl.NumberFormat();

function CatalogModelFacts({
  inspection: { reference, source },
  onBrowseSource,
}: {
  inspection: CatalogInspection;
  onBrowseSource: () => void;
}) {
  const { descriptive, measured, capabilities } = reference;
  const parts = capabilities.runtimeProfile?.parts;
  const dimensions = measured.boundsMeters.size
    .map((value) => number.format(Number(value.toPrecision(3))))
    .join(" × ");

  return (
    <div className={styles.facts}>
      {descriptive.summary && (
        <p className={styles.description}>{descriptive.summary}</p>
      )}
      <dl className={styles.metrics}>
        <div>
          <dt>Dimensions · X × Y × Z</dt>
          <dd>{dimensions} m</dd>
        </div>
        <div>
          <dt>Triangles</dt>
          <dd>{number.format(measured.triangles)}</dd>
        </div>
        <div>
          <dt>Texture maps</dt>
          <dd>{measured.textureCount}</dd>
        </div>
        <div>
          <dt>Style estimate</dt>
          <dd>{styleLabel[descriptive.style]}</dd>
        </div>
      </dl>
      <details className={styles.technical}>
        <summary>Model details and credits</summary>
        <dl>
          <div>
            <dt>Origin</dt>
            <dd>{measured.origin}</dd>
          </div>
          <div>
            <dt>Axis</dt>
            <dd>{measured.axis}</dd>
          </div>
          <div>
            <dt>Animation clips</dt>
            <dd>{measured.animationCount}</dd>
          </div>
          <div>
            <dt>Recommended collider</dt>
            <dd>{capabilities.recommendedCollider}</dd>
          </div>
          {measured.materials.length > 0 && (
            <div>
              <dt>Source materials</dt>
              <dd>{measured.materials.join(", ")}</dd>
            </div>
          )}
          {Boolean(parts?.length) && (
            <div>
              <dt>Editable parts</dt>
              <dd>{parts?.map(({ name }) => name).join(", ")}</dd>
            </div>
          )}
          <div>
            <dt>Model ID</dt>
            <dd>{reference.variant.assetId}</dd>
          </div>
        </dl>
        <p>{source.authorAttribution}</p>
        <div className={styles.creditLinks}>
          {source.sourcePageUrl && (
            <a href={source.sourcePageUrl} target="_blank" rel="noreferrer">
              Creator’s page
            </a>
          )}
          {source.license.url ? (
            <a href={source.license.url} target="_blank" rel="noreferrer">
              {source.license.spdx}
            </a>
          ) : (
            <span>{source.license.spdx}</span>
          )}
          <button type="button" onClick={onBrowseSource}>
            More from this kit
          </button>
        </div>
      </details>
    </div>
  );
}

export function CatalogDialog({
  onClose,
  ...browser
}: BrowserProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const search =
      element?.querySelector<HTMLInputElement>("input[type=search]");
    search?.focus();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      className={styles.dialog}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className={styles.dialogHeader}>
        <div>
          <h2 id={title}>Model catalog</h2>
          {browser.selectedLabel && <p>Editing {browser.selectedLabel}</p>}
        </div>
        <button
          type="button"
          className={styles.close}
          aria-label="Close model catalog"
          onClick={onClose}
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <CatalogBrowser {...browser} />
    </dialog>
  );
}
