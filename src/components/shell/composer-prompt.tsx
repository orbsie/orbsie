"use client";

import {
  useEffect,
  useLayoutEffect,
  type ReactNode,
  type RefObject,
} from "react";
import { Mic, MicOff, Square } from "lucide-react";
import { useDictation } from "@/lib/use-dictation";
import { usePromptSelector, type PromptStore } from "./prompt-store";

const wholePrompt = (prompt: string) => prompt;

/**
 * The prompt field, its catalog reference status and the composer's bottom
 * row. Typing re-renders only this section; everything the shell builds is
 * passed in as elements or as render functions of the current draft.
 */
export function ComposerPrompt({
  store,
  textareaRef,
  cancelDictation,
  onDictationError,
  placeholder,
  rows,
  onSubmitShortcut,
  referenceStatus,
  leading,
  tools,
  actions,
  focusOnFinePointer = false,
}: {
  store: PromptStore;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  /** Set to this composer's dictation cancel, so the shell can stop it. */
  cancelDictation: RefObject<() => void>;
  onDictationError: (message: string) => void;
  placeholder: string;
  rows: number;
  onSubmitShortcut: () => void;
  /** The catalog draft status shown under the field for this draft. */
  referenceStatus: (prompt: string) => string | undefined;
  /** The provider or model quality control. */
  leading: ReactNode;
  /** Controls before dictation that do not depend on the draft. */
  tools: ReactNode;
  /** The submit, queue and stop controls for this draft. */
  actions: (prompt: string) => ReactNode;
  /**
   * Take focus when this becomes true on a mouse or trackpad, unless
   * something else has it. Touch screens keep their keyboard closed.
   */
  focusOnFinePointer?: boolean;
}) {
  const prompt = usePromptSelector(store, wholePrompt);
  const dictation = useDictation(prompt, store.set, onDictationError);
  const cancel = dictation.cancel;
  useLayoutEffect(() => {
    cancelDictation.current = cancel;
    return () => {
      if (cancelDictation.current === cancel)
        cancelDictation.current = () => undefined;
    };
  }, [cancel, cancelDictation]);
  useEffect(() => {
    const field = textareaRef.current;
    if (!focusOnFinePointer || !field) return;
    if (!window.matchMedia?.("(pointer: fine)").matches) return;
    const active = field.ownerDocument.activeElement;
    if (active && active !== field.ownerDocument.body) return;
    field.focus({ preventScroll: true });
  }, [focusOnFinePointer, textareaRef]);
  const status = referenceStatus(prompt);
  return (
    <>
      <textarea
        ref={textareaRef}
        id="prompt"
        value={prompt}
        onChange={(e) => {
          dictation.cancel();
          store.set(e.target.value);
        }}
        placeholder={placeholder}
        rows={rows}
        maxLength={4000}
        onKeyDown={(e) => {
          // Some browsers report the IME's confirming Enter as 229.
          if (
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing &&
            e.nativeEvent.keyCode !== 229
          ) {
            e.preventDefault();
            onSubmitShortcut();
          }
        }}
      />
      {status && (
        <p className="composer-reference-status" role="status">
          {status}
        </p>
      )}
      <div className="composer-bottom">
        {leading}
        <div className="composer-actions">
          {tools}
          {dictation.listening && (
            <span className="dictation-status" role="status">
              Listening…
            </span>
          )}
          <button
            type="button"
            className={`dictation-button ${dictation.listening ? "is-listening" : ""}`}
            aria-label={
              dictation.listening ? "Stop dictation" : "Dictate prompt"
            }
            aria-pressed={dictation.listening}
            title={
              dictation.supported === false
                ? "Speech input unavailable in this browser"
                : "Dictate using your browser’s speech service"
            }
            onClick={dictation.toggle}
          >
            {dictation.listening ? (
              <Square size={16} fill="currentColor" />
            ) : dictation.supported === false ? (
              <MicOff size={18} />
            ) : (
              <Mic size={18} />
            )}
          </button>
          {actions(prompt)}
        </div>
      </div>
    </>
  );
}
