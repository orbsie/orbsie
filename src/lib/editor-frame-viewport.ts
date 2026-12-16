import {
  WORLD_NAVIGATION_FRAME_MARGIN,
  type WorldNavigationFrameViewport,
  type WorldNavigationScreenRect,
} from "./world-navigation";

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

export type EditorFrameLayout = Readonly<{
  viewport: EditorFrameViewport;
  /**
   * Framed content keeps out of every notice band. False when that would
   * cost more than NOTICE_BAND_MAX_COST, so passing notices would rest over
   * the world.
   */
  noticesClear: boolean;
}>;

const editorSelector = ".app.is-workspace:not(.is-public)";
// The camera slot sits inside the toolbar, except on narrow phones where it
// moves up into the heading's row.
const overlaySelector =
  ".chat-panel, .world-navigation-controls, .workspace-heading, .play-toolbar, .editor-camera-slot, .topbar > *";
/** In Play the game HUD (score, objectives, countdown) also covers the world. */
const playOverlaySelector = `${overlaySelector}, .game-hud-stack`;
/** A phone's touch controls: the root, and its stick pad and action button. */
const touchControlsSelector = "[data-touch-controller]";
const touchControlSelector = `${touchControlsSelector} > *`;

function intersect(a: FrameRect, b: FrameRect): FrameRect | null {
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.right, b.right);
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  return left < right && top < bottom ? { left, right, top, bottom } : null;
}

/**
 * Width over height of a typical framed world: a three-quarter view of a
 * plot with trees and buildings on it. The free rectangle that shows such a
 * world largest becomes the frame, so on a landscape phone the column
 * beside the sheet wins over a wide but very short band above it.
 */
const TYPICAL_CONTENT_ASPECT = 1.4;
/**
 * Most of a typical world's size that keeping it clear of notice bands may
 * cost. Smaller screens let passing notices overlap the world instead.
 */
const NOTICE_BAND_MAX_COST = 0.2;

/** Size at which a frame shows a typical world. */
function frameScore({ left, right, top, bottom }: FrameRect) {
  return Math.min((right - left) / TYPICAL_CONTENT_ASPECT, bottom - top);
}

/**
 * Shrink a candidate frame so framed content stays out of notice bands at
 * its top or bottom edge. Content keeps WORLD_NAVIGATION_FRAME_MARGIN of the
 * frame clear on each side, so only the part of a band beyond that margin
 * is given up. A band inside the candidate, away from both edges, rules the
 * candidate out.
 */
function clearOfNotices(
  candidate: FrameRect,
  notices: readonly FrameRect[],
): FrameRect | null {
  let frame = candidate;
  for (const notice of notices) {
    const band = intersect(notice, frame);
    if (!band) continue;
    const height = frame.bottom - frame.top;
    const reserve = Math.max(
      0,
      (band.bottom - band.top - WORLD_NAVIGATION_FRAME_MARGIN * height) /
        (1 - WORLD_NAVIGATION_FRAME_MARGIN),
    );
    if (band.bottom === frame.bottom)
      frame = { ...frame, bottom: frame.bottom - reserve };
    else if (band.top === frame.top)
      frame = { ...frame, top: frame.top + reserve };
    else return null;
    if (frame.bottom <= frame.top) return null;
  }
  return frame;
}

function largestFreeFrame(
  usable: FrameRect,
  blocked: readonly FrameRect[],
  notices: readonly FrameRect[],
): FrameRect | undefined {
  const xs = new Set([usable.left, usable.right]);
  const ys = new Set([usable.top, usable.bottom]);
  for (const { left, right, top, bottom } of blocked) {
    xs.add(left).add(right);
    ys.add(top).add(bottom);
  }
  // A maximal free rectangle has each side against the canvas or an overlay.
  // Prefer the one that fits the largest typical world, then the larger one.
  let best: FrameRect | undefined;
  let bestScore = 0;
  let bestArea = 0;
  for (const left of xs)
    for (const right of xs) {
      if (right <= left) continue;
      for (const top of ys)
        for (const bottom of ys) {
          if (bottom <= top) continue;
          const candidate = { left, right, top, bottom };
          if (blocked.some((overlay) => intersect(candidate, overlay)))
            continue;
          const frame = clearOfNotices(candidate, notices);
          if (!frame) continue;
          const score = frameScore(frame);
          const area = (frame.right - frame.left) * (frame.bottom - frame.top);
          if (score < bestScore || (score === bestScore && area <= bestArea))
            continue;
          best = frame;
          bestScore = score;
          bestArea = area;
        }
    }
  return best;
}

