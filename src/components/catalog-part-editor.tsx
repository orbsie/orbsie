"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogEditablePart } from "@/lib/catalog-runtime-profile.mjs";
import type { CatalogPartPatch } from "@/lib/catalog-draft";
import styles from "./catalog-browser.module.css";

type Axis = "all" | "x" | "y" | "z";

export function CatalogPartEditor({
  parts,
  allowScale,
  onPreview,
  onDraft,
  onClose,
}: {
  parts: readonly [CatalogEditablePart, ...CatalogEditablePart[]];
  allowScale: boolean;
  onPreview: (patch: CatalogPartPatch | undefined) => void;
  onDraft: (patch: CatalogPartPatch) => void;
  onClose: () => void;
}) {
  const partSelect = useRef<HTMLSelectElement>(null);
  const [partId, setPartId] = useState(parts[0].id);
  const [operation, setOperation] = useState<"tint" | "scale">("tint");
  const [color, setColor] = useState("#70b0c7");
  const [axis, setAxis] = useState<Axis>("all");
  const [percent, setPercent] = useState(125);
  const activeOperation = allowScale ? operation : "tint";
  const patch = useMemo<CatalogPartPatch>(() => {
    if (activeOperation === "tint") return { partId, tint: color };
    const scale = percent / 100;
    return {
      partId,
      scale: [
        axis === "all" || axis === "x" ? scale : 1,
        axis === "all" || axis === "y" ? scale : 1,
        axis === "all" || axis === "z" ? scale : 1,
      ],
    };
  }, [activeOperation, partId, color, axis, percent]);

  useEffect(() => partSelect.current?.focus(), []);

  useEffect(() => {
    onPreview(patch);
  }, [onPreview, patch]);

  useEffect(() => () => onPreview(undefined), [onPreview]);

  return (
    <fieldset className={styles.partEditor}>
      <legend>Edit a model part</legend>
      <div className={styles.partFields}>
        <label>
          Part
          <select
            ref={partSelect}
            value={partId}
            onChange={(event) => setPartId(event.target.value)}
          >
            {parts.map((part) => (
              <option key={part.id} value={part.id}>
                {part.name}
              </option>
            ))}
          </select>
        </label>
        {allowScale && (
          <label>
            Change
            <select
              value={activeOperation}
              onChange={(event) =>
                setOperation(event.target.value === "scale" ? "scale" : "tint")
              }
            >
              <option value="tint">Tint</option>
              <option value="scale">Proportions</option>
            </select>
          </label>
        )}
        {activeOperation === "tint" ? (
          <label>
            Tint color
            <input
              type="color"
              value={color}
              onChange={(event) => setColor(event.target.value)}
            />
          </label>
        ) : (
          <>
            <label>
              Scale axis
              <select
                value={axis}
                onChange={(event) => setAxis(event.target.value as Axis)}
              >
                <option value="all">All axes</option>
                <option value="x">Local X</option>
                <option value="y">Local Y</option>
                <option value="z">Local Z</option>
              </select>
            </label>
            <label>
              Scale percentage · {percent}%
              <input
                type="range"
                min={50}
                max={200}
                step={5}
                value={percent}
                onChange={(event) => setPercent(Number(event.target.value))}
              />
            </label>
          </>
        )}
      </div>
      {!allowScale && (
        <p>
          Proportion edits are unavailable for this model or its gameplay role.
        </p>
      )}
      <div className={styles.actions}>
        <button type="button" onClick={() => onDraft(patch)}>
          Draft part edit
        </button>
        <button type="button" onClick={onClose}>
          Back
        </button>
      </div>
    </fieldset>
  );
}
