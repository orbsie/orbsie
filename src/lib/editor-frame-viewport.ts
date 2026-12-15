import type { WorldNavigationFrameViewport } from "./world-navigation";

type FrameRect = Readonly<{
  left: number;
  right: number;
  top: number;
  bottom: number;
}>;

export type EditorFrameViewport = Readonly<{
  viewportAspect: number;
  frameViewport: WorldNavigationFrameViewport;
}>;

const editorSelector = ".app.is-workspace:not(.is-public)";
// The camera slot sits inside the toolbar, except on narrow phones where it
// moves up into the heading's row.
const overlaySelector =
  ".chat-panel, .world-navigation-controls, .workspace-heading, .play-toolbar, .editor-camera-slot, .topbar > *";
const geometrySelector = `${overlaySelector}, canvas`;

function intersect(a: FrameRect, b: FrameRect): FrameRect | null {
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.right, b.right);
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  return left < right && top < bottom ? { left, right, top, bottom } : null;
}

export function editorFrameViewport(
  canvas: FrameRect,
  visible: FrameRect,
  overlays: readonly FrameRect[],
): EditorFrameViewport | null {
  const usable = intersect(canvas, visible);
  if (!usable) return null;
  const blocked = overlays.flatMap((overlay) => {
    const overlap = intersect(overlay, usable);
    return overlap ? [overlap] : [];
  });
  const xs = new Set([usable.left, usable.right]);
  const ys = new Set([usable.top, usable.bottom]);
  for (const { left, right, top, bottom } of blocked) {
    xs.add(left).add(right);
    ys.add(top).add(bottom);
  }
  // A maximal free rectangle has each side against the canvas or an overlay.
  let best: FrameRect | undefined;
  let bestArea = 0;
  for (const left of xs)
    for (const right of xs) {
      if (right <= left) continue;
      for (const top of ys)
        for (const bottom of ys) {
          const area = (right - left) * (bottom - top);
          if (area <= bestArea) continue;
          const candidate = { left, right, top, bottom };
          if (blocked.some((overlay) => intersect(candidate, overlay)))
            continue;
          best = candidate;
          bestArea = area;
        }
    }
  if (!best) return null;
  const width = canvas.right - canvas.left;
  const height = canvas.bottom - canvas.top;
  const x = (edge: number) => (2 * (edge - canvas.left)) / width - 1;
  const y = (edge: number) => 1 - (2 * (edge - canvas.top)) / height;
  return {
    viewportAspect: width / height,
    frameViewport: {
      left: x(best.left),
      right: x(best.right),
      top: y(best.top),
      bottom: y(best.bottom),
    },
  };
}

/**
 * Measure the unobscured canvas. `restingRect` may report where a moving
 * overlay will come to rest (such as the composer during the descent), so
 * the result does not depend on how far that move has progressed.
 */
export function measureEditorFrameViewport(
  host: HTMLElement,
  restingRect?: (element: Element) => FrameRect | undefined,
) {
  const canvas = (host.querySelector("canvas") ?? host).getBoundingClientRect();
  const editor = host.closest(editorSelector);
  if (!editor) return editorFrameViewport(canvas, canvas, []);

  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const visible = intersect(editor.getBoundingClientRect(), {
    left,
    top,
    right: left + (viewport?.width ?? document.documentElement.clientWidth),
    bottom: top + (viewport?.height ?? document.documentElement.clientHeight),
  });
  if (!visible) return null;

  const overlays = Array.from(editor.querySelectorAll(overlaySelector)).flatMap(
    (element) => {
      const style = getComputedStyle(element);
      return style.visibility === "visible" && Number(style.opacity) > 0
        ? [restingRect?.(element) ?? element.getBoundingClientRect()]
        : [];
    },
  );
  return editorFrameViewport(canvas, visible, overlays);
}

export function sameEditorFrameViewport(
  a: EditorFrameViewport,
  b: EditorFrameViewport,
): boolean {
  const rect = a.frameViewport;
  const other = b.frameViewport;
  return (
    a.viewportAspect === b.viewportAspect &&
    rect.left === other.left &&
    rect.right === other.right &&
    rect.top === other.top &&
    rect.bottom === other.bottom
  );
}

