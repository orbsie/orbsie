# Landing orb browser acceptance

The all-theme gallery verifier checks unique theme IDs, selected-theme asset responses and composer controls. The presentation verifier targets the smaller viewports and renderer state changes. Point both scripts to the same optimized candidate and use new output directories for each run.

```bash
TEST_URL=http://127.0.0.1:3147 \
  ORBSIE_LANDING_ART_VERSION=v11 ORBSIE_LANDING_DETAIL=1 \
  ORBSIE_LANDING_FULL_MATRIX=1 ORBSIE_LANDING_GPU=native \
  node scripts/verify-landing-orb-themes.mjs /tmp/orbsie-orb-gallery

TEST_URL=http://127.0.0.1:3147 \
  ORBSIE_LANDING_ART_VERSION=v11 ORBSIE_LANDING_GPU=native \
  ORBSIE_APP_SOURCE_COMMIT="$(git rev-parse HEAD)" \
  node scripts/verify-landing-orb-presentation.mjs /tmp/orbsie-orb-presentation
```

The gallery uses reduced motion and covers the ten themes at 1080 × 760 and 390 × 844, including forced Canvas2D at 390 × 844. Presentation adds 1440 × 900, 320 × 568 and 568 × 320 samples. The ringed world gets 0, 3 and 8 second captures relative to the first fully loaded observation, live preference changes in WebGL and Canvas2D, and an actual WebGL context loss. The Neon fallback sample deliberately serves a 404 surface map and verifies keyboard typing and selection. The geode returns from a locally seeded workspace five times. The Fern case forces a context loss while the composer is in flight during a saved-world descent, then checks workspace access and return in Canvas2D.

The presentation JSON includes composer and canvas dimensions, observed tier changes, core WebGL draw submissions, encoded art bytes, decoded image dimensions, FCP and the first observed WebGL draw. The cycle report includes post-GC heap and DOM counters, retained art image nodes and WebGL object counts. Its plateau assertions compare cycle five with cycle three. The browser-route guard blocks generation, other HTTP writes and external requests. The saved fixture uses local browser storage. Request routing disables Chromium's HTTP cache.

Use the CSS-scale screenshots to measure the visible hero against the 40 px target and inspect ring ends, composer clearance and tiny-phone silhouettes. Chromium phone rows emulate a touch viewport on the reported desktop GPU. The matched cold/warm baseline, physical-phone performance and blind reviewer gates require separate evidence.
