import * as THREE from "three";

let catalogReflectionTexture: THREE.DataTexture | undefined;

/** One local sky and ground reflection for catalog materials with a metalness map. */
export function applyCatalogReflections(
  material: THREE.MeshStandardMaterial,
  intensity = 1,
): void {
  if (!material.metalnessMap || material.metalness <= 0) {
    material.envMap = null;
    return;
  }
  if (!catalogReflectionTexture) {
    const width = 64;
    const height = 32;
    const pixels = new Uint8Array(width * height * 4);
    for (let row = 0; row < height; row++) {
      const elevation = row / (height - 1);
      for (let column = 0; column < width; column++) {
        const azimuth = (column / width) * Math.PI * 2;
        const sky = elevation ** 0.65;
        const skyHighlight =
          Math.max(0, Math.cos(azimuth - 0.65)) ** 3 *
          Math.sin(elevation * Math.PI) *
          24;
        const offset = (row * width + column) * 4;
        pixels[offset] = 62 + sky * 180 + skyHighlight;
        pixels[offset + 1] = 70 + sky * 176 + skyHighlight * 0.65;
        pixels[offset + 2] = 85 + sky * 163 + skyHighlight * 0.4;
        pixels[offset + 3] = 255;
      }
    }
    catalogReflectionTexture = new THREE.DataTexture(pixels, width, height);
    catalogReflectionTexture.mapping = THREE.EquirectangularReflectionMapping;
    catalogReflectionTexture.colorSpace = THREE.SRGBColorSpace;
    catalogReflectionTexture.minFilter = THREE.LinearFilter;
    catalogReflectionTexture.magFilter = THREE.LinearFilter;
    catalogReflectionTexture.needsUpdate = true;
  }
  material.envMap = catalogReflectionTexture;
  material.envMapIntensity = intensity;
}
