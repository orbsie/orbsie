# Retrieval against the expanded catalog

The versioned local expansion raised the number of fixed roles with verified candidate geometry from **29 to 56 of 200**. With the original ranker (`344e0354`), top-five recall was **31 of 56 roles (55.4%)** using the frozen descriptions, or **32 of 56 (57.1%)** with the frozen role ID included. After two rounds of principled lexical ranker upgrades — culminating in v3 (`983b7db9`, adding non-subject modifier filtering, living-subject cube disambiguation, search-time morphological stemming including doubled-consonant `-ed`, max-not-sum alias scoring, role-phrase deduplication, contextual word-sense disambiguation for garden beds / fish schools / marine piers / architectural branches, subordinate unlock-clause downweighting, balanced multi-role allocation, heterogeneous facet diversity, and pack-flood damping) measured against the live **1,530-model** production `2026-12-14.catalog-quality-c3` snapshot (`0d236998…`) with the exact same frozen labels unchanged — top-five recall reached **54 of 56 (96.4%)** on **both** frozen descriptions and frozen role IDs (**passing the 95% retrieval gate**), with **26 of 27 (96.3%)** on newly answerable roles and **27 of 29 (93.1%)** on the original 29 labels. [Expanded labels](../tests/fixtures/catalog/quality-retrieval-expanded-labels-v1.json) · [Baseline ranker report](evidence/catalog-retrieval-expanded-20261214/report.json) · [v2 ranker report](evidence/catalog-retrieval-expanded-20261214/report-v2.json) · [v3 ranker report (96.4%)](evidence/catalog-retrieval-expanded-20261214/report-v3.json)

## Comparable results

The table below keeps the historical same-ranker baseline (`344e0354`), v2 (`083d3d05`), and v3 (`983b7db9`) on the exact frozen label files and zero provider calls. All 10 held-out prompts stayed outside both evaluation and labeling.

| Inventory, ranker, and judgments                                | Answerable roles | Top five from description | Top five with role ID |
| --------------------------------------------------------------- | ---------------: | ------------------------: | --------------------: |
| 665 baseline models, ranker `344e0354`, original IDs            |               29 |           22 / 29 (75.9%) |       21 / 29 (72.4%) |
| 1,528 staged models, ranker `344e0354`, same original IDs       |               29 |           20 / 29 (69.0%) |       20 / 29 (69.0%) |
| 1,528 staged models, ranker `344e0354`, expanded judgments      |               56 |           31 / 56 (55.4%) |       32 / 56 (57.1%) |
| 1,528 staged models, ranker `344e0354`, newly answerable subset |               27 |           10 / 27 (37.0%) |       11 / 27 (40.7%) |
| 1,530 prod c3 models, ranker `083d3d05`, same original IDs      |               29 |           27 / 29 (93.1%) |       27 / 29 (93.1%) |
| 1,530 prod c3 models, ranker `083d3d05`, expanded judgments     |               56 |           47 / 56 (83.9%) |       50 / 56 (89.3%) |
| 1,530 prod c3 models, ranker `083d3d05`, newly answerable subset|               27 |           19 / 27 (70.4%) |       22 / 27 (81.5%) |
| **1,530 prod c3 models, ranker `983b7db9`, same original IDs**  |               29 |       **27 / 29 (93.1%)** |   **27 / 29 (93.1%)** |
| **1,530 prod c3 models, ranker `983b7db9`, expanded judgments** |               56 |       **54 / 56 (96.4%)** |   **54 / 56 (96.4%)** |
| **1,530 prod c3 models, ranker `983b7db9`, newly answerable**   |               27 |       **26 / 27 (96.3%)** |   **26 / 27 (96.3%)** |

On the v3 ranker (`983b7db9`, 1,530 prod c3 models), per-journey expanded recall is:

| Journey     | Verified candidates / fixed roles | Description hits (v1 -> v3) | Role-ID hits (v1 -> v3) |
| ----------- | --------------------------------: | --------------------------: | ----------------------: |
| Games       |                           28 / 70 |                14 -> **27** |            14 -> **27** |
| Worlds      |                           25 / 70 |                16 -> **25** |            17 -> **25** |
| Hero models |                            3 / 60 |                 1 -> **2**  |             1 -> **2**  |

I labeled candidates from the retained manifests and review evidence before measuring their ranks. Each accepted role has one or more required component groups. At least one known acceptable ID from every required group must appear within the five results. In-scene scale, input behavior, physics, navigation and persistence still need independent proof. These are partial metadata judgments, so plausible alternatives outside the recorded groups can appear in the ranked results. The expanded ledger also includes 57 component-only, 34 unresolved, 21 runtime or capability gaps, and 32 original-only roles. The five gearbox roles now explicitly retain the creation prompt's original-geometry constraint. The historical labels and their scores remain available unchanged.

## Gaps shown by the rankings

- **Maze layout.** The straight and corner hedges are both staged. The description-only query offered walls and roads. The role-ID query added a Fantasy Town hedge and still missed the matched pair. Accept either coherent hedge kit only after labeling its straight and corner geometry explicitly.
- **Crystal collection and portal.** The new jewel and the station's open ring are verified candidates. The crystal query returned keys and coins. The portal query returned a stone ring alongside road exits and a robot arm. Exact head nouns and shape terms matter when the prompt also describes the objective.
- **Lantern courier.** The Forest archer has the verified right-arm attachment used in the deterministic storybook pilot. The query surfaced a different character and several hand tools. Tool search can use the separate verified attachment capability, which the text-only benchmark leaves at its default.
- **Fish school.** The description matched classroom furniture. Adding the role ID returned several fish IDs, including plausible alternatives outside the frozen accepted groups. This case needs fuller species and style labels to distinguish a real miss from an incomplete candidate list.
- **Terrain and rail.** Words such as `landing`, `route` and `finish` retrieve landmarks and roads regardless of the expected mesh. The low-poly railway pieces add straight and curved geometry, while a verified branching point remains unresolved. Keep the visual track segmentation and operable switching criteria distinct.

There were zero provider calls or network requests. This measures an offline, capability-enabled candidate index. End-to-end authoring still has its existing asset policy, runtime compatibility and tool budgets.

Some descriptions omit the scene context needed to infer their labels. “Four identifiable pickable pieces” leaves out the tidepool cleanup context and expected litter, and “two beds with visible water activity” leaves out the intended sprinkler. A contextual benchmark should pass the full frozen user prompt, the role, and applicable capability filters while keeping the labeled asset IDs private until scoring. Both frozen results above remain the lexical baselines for future comparisons.
