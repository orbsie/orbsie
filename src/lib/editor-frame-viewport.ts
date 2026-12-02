import type { WorldNavigationFrameViewport } from "./world-navigation";

type FrameRect = Readonly<{
  left: number;
  right: number;
  top: number;
  bottom: number;
}>;

type EditorFrameViewport = Readonly<{
  viewportAspect: number;
  frameViewport: WorldNavigationFrameViewport;
}>;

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

export function measureEditorFrameViewport(host: HTMLElement) {
  const canvas = (host.querySelector("canvas") ?? host).getBoundingClientRect();
  const editor = host.closest(".app.is-workspace:not(.is-public)");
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

  const overlays = Array.from(
    editor.querySelectorAll(
      ".chat-panel, .world-navigation-controls, .workspace-heading, .play-toolbar, .topbar > *",
    ),
  ).flatMap((element) => {
    const style = getComputedStyle(element);
    return style.visibility === "visible" && Number(style.opacity) > 0
      ? [element.getBoundingClientRect()]
      : [];
  });
  return editorFrameViewport(canvas, visible, overlays);
}
