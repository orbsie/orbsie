# Integrated authoring acceptance — December 13, 2026

These are deterministic provider fixtures running the actual editor, browser workers, game runtime and independent player. No live model quality is established by these tests.

- [Four game families](games.json): platformer, key/door puzzle, health-based survival and inventory-based management. Each executes real input, a win and loss path, reset and a second win in both the editor and downloaded player. Counterfactual checks reject no-input wins and wrong-order progress. The final browser run used Canvas2D; WebGL baseline coverage is recorded separately.
- [Editable model](model/report.json): a browser Manifold radial-array recipe changes six instances to eight and 150° to 240° without replacing its source part. Invalid overlap is rejected, and Undo/Redo, reload, ZIP and independent rendering preserve the accepted bake. [Independent GLB inspection](model/independent-inspection.json) found eight components, 96 triangles and a 0.574 m minimum bounding-box clearance. The plain elevated blocks prove edit/geometry parity, not realistic instrument craftsmanship.
- [Scoped follow-ups](../scoped-followups-20261213/README.md): ten sequential edits and four target/rollback probes, with baseline comparison and inspected screenshots.

The optimized browser candidate was built from `38e9030d` plus integration changes, Next.js build `uN_1_cbQuaZQRjplc2nDy`. Later source fixes and final-release checks are recorded in the implementation status; these results are not silently relabeled as evidence for another build.
