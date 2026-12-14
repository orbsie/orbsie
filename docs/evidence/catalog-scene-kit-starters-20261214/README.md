# Catalog scene kit starters

The twelve starter projects render exact catalog models in Orbsie's standalone WebGL player. The fixture used the local `2026-12-14.expanded-role-review` snapshot and verified each selected GLB's byte length and SHA-256 before serving it. It captured each scene after the renderer reported all entities ready for the starter revision. The loopback fixture blocked API calls and external requests.

![Twelve starter scenes in the standalone player](contact-sheet.png)

The contact sheet follows guide order, left to right and then top to bottom.

| First column      | Second column  | Third column     |
| ----------------- | -------------- | ---------------- |
| Lantern planet    | Forest lookout | Village farm     |
| Cozy diner        | Haunted ruins  | Cave expedition  |
| Lunar outpost     | City rail      | Factory workshop |
| Underwater garden | Harbor lantern | Arcade maze      |

Browser inputs toggled the workshop lamp and the cave shutter on and off, then restarted each scene with the interaction active. The lamp check sampled the same floor area before, during, and after the toggle. In the maze, holding the north key at the interior hedge left the player in place. A second keyboard route collected the star for one point, and restarting cleared the score. The browser also observed the tram and fish move on their patrol routes and return to their starting areas on restart. The cave witness measures shutter positions and does not exercise traversal physics. [Structured results](report.json)

- [Workshop before toggle](factory-workshop.png) and [workshop with lamp on](catalog-starter-factory-workshop-lit.png)
- [Cave shutter closed](cave-expedition.png) and [cave shutter open](catalog-starter-cave-expedition-open.png)

The report includes separate deterministic `runGameVerification` results for bound interactions and the authored pickup routes. These results exercise the gameplay interpreter. The browser fixture covers desktop Chromium with SwiftShader and pre-authored projects.

```sh
node scripts/verify-catalog-scene-kits-browser.mjs \
  /path/to/staging/expanded-role-review-snapshot.json \
  /path/to/new-evidence-directory
```

Keep the corresponding `review-approved*` asset folders or local model path maps alongside the staged snapshot. Set `TEST_CHROMIUM` to a Chromium executable if the installed Playwright default cannot create a WebGL 2 context. `TEST_KITS` accepts a comma-separated subset for focused reruns.
