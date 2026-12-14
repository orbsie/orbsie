# Catalog role retrieval baseline

The production ranker returned a qualifying top-five result for **20 of 29 roles with verified candidate IDs** using the frozen role descriptions. The full set contains 200 roles. The baseline has 29 verified answerable roles, 54 roles with useful but incomplete components, 63 with no confirmed match, 27 needing independently authored behavior or unavailable asset capabilities, and 27 requiring original geometry. These are reviewer-assigned catalog metadata judgments. The labelling fixture records every reviewed role and its disposition. [Labels](../tests/fixtures/catalog/quality-retrieval-labels-v1.json) · [Frozen prompts](../tests/fixtures/catalog/quality-benchmark-v1.json)

## Measurement

I matched the SHA-256 of the local immutable snapshot to production release `2026-12-01.realistic-props-c2` at `3810cfa3e6164f6935b31c2cba2501a04326fc737bdfd233d2251d64d41f7196`. The index contained the 542 snapshot models plus 123 bundled records. I used the repository index and production source revision `c3f719dd` for the baseline. I also ran the current index on the same model set to distinguish ranking changes from inventory changes. All queries ran locally, with zero model or production requests. [Baseline inventory](catalog-quality-plan-20261214.md) · [Retrieval index](../src/lib/server/asset-retrieval-index.ts)

The primary run sends each role's frozen `expected` string as the query. The parallel diagnostic prepends the frozen role ID with hyphens replaced by spaces. Both use a result limit of five. The second run exposes roles whose descriptive text omits their head noun. For example, the sprinkler role describes “two beds with visible water activity.” Both scoring runs use the same labels. The 10 held-out prompts were excluded.

Candidate IDs were annotated before rankings ran, using source labels, summaries, shape information and declared capabilities. An accepted model can supply the role's geometry while the scene authors its count, color, positioning, collision or input behavior as requested. Where several kinds of geometry are explicitly required, the labels name one acceptable group for each. A role passes when every group has at least one ID in the top five. For example, the kitchen prep role needs a cutting board and an onion, while the maze can reuse instances of a single qualified key. Candidate IDs for an incomplete component are recorded for follow-up and excluded from the recall denominator.

| Frozen query form        | Production hits / answerable | Current index hits / answerable | Observed hits / all 200 roles |
| ------------------------ | ---------------------------: | ------------------------------: | ----------------------------: |
| Role description         |              20 / 29 (69.0%) |                 20 / 29 (69.0%) |              20 / 200 (10.0%) |
| Role ID plus description |              21 / 29 (72.4%) |                 21 / 29 (72.4%) |              21 / 200 (10.5%) |

For the primary baseline, the accepted roles and hits were 12 and 9 in games, 14 and 10 in worlds, and 3 and 1 in hero-model journeys. The two index versions returned the same ranked IDs on 199 of 200 primary queries, with no change to the labeled outcome. Verified answerability is 29 of 200 (14.5%). The 63 unresolved roles may have additional qualified catalog matches. The 95% proposed retrieval gate remains unverified on this incomplete gold set.

## Observations

| Case and role             | Primary top-five result                                                                                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Maze keys                 | `kaykit.dungeon.metal-key` ranked first.                                                                                                                                                                    |
| Maze exit gate            | `kaykit.dungeon.gated-wall` was absent. The index returned two road-exit variants, two fence gates and a conveyor door.                                                                                     |
| Library books             | `kaykit.furniture.closed-book` was absent. A fixed book row ranked second, alongside four road-intersection records. Including the frozen role ID `books` retrieved the closed volume.                      |
| Rooftop garden sprinklers | `polyhaven.realistic.garden-sprinkler-01` was absent. Furniture beds and water props filled the shortlist. Including the frozen role ID `sprinklers` still left the exact sprinkler outside the first five. |
| Rooftop garden beds       | The index retrieved the acceptable potted plant, but left `polyhaven.realistic.planter-box-01` outside the shortlist. The role requires both components.                                                    |
| Rounded cabin-door frame  | A picture frame and road-end pieces appeared in the shortlist, while the two labeled door frames did not.                                                                                                   |

The raw primary index produced some results for 18 of 27 capability-gap roles and 22 of 27 original-only roles. These counts describe what the unfiltered index returned. Authoring policy, capability checks, and actual placement enforcement require their own evidence. Results for unresolved roles are candidates for another metadata review before assigning true no-match labels.

## Subsequent ranking change

After freezing the labels, root added document-frequency weighting to exact term/phrase scores, while preserving explicit role coverage and requested role order. This reduces the weight of pack-wide finish/scene words relative to distinguishing object terms; it does not add embeddings or infer missing role nouns. The same 665-model snapshot improved from 20 to **22 of 29** verified description-only roles (75.9%); role-key queries remained 21 of 29. The 95% target is not met. No held-out prompts were used or labels changed. The reproducible offline command is `node scripts/measure-catalog-role-retrieval.mjs SNAPSHOT.json NEW_REPORT.json`; output includes all 200 rows and the label-file digest. Root evidence: `/dev/shm/orbsie-retrieval-before-idf.json` and `/dev/shm/orbsie-retrieval-idf-roles.json`. Existing role, exact-ID, morphology, alias and bounded-search regressions passed.