/**
 * The unobscured part of the canvas that framed content fills. `notices`
 * are bands where passing notices rest; content keeps out of them unless
 * that would cost more than NOTICE_BAND_MAX_COST of its size.
 */
export function editorFrameViewport(
  canvas: FrameRect,
  visible: FrameRect,
  overlays: readonly FrameRect[],
  notices: readonly FrameRect[] = [],
): EditorFrameViewport | null {
  return (
    editorFrameLayout(canvas, visible, overlays, notices)?.viewport ?? null
  );
}

/**
 * editorFrameViewport, and whether the framed content it gives keeps out of
 * the notice bands.
 */
export function editorFrameLayout(
  canvas: FrameRect,
  visible: FrameRect,
  overlays: readonly FrameRect[],
  notices: readonly FrameRect[] = [],
): EditorFrameLayout | null {
  const usable = intersect(canvas, visible);
  if (!usable) return null;
  const blocked = overlays.flatMap((overlay) => {
    const overlap = intersect(overlay, usable);
    return overlap ? [overlap] : [];
  });
  const clear = largestFreeFrame(usable, blocked, []);
  if (!clear) return null;
  const clearOfBands = notices.length
    ? largestFreeFrame(usable, blocked, notices)
    : undefined;
  const keepsBands =
    clearOfBands !== undefined &&
    frameScore(clearOfBands) >= (1 - NOTICE_BAND_MAX_COST) * frameScore(clear);
  const best = keepsBands ? clearOfBands : clear;
  // The clear frame may still keep out of the bands when its margin covers
  // them.
  const kept = keepsBands ? best : clearOfNotices(best, notices);
  const width = canvas.right - canvas.left;
  const height = canvas.bottom - canvas.top;
  const x = (edge: number) => (2 * (edge - canvas.left)) / width - 1;
  const y = (edge: number) => 1 - (2 * (edge - canvas.top)) / height;
  return {
    viewport: {
      viewportAspect: width / height,
      frameViewport: {
        left: x(best.left),
        right: x(best.right),
        top: y(best.top),
        bottom: y(best.bottom),
      },
    },
    noticesClear: kept?.top === best.top && kept.bottom === best.bottom,
  };
}

/**
 * Height in CSS pixels of the band where passing notices rest, as the CSS
 * that places them declares it on `element`.
 */
function noticeBand(element: Element, property: string): number {
  const height = Number.parseFloat(
    getComputedStyle(element).getPropertyValue(property),
  );
  return Number.isFinite(height) && height > 0 ? height : 0;
}

/**
 * Measure the unobscured canvas. `restingRect` may report where a moving
 * overlay will come to rest (such as the composer during the descent), so
 * the result does not depend on how far that move has progressed.
 *
 * Passing notices rest along the workspace's bottom edge
 * (`--workspace-notice-band` on the workspace) or, on phones, just above
 * the chat sheet (`--sheet-notice-band` on the sheet); framed content keeps
 * out of those bands.
 */
export function measureEditorFrameViewport(
  host: HTMLElement,
  restingRect?: (element: Element) => FrameRect | undefined,
): EditorFrameViewport | null {
  return measureEditorFrameLayout(host, restingRect)?.viewport ?? null;
}

/**
 * Mark the editor with `data-notice-band="over-world"` while framed content
 * at its current layout cannot keep out of the notice bands, so CSS rests
 * passing notices somewhere else. `clear` removes the mark.
 */
export function markEditorNoticeBand(host: HTMLElement, clear = false) {
  const editor = host.closest<HTMLElement>(editorSelector);
  if (!editor) return;
  const layout = clear ? null : measureEditorFrameLayout(host);
  const overWorld = layout !== null && !layout.noticesClear;
  if (overWorld === (editor.dataset.noticeBand === "over-world")) return;
  if (overWorld) editor.dataset.noticeBand = "over-world";
  else delete editor.dataset.noticeBand;
}

/**
 * measureEditorFrameViewport, and whether framed content keeps out of the
 * notice bands.
 */
