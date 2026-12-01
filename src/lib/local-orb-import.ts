import { createStore } from "idb-keyval";
import {
  generatedModelStorageKey,
  mergeGeneratedModel,
  type GeneratedModel,
} from "./generated-models";
import type { Project } from "./protocol";

let localStore: ReturnType<typeof createStore> | undefined;

/** Install an already verified archive as a new local project and one atomic save. */
export function persistImportedOrb(
  archive: { project: Project; models: GeneratedModel[] },
  signal: AbortSignal,
  isCurrent: () => boolean,
) {
  const project: Project = {
    ...archive.project,
    id: crypto.randomUUID(),
    revision: 0,
    messages: [],
  };
  localStore ??= createStore("keyval-store", "keyval");
  return localStore(
    "readwrite",
    (store) =>
      new Promise<Project | undefined>((resolve, reject) => {
        const tx = store.transaction;
        let saved = false;
        let failure: unknown;
        const abort = () => {
          try {
            tx.abort();
          } catch {
            /* The database already settled this transaction. */
          }
        };
        tx.oncomplete = () => {
          signal.removeEventListener("abort", abort);
          resolve(saved ? project : undefined);
        };
        tx.onabort = () => {
          signal.removeEventListener("abort", abort);
          if (signal.aborted) resolve(undefined);
          else
            reject(
              failure ??
                tx.error ??
                Error("The imported Orb could not be saved."),
            );
        };
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) return abort();
        if (!isCurrent()) return;

        const library = store.get("orbsie-library");
        const history = store.get("orbsie-history");
        const models = archive.models.map((model) => {
          const key = generatedModelStorageKey(model.metadata.sha256);
          return { key, model, existing: store.get(key) };
        });
        const reads = [
          library,
          history,
          ...models.map(({ existing }) => existing),
        ];
        const finish = () => {
          if (
            reads.some(({ readyState }) => readyState !== "done") ||
            !isCurrent()
          )
            return;
          try {
            const worlds = (library.result ?? {}) as Record<string, Project>;
            const histories = (history.result ?? {}) as Record<string, unknown>;
            if (
              Object.hasOwn(worlds, project.id) ||
              Object.hasOwn(histories, project.id)
            )
              throw Error(
                "The imported Orb could not get a new identity. Try opening it again.",
              );
            for (const { key, model, existing } of models) {
              const record = mergeGeneratedModel(existing.result, model);
              if (!existing.result) store.add(record, key);
            }
            const draft = { project, history: [], future: [] };
            store.put({ ...worlds, [project.id]: project }, "orbsie-library");
            store.put({ ...histories, [project.id]: draft }, "orbsie-history");
            store.put({ ...draft, savedAt: Date.now() }, "orbsie-draft");
            saved = true;
          } catch (error) {
            failure = error;
            abort();
          }
        };
        for (const read of reads) read.onsuccess = finish;
      }),
  );
}