export function observeEditorFrameViewport(
  host: HTMLElement,
  onChange: () => void,
) {
  const editor = host.closest(editorSelector);
  const viewport = window.visualViewport;
  const observed = new Set<Element>();
  const pointers = new Set<number>();
  const listeners = new AbortController();
  const { signal } = listeners;
  let request = 0;
  let elementsChanged = true;
  let deferred = false;

  function schedule() {
    if (request) return;
    request = requestAnimationFrame(() => {
      request = 0;
      if (elementsChanged) {
        elementsChanged = false;
        observeCurrentElements();
      }
      if (pointers.size > 0) {
        deferred = true;
        return;
      }
      // A transform moves the visual box without resizing it. Wait for the
      // transition to settle instead of refitting at each intermediate box.
      for (const element of observed) {
        if (
          element
            .getAnimations?.()
            .some(
              (animation) =>
                "transitionProperty" in animation &&
                (animation.pending || animation.playState === "running"),
            )
        )
          return;
      }
      deferred = false;
      onChange();
    });
  }

  const resize =
    typeof ResizeObserver === "undefined"
      ? undefined
      : new ResizeObserver(schedule);
  function observeCurrentElements() {
    const elements = new Set<Element>([host]);
    const canvas = host.querySelector("canvas");
    if (canvas) elements.add(canvas);
    if (editor) {
      elements.add(editor);
      editor
        .querySelectorAll(overlaySelector)
        .forEach((element) => elements.add(element));
    }
    for (const element of observed) {
      if (elements.has(element)) continue;
      resize?.unobserve(element);
      observed.delete(element);
    }
    for (const element of elements) {
      if (observed.has(element)) continue;
      resize?.observe(element, { box: "border-box" });
      observed.add(element);
    }
  }

  const affectsGeometry = (target: EventTarget | null) =>
    target instanceof Element &&
    [...observed].some((element) => target.contains(element));
  const mutations = new MutationObserver((records) => {
    if (
      records.some(({ type, target, addedNodes, removedNodes }) =>
        type === "attributes"
          ? affectsGeometry(target) ||
            (target instanceof Element && target.matches(overlaySelector))
          : [...removedNodes].some(affectsGeometry) ||
            [...addedNodes].some(
              (node) =>
                node instanceof Element &&
                (node.matches(geometrySelector) ||
                  node.querySelector(geometrySelector)),
            ),
      )
    ) {
      elementsChanged = true;
      schedule();
    }
  });
  const layoutRoot = editor ?? host;
  mutations.observe(layoutRoot, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden"],
  });
  const transitionFinished = (event: Event) => {
    if (affectsGeometry(event.target)) schedule();
  };
  const pointerDown = (event: PointerEvent) => {
    if (event.target instanceof HTMLCanvasElement)
      pointers.add(event.pointerId);
  };
  const pointerEnd = (event: PointerEvent) => {
    if (pointers.delete(event.pointerId) && deferred && !pointers.size)
      schedule();
  };
  const clearPointers = () => {
    pointers.clear();
    if (deferred) schedule();
  };

  schedule();
  layoutRoot.addEventListener("transitionend", transitionFinished, { signal });
  layoutRoot.addEventListener("transitioncancel", transitionFinished, {
    signal,
  });
  host.addEventListener("pointerdown", pointerDown, { capture: true, signal });
  window.addEventListener("pointerup", pointerEnd, { capture: true, signal });
  window.addEventListener("pointercancel", pointerEnd, {
    capture: true,
    signal,
  });
  window.addEventListener("blur", clearPointers, { signal });
  window.addEventListener("resize", schedule, { signal });
  viewport?.addEventListener("resize", schedule, { signal });
  viewport?.addEventListener("scroll", schedule, { signal });
  return () => {
    cancelAnimationFrame(request);
    resize?.disconnect();
    mutations.disconnect();
    listeners.abort();
  };
}
