# Catalog scene guide and focal model review

## Twelve scene guides

All twelve guides identify a protagonist, landmark, supporting prop and terrain, with specific composition, palette, materials and lighting. I reconciled 71 role entries and 51 unique catalog IDs and exact GLB digests against the expanded inventory. Each guide's prefab targets a defined role. The set contains four lamps, four collectibles, two sliding doors and two patrols. [Guide definitions](../src/lib/catalog-scene-kits.ts) · [Guide use](catalog-scene-kits-20261214.md)

| Guide                       | Acceptance still required in the assembled scene                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Lantern garden planet       | Confirm the catalog lantern fits the arm offset and the post lantern lights nearby geometry on the suggested sphere. |
| Forest lookout trail        | Give the bridge a traversable collider and test one flag collection.                                                 |
| Village farm and mill       | Keep the walk around the pumpkin clear and verify collection and export.                                             |
| Cozy diner counter          | Place meal collection in the serving aisle. Test stove controls separately when requested.                           |
| Lantern-lit haunted ruins   | Traverse the stone arch and use the authored lever to visibly illuminate the path and return it to darkness.         |
| Cave gate expedition        | Make the independent panel clear its collider in the open state.                                                     |
| Lunar exploration outpost   | Verify clearance in the open gate and a solid obstruction when it closes.                                            |
| City rail terminal          | Align the tram path to the exact placed rails and check its endpoints and restart.                                   |
| Factory inspection workshop | Observe both beacon states on the nearby metal receiver from the playing area.                                       |
| Underwater creature garden  | Keep the moving fish clear of the seabed, and replay the saved route in the export.                                  |
| Coastal harbor lights       | Reach the dockside switch and observe both nearby light states.                                                      |
| Arcade hedge maze           | Complete the playable route with solid walls, one star collection and a restoring restart.                           |

The storybook fixture verifies the first guide's core behavior with the exact Forest archer, a walkable radius-three planet and authored lamp, lantern and rose meshes. It covers the editor, actual IndexedDB reload and a separately served actual ZIP. The guide suggests a radius-five sphere and pins different catalog props for dressing and lights. This fixture verifies the core behaviors, and exact placement and lighting of the guide's catalog props remain open. The other eleven guides have pinned roles and schema-tested prefab binding, with assembled browser acceptance still pending. [Storybook evidence](evidence/storybook-catalog-pilot-20261214/README.md) · [Schema and pin tests](../tests/catalog-scene-kits.test.ts)

## Close-up review

I inspected front and rear three-quarter views of all 50 initial candidates at 480 × 360 per view, plus 22 source animation poses across 11 characters and animals. The views show the exact staged GLBs under standardized lighting. I matched all 50 IDs and GLB hashes to the browser report, rehashed all 50 local GLBs, and matched their source archive pins, triangle counts and texture counts to the reviewed inventory. The browser report records zero page errors and external requests. [Initial browser report](evidence/catalog-kits-and-hero-20261214/initial-browser-report.json) · [Model-by-model decisions](evidence/catalog-kits-and-hero-20261214/initial-visual-decisions.json)

I accepted 39 initial candidates as visually suitable for their scoped focal roles. Examples include the mage's hat and spellbook, the diner table's food arrangement, the tram's rounded nose and roof hardware, the dance cabinet's identifiable pad and console, and the wreck's exposed masts and stripped deck. Each uses deliberate stylized construction. This visual judgment covers recognizable form and intentional materials from both sides. Device budgets, authored gameplay behaviors and intended-scene lighting still require separate evidence.

| Model ID                                | Review outcome                                                                                                                                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kenney.nature.flower-red-b`            | Supporting bloom or collectible marker. The wedge and two leaves provide little standalone structure.                                                             |
| `kenney.mini-forest.building-platform`  | Supporting traversal deck. Its simple low rails work within the lookout arrangement.                                                                              |
| `kenney.nature.pot-large`               | Supporting planter. A planted arrangement would supply the focal detail.                                                                                          |
| `kaykit.restaurant.wall-orderwindow`    | Supporting wall module. Its opening is clear, with the adjacent counter providing context.                                                                        |
| `kenney.cave.gate-rock`                 | Supporting terrain. The clear opening works as a passage and its broad color faces read as modular rock.                                                          |
| `kenney.cave.template-floor-layer-hole` | Supporting traversal piece. The spaced braces are clear within a larger mine deck.                                                                                |
| `kenney.moonbase.rocket-fins-a`         | Supporting rocket part. The gray capped cylinder needs the assembled vehicle to read as a stage.                                                                  |
| `kenney.office.building-skyscraper-e`   | Supporting skyline. Vertical ribs read from a distance and broad side planes dominate a close orbit.                                                              |
| `kenney.factory.scanner-low`            | Supporting scanner frame. The opening reads clearly while additional sensor geometry would define the focal scanner.                                              |
| `kenney.factory.cog-a`                  | Supporting mechanical part. The tooth geometry and shaft hole are legible in an assembled mechanism.                                                              |
| `kenney.pirate.ship-ghost`              | Conditional themed variant. The deck and rig silhouette is close to the main pirate ship, and the uniform green palette needs a tested water-background contrast. |

## Replacement round

Ten of eleven additional models passed the same visual review. The Tyrannosaurus rex, stegosaurus, Pterodactylus, scorpion, peacock and stylized barn owl each have a distinct outline and readable expression in both orientations. The holiday nutcracker, decorated snowy tree, timber anvil workbench and framed lunar satellite dish have distinct silhouettes and enough construction detail to fill their proposed focal role. All six animated models show two distinct source `walk` poses. Flight and in-world behavior are outside this pose check. [Creature views](evidence/catalog-kits-and-hero-20261214/focal-01-06.png) · [Object views](evidence/catalog-kits-and-hero-20261214/focal-07-11.png) · [Source poses](evidence/catalog-kits-and-hero-20261214/motion-01-06.png)

The stone ring `kenney.nature.statue-ring` works as a supporting portal marker. Its plain beveled opening and plinth need more surrounding architecture for a sustained close-up. I matched all eleven files to their catalog and browser digests, including that held model. Existing approved catalog roles can continue to use the supporting models. [Replacement browser report](evidence/catalog-kits-and-hero-20261214/replacement-browser-report.json) · [Replacement model decisions](evidence/catalog-kits-and-hero-20261214/replacement-visual-decisions.json)

The final dishwashing station, `kaykit.restaurant.kitchentable-sink-large-decorated`, earned a focal place. The faucet, recessed basin, stacked bowls, slotted drainer, plates and leg bracing read clearly in both native views. I matched the rendered file, original admission evidence and both native image hashes. In total, **50 of 62 tested candidates qualified for scoped focal appearance**, with 124 views and 34 source poses inspected. The figures describe local visual acceptance. Assembled gameplay, physical-device budgets and blind comparative review remain open. [Dishwashing station close-ups](evidence/catalog-kits-and-hero-20261214/dishwashing-station.png) · [Browser report](evidence/catalog-kits-and-hero-20261214/finalist-browser-report.json) · [Final model decision](evidence/catalog-kits-and-hero-20261214/finalist-visual-decision.json)
