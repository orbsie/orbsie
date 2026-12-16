"use client";

import { useEffect, useState, type RefObject } from "react";

/** Text of a chat line without its buttons or icons, on one line. */
export function chatLineText(line: Element): string {
  const walker = line.ownerDocument.createTreeWalker(
    line,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) =>
        node.parentElement?.closest(
          "button, [aria-hidden='true'], .assistant-icon",
        )
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    },
  );
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    text += ` ${node.nodeValue ?? ""}`;
  return text.replace(/\s+/g, " ").trim();
}

/** The newest line the conversation log shows, or "". */
export function latestChatLine(log: Element): string {
  const lines = log.querySelectorAll(".message");
  for (let index = lines.length - 1; index >= 0; index--) {
    const text = chatLineText(lines[index]);
    if (text) return text;
  }
  return "";
}

/**
 * The collapsed chat sheet's one line: the newest message, never a clipped
 * older one scrolled under the handle. It reads what the log renders, so it
 * follows streamed updates without rendering the shell. Screen readers hear
 * updates from the shell's status region, so the line is hidden from them.
 */
export function SheetPeek({
  chat,
  active,
}: {
  chat: RefObject<HTMLElement | null>;
  active: boolean;
}) {
  const [line, setLine] = useState("");
  useEffect(() => {
    const log = chat.current;
    if (!active || !log) return;
    let frame = window.requestAnimationFrame(function read() {
      setLine(latestChatLine(log));
    });
    const observer = new MutationObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => setLine(latestChatLine(log)));
    });
    observer.observe(log, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [chat, active]);
  if (!active || !line) return null;
  return (
    <span className="sheet-peek" aria-hidden="true">
      {line}
    </span>
  );
}
