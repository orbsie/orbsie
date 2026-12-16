import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  PORTAL_DISC_RADIUS,
  PORTAL_SWIRL_LOCKED_GLOW,
  PORTAL_SWIRL_TIME_WRAP_SECONDS,
  createPortalSwirlMaterial,
  portalSwirlGeometry,
  portalSwirlGlow,
  setPortalSwirlOpenness,
} from "../src/components/portal-swirl";

/** Statements, blocks and calls in GLSL source are balanced. */
function balanced(source: string) {
  const pairs: Record<string, string> = { ")": "(", "}": "{", "]": "[" };
  const open: string[] = [];
  for (const char of source.replace(/#include <[^>]+>/g, "")) {
    if ("({[".includes(char)) open.push(char);
    else if (char in pairs && open.pop() !== pairs[char]) return false;
  }
  return open.length === 0;
}

describe("portal swirl glow", () => {
  it("glows fully outside Play and for portals no gate judges", () => {
    expect(portalSwirlGlow("unjudged", false)).toBe(1);
    expect(portalSwirlGlow("unjudged", true)).toBe(1);
  });

  it("dims a locked gate's portal to 35% in Play and brightens it as it opens", () => {
    setPortalSwirlOpenness("gate", 0);
    expect(portalSwirlGlow("gate", true)).toBe(PORTAL_SWIRL_LOCKED_GLOW);
    expect(PORTAL_SWIRL_LOCKED_GLOW).toBe(0.35);
    // Outside Play the editor always shows the full swirl.
    expect(portalSwirlGlow("gate", false)).toBe(1);
    setPortalSwirlOpenness("gate", 0.5);
    expect(portalSwirlGlow("gate", true)).toBeCloseTo(0.675, 10);
    setPortalSwirlOpenness("gate", 1);
    expect(portalSwirlGlow("gate", true)).toBe(1);
    // Openness outside 0..1 is clamped.
    setPortalSwirlOpenness("gate", -2);
    expect(portalSwirlGlow("gate", true)).toBe(PORTAL_SWIRL_LOCKED_GLOW);
    setPortalSwirlOpenness("gate", 3);
    expect(portalSwirlGlow("gate", true)).toBe(1);
  });

  it("restores full glow when the gate stops judging the portal", () => {
    setPortalSwirlOpenness("gate", 0);
    setPortalSwirlOpenness("other", 0);
    setPortalSwirlOpenness("gate");
    expect(portalSwirlGlow("gate", true)).toBe(1);
    expect(portalSwirlGlow("other", true)).toBe(PORTAL_SWIRL_LOCKED_GLOW);
    setPortalSwirlOpenness("other");
  });
});

describe("portal swirl surface", () => {
  it("is one shared 64-triangle disc in one transparent draw", () => {
    const geometry = portalSwirlGeometry();
    expect(portalSwirlGeometry()).toBe(geometry);
    expect(geometry.index!.count / 3).toBe(64);
    expect(geometry.parameters.radius).toBe(PORTAL_DISC_RADIUS);
    const material = createPortalSwirlMaterial();
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.side).toBe(THREE.DoubleSide);
    expect(material.customProgramCacheKey()).toBe("orbsie-portal-swirl-v1");
  });

  it("is well-formed GLSL that avoids undefined atan and pow cases", () => {
    const material = createPortalSwirlMaterial();
    for (const source of [material.vertexShader, material.fragmentShader])
      expect(balanced(source)).toBe(true);
    const fragment = material.fragmentShader;
    for (const uniform of Object.keys(material.uniforms))
      expect(fragment).toMatch(new RegExp(`uniform \\w+ [\\w,]*\\b${uniform}\\b`));
    // atan(0, 0) at the disc's centre vertex is undefined; so is pow() of a
    // negative base, which the ring's falloff used to take.
    expect(fragment).toContain("atan(p.y,p.x+1e-5)");
    expect(fragment).not.toContain("pow(");
    expect(fragment).toContain("#include <colorspace_fragment>");
  });

  it("wraps shader time where the twist and the drift complete whole turns", () => {
    const turns = (rate: number) =>
      (PORTAL_SWIRL_TIME_WRAP_SECONDS * rate) / (2 * Math.PI);
    expect(turns(1.1)).toBeCloseTo(Math.round(turns(1.1)), 9);
    expect(turns(0.2)).toBeCloseTo(Math.round(turns(0.2)), 9);
    // Small enough for mediump: well under the earlier hour.
    expect(PORTAL_SWIRL_TIME_WRAP_SECONDS).toBeLessThan(700);
  });
});