function measureEditorFrameLayout(
  host: HTMLElement,
  restingRect?: (element: Element) => FrameRect | undefined,
  overlays: string = overlaySelector,
  covers?: (element: Element, shown: boolean) => boolean,
): EditorFrameLayout | null {
  const canvas = (host.querySelector("canvas") ?? host).getBoundingClientRect();
  const editor = host.closest(editorSelector);
  if (!editor) return editorFrameLayout(canvas, canvas, []);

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

  const notices: FrameRect[] = [];
  const workspaceBand = noticeBand(editor, "--workspace-notice-band");
  if (workspaceBand) {
    const { left, right, bottom } = editor.getBoundingClientRect();
    notices.push({ left, right, top: bottom - workspaceBand, bottom });
  }
  const blocked = Array.from(editor.querySelectorAll(overlays)).flatMap(
    (element) => {
      const style = getComputedStyle(element);
      const shown = style.visibility === "visible" && Number(style.opacity) > 0;
      if (!(covers ? covers(element, shown) : shown)) return [];
      const rect = restingRect?.(element) ?? element.getBoundingClientRect();
      if (!shown && !(rect.right > rect.left && rect.bottom > rect.top))
        return [];
      const sheetBand = element.matches(".chat-panel")
        ? noticeBand(element, "--sheet-notice-band")
        : 0;
      if (sheetBand)
        notices.push({
          left: rect.left,
          right: rect.right,
          top: rect.top - sheetBand,
          bottom: rect.top,
        });
      return [rect];
    },
  );
  return editorFrameLayout(canvas, visible, blocked, notices);
}

/**
 * The unobscured canvas in Play: measureEditorFrameViewport with the game
 * HUD counted as an overlay, so the play camera keeps the avatar and the
 * goals out from under it. An overlay shown once in the session (`seen`)
 * keeps covering while it stays laid out, even when it fades or is hidden:
 * the view then does not jump mid-game, as it would when a capture style
 * hides the chrome. Overlays that move, resize or leave the layout still
 * change the frame.
 */
export function measurePlayFrameViewport(
  host: HTMLElement,
  seen: WeakSet<Element> = new WeakSet(),
): EditorFrameViewport | null {
  const viewport = measureEditorFrameLayout(
    host,
    undefined,
    playOverlaySelector,
    (element, shown) => {
      if (shown) seen.add(element);
      return shown || seen.has(element);
    },
  )?.viewport;
  if (!viewport) return null;
  const controls = measurePlayControls(host);
  return controls.length
    ? { ...viewport, frameViewport: { ...viewport.frameViewport, controls } }
    : viewport;
}

/**
 * The touch controls over `host`'s canvas in its normalized device
 * coordinates: each laid-out stick pad and action button, in the editor or
 * the standalone player. They sit inside the play frame rather than
 * narrowing it; the play camera keeps the avatar out from under them.
 * Controls hidden for a moment (behind a start card) still count, and a
 * stick pad counts at its rest position, not where it follows the thumb.
 */
export function measurePlayControls(
  host: HTMLElement,
): WorldNavigationScreenRect[] {
  const canvas = (host.querySelector("canvas") ?? host).getBoundingClientRect();
  const width = canvas.right - canvas.left;
  const height = canvas.bottom - canvas.top;
  if (!(width > 0 && height > 0)) return [];
  const controls: WorldNavigationScreenRect[] = [];
  for (const element of host.ownerDocument.querySelectorAll<HTMLElement>(
    touchControlSelector,
  )) {
    const rect = element.getBoundingClientRect();
    if (!(rect.right > rect.left && rect.bottom > rect.top)) continue;
    const shiftX =
      Number.parseFloat(element.style.getPropertyValue("--touch-pad-x")) || 0;
    const shiftY =
      Number.parseFloat(element.style.getPropertyValue("--touch-pad-y")) || 0;
    const left = Math.max(canvas.left, rect.left - shiftX);
    const right = Math.min(canvas.right, rect.right - shiftX);
    const top = Math.max(canvas.top, rect.top - shiftY);
    const bottom = Math.min(canvas.bottom, rect.bottom - shiftY);
    if (!(right > left && bottom > top)) continue;
    controls.push({
      left: (2 * (left - canvas.left)) / width - 1,
      right: (2 * (right - canvas.left)) / width - 1,
      top: 1 - (2 * (top - canvas.top)) / height,
      bottom: 1 - (2 * (bottom - canvas.top)) / height,
    });
  }
  return controls;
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
  { play = false }: { play?: boolean } = {},
) {
  const overlays = play
    ? `${playOverlaySelector}, ${touchControlsSelector}`
    : overlaySelector;
  const geometrySelector = `${overlays}, canvas`;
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
        .querySelectorAll(overlays)
        .forEach((element) => elements.add(element));
    }
    // The standalone player's touch controls sit outside any editor.
    if (play)
      host.ownerDocument
        .querySelectorAll(touchControlsSelector)
        .forEach((element) => elements.add(element));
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
            (target instanceof Element && target.matches(overlays))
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
