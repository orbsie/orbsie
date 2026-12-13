import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { landingOrbArt } from "../src/lib/landing-orb-art";
import {
  orbLandmarkGeometry,
  orbLandmarkMatrix,
} from "../src/lib/landing-orb-geometry";
import {
  applyLandingOrbCamera,
  ORB_LANDING_FOV,
} from "../src/lib/landing-orb-presentation";
import { LANDING_ORB_THEMES } from "../src/lib/landing-orb-themes";

describe("landing orb mobile composition", () => {
  it.each(LANDING_ORB_THEMES)(
    "keeps $name's main silhouette legible and above the composer",
    (theme) => {
      const width = 390;
      const height = 844;
      const camera = new PerspectiveCamera(
        ORB_LANDING_FOV,
        width / height,
        0.1,
        100,
      );
      applyLandingOrbCamera(
        camera,
        width,
        height,
        theme.id === "ringed-gas-giant",
        0,
        {
          position: [0, 6, 12],
          target: [0, 0, 0],
        },
      );
      const art = landingOrbArt(theme)!;
      const primary = art.landmarks[0];
      const geometry = orbLandmarkGeometry(primary.shape, false, true);
      try {
        const matrix = orbLandmarkMatrix(primary, theme, art);
        const vertices = geometry.getAttribute("position");
        const point = new Vector3();
        const bounds = {
          left: Infinity,
          right: -Infinity,
          top: Infinity,
          bottom: -Infinity,
        };
        for (let index = 0; index < vertices.count; index++) {
          point
            .fromBufferAttribute(vertices, index)
            .applyMatrix4(matrix)
            .project(camera);
          const x = ((point.x + 1) * width) / 2;
          const y = ((1 - point.y) * height) / 2;
          bounds.left = Math.min(bounds.left, x);
          bounds.right = Math.max(bounds.right, x);
          bounds.top = Math.min(bounds.top, y);
          bounds.bottom = Math.max(bounds.bottom, y);
        }
        // Projected geometry is a deterministic preflight. Browser captures must
        // still confirm depth occlusion, contrast and the real composer boundary.
        expect(
          Math.max(bounds.right - bounds.left, bounds.bottom - bounds.top),
        ).toBeGreaterThanOrEqual(40);
        expect(bounds.left).toBeGreaterThanOrEqual(8);
        expect(bounds.right).toBeLessThanOrEqual(width - 8);
        expect(bounds.top).toBeGreaterThanOrEqual(56);
        expect(bounds.bottom).toBeLessThan(height * 0.7);
      } finally {
        geometry.dispose();
      }
    },
  );
});
