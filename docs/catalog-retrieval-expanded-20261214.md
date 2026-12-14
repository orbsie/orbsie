# Retrieval against the expanded catalog

The versioned local expansion raised the number of fixed roles with verified candidate geometry from **29 to 56 of 200**. The measured ranker put the labeled components in its top five for **31 of 56 roles** using the frozen descriptions, or **32 of 56** with the frozen role ID included. The newly answerable roles contributed **10 of 27** and **11 of 27** hits respectively. The proposed 95% gate remains open. [Expanded labels](../tests/fixtures/catalog/quality-retrieval-expanded-labels-v1.json) · [Complete score and ranked IDs](evidence/catalog-retrieval-expanded-20261214/report.json)

## Comparable results

I ran the same repository index against the pinned 665-model production baseline and the exact 1,528-model local selection from [the fourth-wave audit](catalog-wave-four-visual-review-20261214.md). The report records the index blob, both snapshots, both label hashes, and every returned ID. The primary query is the frozen role description. The diagnostic prepends the frozen role ID with hyphens changed to spaces. Both request five results and use the same query text across snapshots. All 10 held-out prompts stayed outside both evaluation and labeling.

| Inventory and judgments                 | Answerable roles | Top five from description | Top five with role ID |
| --------------------------------------- | ---------------: | ------------------------: | --------------------: |
| 665 baseline models, original IDs       |               29 |           22 / 29 (75.9%) |       21 / 29 (72.4%) |
| 1,528 staged models, same original IDs  |               29 |           20 / 29 (69.0%) |       20 / 29 (69.0%) |
| 1,528 staged models, expanded judgments |               56 |           31 / 56 (55.4%) |       32 / 56 (57.1%) |
| Newly answerable subset                 |               27 |           10 / 27 (37.0%) |       11 / 27 (40.7%) |

The same-ranker baseline above keeps inventory effects separate from the [historical baseline run](catalog-retrieval-baseline-20261214.md). On the exact same 29 original labels, the larger inventory lost two primary hits and one role-ID hit. Across all 200 roles, the expanded judgments yielded 31 and 32 verified hits. The greater number of supported roles coexists with weaker ranking on the unchanged subset.

| Journey     | Verified candidates / fixed roles | Description hits | Role-ID hits |
| ----------- | --------------------------------: | ---------------: | -----------: |
| Games       |                           28 / 70 |               14 |           14 |
| Worlds      |                           25 / 70 |               16 |           17 |
| Hero models |                            3 / 60 |                1 |            1 |

I labeled candidates from the retained manifests and review evidence before measuring their ranks. Each accepted role has one or more required component groups. At least one known acceptable ID from every required group must appear within the five results. In-scene scale, input behavior, physics, navigation and persistence still need independent proof. These are partial metadata judgments, so plausible alternatives outside the recorded groups can appear in the ranked results. The expanded ledger also includes 57 component-only, 34 unresolved, 21 runtime or capability gaps, and 32 original-only roles. The five gearbox roles now explicitly retain the creation prompt's original-geometry constraint. The historical labels and their scores remain available unchanged.

## Gaps shown by the rankings

- **Maze layout.** The straight and corner hedges are both staged. The description-only query offered walls and roads. The role-ID query added a Fantasy Town hedge and still missed the matched pair. Accept either coherent hedge kit only after labeling its straight and corner geometry explicitly.
- **Crystal collection and portal.** The new jewel and the station's open ring are verified candidates. The crystal query returned keys and coins. The portal query returned a stone ring alongside road exits and a robot arm. Exact head nouns and shape terms matter when the prompt also describes the objective.
- **Lantern courier.** The Forest archer has the verified right-arm attachment used in the deterministic storybook pilot. The query surfaced a different character and several hand tools. Tool search can use the separate verified attachment capability, which the text-only benchmark leaves at its default.
- **Fish school.** The description matched classroom furniture. Adding the role ID returned several fish IDs, including plausible alternatives outside the frozen accepted groups. This case needs fuller species and style labels to distinguish a real miss from an incomplete candidate list.
- **Terrain and rail.** Words such as `landing`, `route` and `finish` retrieve landmarks and roads regardless of the expected mesh. The low-poly railway pieces add straight and curved geometry, while a verified branching point remains unresolved. Keep the visual track segmentation and operable switching criteria distinct.

There were zero provider calls or network requests. This measures an offline, capability-enabled candidate index. End-to-end authoring still has its existing asset policy, runtime compatibility and tool budgets.

Some descriptions omit the scene context needed to infer their labels. “Four identifiable pickable pieces” leaves out the tidepool cleanup context and expected litter, and “two beds with visible water activity” leaves out the intended sprinkler. A contextual benchmark should pass the full frozen user prompt, the role, and applicable capability filters while keeping the labeled asset IDs private until scoring. Both frozen results above remain the lexical baselines for future comparisons.
