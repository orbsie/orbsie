# Retrieval against the expanded catalog

The versioned local expansion raised the number of fixed roles with verified candidate geometry from **29 to 56 of 200**. With the original ranker (`344e0354`), top-five recall was **31 of 56 roles** using the frozen descriptions, or **32 of 56** with the frozen role ID included. After the lexical ranker upgrade (`083d3d05`, adding non-subject modifier filtering, living-subject cube disambiguation, search-time morphological stemming, directional query expansions, and multi-role token coverage) measured against the live **1,530-model** production `2026-12-14.catalog-quality-c3` snapshot (`0d236998…`) with the exact same frozen labels unchanged, top-five recall rose to **47 of 56 (83.9%)** from descriptions and **50 of 56 (89.3%)** with role IDs, while original-label recall rose from **20/29 (69.0%)** to **27/29 (93.1%)**. The proposed 95% gate remains open. [Expanded labels](../tests/fixtures/catalog/quality-retrieval-expanded-labels-v1.json) · [Baseline ranker report](evidence/catalog-retrieval-expanded-20261214/report.json) · [Updated v2 ranker report](evidence/catalog-retrieval-expanded-20261214/report-v2.json)

## Comparable results

The table below keeps the historical same-ranker baseline (`344e0354`) alongside the updated v2 ranker (`083d3d05`) on the exact frozen label files and zero provider calls. All 10 held-out prompts stayed outside both evaluation and labeling.

| Inventory, ranker, and judgments                                | Answerable roles | Top five from description | Top five with role ID |
| --------------------------------------------------------------- | ---------------: | ------------------------: | --------------------: |
| 665 baseline models, ranker `344e0354`, original IDs            |               29 |           22 / 29 (75.9%) |       21 / 29 (72.4%) |
| 1,528 staged models, ranker `344e0354`, same original IDs       |               29 |           20 / 29 (69.0%) |       20 / 29 (69.0%) |
| 1,528 staged models, ranker `344e0354`, expanded judgments      |               56 |           31 / 56 (55.4%) |       32 / 56 (57.1%) |
| 1,528 staged models, ranker `344e0354`, newly answerable subset |               27 |           10 / 27 (37.0%) |       11 / 27 (40.7%) |
| 1,530 prod c3 models, ranker `083d3d05`, same original IDs      |               29 |           27 / 29 (93.1%) |       27 / 29 (93.1%) |
| 1,530 prod c3 models, ranker `083d3d05`, expanded judgments     |               56 |           47 / 56 (83.9%) |       50 / 56 (89.3%) |
| 1,530 prod c3 models, ranker `083d3d05`, newly answerable subset|               27 |           19 / 27 (70.4%) |       22 / 27 (81.5%) |

On the updated v2 ranker (`083d3d05`, 1,530 prod c3 models), per-journey expanded recall is:

| Journey     | Verified candidates / fixed roles | Description hits (v1 -> v2) | Role-ID hits (v1 -> v2) |
| ----------- | --------------------------------: | --------------------------: | ----------------------: |
| Games       |                           28 / 70 |                  14 -> **22** |            14 -> **24** |
| Worlds      |                           25 / 70 |                  16 -> **22** |            17 -> **23** |
| Hero models |                            3 / 60 |                   1 -> **3**  |             1 -> **3**  |

I labeled candidates from the retained manifests and review evidence before measuring their ranks. Each accepted role has one or more required component groups. At least one known acceptable ID from every required group must appear within the five results. In-scene scale, input behavior, physics, navigation and persistence still need independent proof. These are partial metadata judgments, so plausible alternatives outside the recorded groups can appear in the ranked results. The expanded ledger also includes 57 component-only, 34 unresolved, 21 runtime or capability gaps, and 32 original-only roles. The five gearbox roles now explicitly retain the creation prompt's original-geometry constraint. The historical labels and their scores remain available unchanged.

## Gaps shown by the rankings

- **Maze layout.** The straight and corner hedges are both staged. The description-only query offered walls and roads. The role-ID query added a Fantasy Town hedge and still missed the matched pair. Accept either coherent hedge kit only after labeling its straight and corner geometry explicitly.
- **Crystal collection and portal.** The new jewel and the station's open ring are verified candidates. The crystal query returned keys and coins. The portal query returned a stone ring alongside road exits and a robot arm. Exact head nouns and shape terms matter when the prompt also describes the objective.
- **Lantern courier.** The Forest archer has the verified right-arm attachment used in the deterministic storybook pilot. The query surfaced a different character and several hand tools. Tool search can use the separate verified attachment capability, which the text-only benchmark leaves at its default.
- **Fish school.** The description matched classroom furniture. Adding the role ID returned several fish IDs, including plausible alternatives outside the frozen accepted groups. This case needs fuller species and style labels to distinguish a real miss from an incomplete candidate list.
- **Terrain and rail.** Words such as `landing`, `route` and `finish` retrieve landmarks and roads regardless of the expected mesh. The low-poly railway pieces add straight and curved geometry, while a verified branching point remains unresolved. Keep the visual track segmentation and operable switching criteria distinct.

There were zero provider calls or network requests. This measures an offline, capability-enabled candidate index. End-to-end authoring still has its existing asset policy, runtime compatibility and tool budgets.

Some descriptions omit the scene context needed to infer their labels. “Four identifiable pickable pieces” leaves out the tidepool cleanup context and expected litter, and “two beds with visible water activity” leaves out the intended sprinkler. A contextual benchmark should pass the full frozen user prompt, the role, and applicable capability filters while keeping the labeled asset IDs private until scoring. Both frozen results above remain the lexical baselines for future comparisons.
