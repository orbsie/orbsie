import {
  interactionPrefabSchema,
  type InteractionPrefab,
} from "./interaction-prefabs";

export const CATALOG_SCENE_KIT_VERSION = "orbsie.catalog-scene-kit/v1";
export const MAX_CATALOG_SCENE_KIT_RESULTS = 3;
const MAX_QUERY_CHARACTERS = 320;

type RoleKind = "protagonist" | "landmark" | "terrain" | "prop" | "trigger";
type Vec3 = readonly [number, number, number];

export interface CatalogSceneKitAsset {
  readonly id: string;
  readonly sha256: string;
}

interface SceneRole {
  readonly id: string;
  readonly kind: RoleKind;
  readonly placement: string;
}

export type CatalogSceneKitRole =
  | (SceneRole & {
      readonly source: "catalog";
      readonly asset: CatalogSceneKitAsset;
      readonly required: boolean;
    })
  | (SceneRole & { readonly source: "authored" });

type BindRoles<T extends InteractionPrefab> = T extends InteractionPrefab
  ? Omit<T, "targetId" | "triggerId"> & {
      readonly targetRole: string;
    } & (T extends { triggerId: string }
        ? { readonly triggerRole: string }
        : { readonly triggerRole?: never })
  : never;

export type CatalogSceneKitPrefab = BindRoles<InteractionPrefab>;

export interface CatalogSceneKit {
  readonly id: string;
  readonly label: string;
  readonly style: "stylized";
  readonly searchTerms: readonly string[];
  readonly palette: readonly [string, string, string];
  readonly materials: string;
  readonly lighting: string;
  readonly composition: string;
  readonly roles: readonly CatalogSceneKitRole[];
  readonly prefabs: readonly CatalogSceneKitPrefab[];
  readonly acceptance: string;
  readonly fixture?: {
    readonly project: string;
    readonly report: string;
  };
}

const sceneKitAssetPins = {
  "gobkit.animal006.bluetang":
    "39b7cf230fe35bcdc647efab682771cff23f50c20ae073bb55f975bd31943a3e",
  "gobkit.animalb.whale":
    "b08ebf6ee177886b174b20a0b3fe1cad196e831c68462691c9945800228759be",
  "gobkit.farm.highlandcow":
    "ae0e83bf40bb67274ca63ceb0ad0dca9d164f4cede4790b20c437dc36b88638e",
  "kaykit.adventurers.mage":
    "9dc16f63b3c0c2a66dca232216e69730e85ffd8846212c34ba2659061e8caa95",
  "kaykit.adventurers.rogue-hooded":
    "3d886b8edd1b2d6f7fded56adfcd491d327e29282b11718100b06f915ae74fe5",
  "kaykit.halloween.arch":
    "06c174efc5b389d4ea6a8b516561fbd755adb613a90ebad4a8cf336945d96e4e",
  "kaykit.halloween.crypt":
    "46a7ac69cef8ea6d2195d4b74434bc0dbea58061187d3481711fd3e23c4e8b80",
  "kaykit.halloween.lantern-hanging":
    "6fe3f7174c6e7fe22d03859c2234d9996087b3d156258275a7858bed042ee87a",
  "kaykit.halloween.lantern-standing":
    "8c02eafae20a7012605ff203bac0749de870ecaf6bdb649c427c1c08b2e68f81",
  "kaykit.halloween.path-a":
    "7e9078339b3dc7aa6a114df2f68edfa6ae922401f18a2ad48a0e0df33172bf80",
  "kaykit.halloween.post-lantern":
    "7943ec80652ca39afee05746ba34deeed9feb9daf5fcbb7f68ac2dc46f8919e0",
  "kaykit.restaurant.floor-kitchen":
    "8c0d9451e35f21a2c081298f40735150fed2109515f083a21de8c0900faac69b",
  "kaykit.restaurant.food-burger":
    "c4309ac61f4e93df396a63f6f216444740fe28adee748684d49a97d4fdbb893f",
  "kaykit.restaurant.fridge-a":
    "d35a8cc2881330ca7841b9c36d344cf62cd81ab339184aa3e578a9049f8ba6c5",
  "kaykit.restaurant.stove-multi":
    "2122b44f365984683485e5fbf997676be96580fc727513c452969f3fa488b4a6",
  "kaykit.restaurant.wall-orderwindow":
    "19cea3342a3fc77ecdacd28844ada999d315ff187e2f1e12ec5adf5f5a91b23a",
  "kenney.arcade.arcade-machine":
    "c39bbf64050bb103636bf48268b761561ae525737688f2b9ac2a967e7852be4c",
  "kenney.arcade.character-employee":
    "f70f24813bc9c67a3eacbb8b58a9311f3bf1580c4177935acda750718fcd278f",
  "kenney.arcade.character-gamer":
    "52c8281197308e984860d65b9494c60515ce939945e419d133c21e30c2676a66",
  "kenney.cave.corridor":
    "39c7ff770d5980790ba42072a1d1365b7b327e9fca5474d69d50f58a225b0291",
  "kenney.cave.gate-rock":
    "71974402fa3fc34e2b8982d5cdb0afd42a2b4d85c17470faed01b33cb8bed0aa",
  "kenney.cave.room-large":
    "2caaa4ef005c64eae91115a74d1a24314ef33d6c0c76a48f07ed57f113f72654",
  "kenney.cube-pets.animal-fox":
    "9fe47f0284e42aaafc227802b0245e463056a5a52af817add3c99caec85526a9",
  "kenney.factory.cog-a":
    "2d91688e0d707f1f03869218c5f60b95f6c8b2a48d6d4b3813f2c632812514d9",
  "kenney.factory.machine":
    "8dbabab75ca629a589863e0d8cc914d71638d437b9900ab11eecd4f34c6fad20",
  "kenney.factory.warning-orange":
    "2ed305702331ff70444c35cfbb15c1b67d3fceb7aaad966e3a0173d8e283434b",
  "kenney.fantasy-town.watermill":
    "e4913e32df90ef2bab45e7d2ca8de5dc14c4b8394c1e0c30deb9cf45778da0ca",
  "kenney.mini-forest.bridge":
    "660698aee857357fe8b67afc238d0d5f92da3758b2ed882489fb1b29c91f6b72",
  "kenney.mini-forest.building-platform":
    "c318b4d425c0b65c99198cdd2546b16804115190480d381fd1db07b85df385f8",
  "kenney.mini-forest.character-archer":
    "5f6a75cbeb9360d98f1fdb785345b632ad767f45bebe8fdcdf28ee0349a5e4a2",
  "kenney.mini-forest.flag":
    "aeeb758a236225c1b2d8b653df1de41ac06ebba3fab46dda56252bd9de2edd11",
  "kenney.mini-forest.platform":
    "5cb3abc7434d0eab07f04f635729ec54a7b0746fca7010c86102125b5ba3d8ee",
  "kenney.mini-forest.tree-high":
    "04a1879aeedb6f4ebba7b7470458425203898f978c9095d166650e70f16e38fc",
  "kenney.moonbase.rover":
    "9784549775017e540ab84e6fc0eb8a1902dbeff9ba4285cecb97c086d2937fa5",
  "kenney.moonbase.terrain-ramp":
    "9171061212ee5aa9a74393c9f657a89a5b19d675766a43c88d5d91df6e507dea",
  "kenney.nature.crop-pumpkin":
    "5b4878c5996033629419c26ac32153ce8ac06bbbdac98e4fa8a5cbab98f78077",
  "kenney.nature.fence-planks":
    "2db68f60d24443dbeab05dedd92fcc665d0e21bd261c6a668ea9022a732a06a9",
  "kenney.nature.flower-red-b":
    "1ed430a4ee2be9e86649e1ce22ec23162814a3f8c2ad133117315db19293fc16",
  "kenney.nature.ground-path-straight":
    "86a1e88aaa028ccdfb98b6653c282c6aadb0fbccf9c4de00a834516b9bf79d37",
  "kenney.nature.plant-flat-tall":
    "b192523736f32754788de4dc7a5dcf30a58322b260ec8969120c91432a10b633",
  "kenney.office.building-e":
    "371001ff1f95c35c2f74f69d99eec89ca32070999ef2a776cb1c73d73d824b55",
  "kenney.pirate.ship-pirate-large":
    "912d4c8eeb4bada7dca1328e70b99eebc46a9f13a2f0e7486ed2d7eb110d4b2d",
  "kenney.pirate.structure-platform-dock":
    "014634cc640bede03c804e3d440cc42903f5c09682c77051e45aa7871d006014",
  "kenney.pirate.tower-complete-large":
    "2f584a8b978bcb2669029152adb2dcf0a619343025d79840bdd5a1ae211fef97",
  "kenney.platformer.character-oobi":
    "69926b28742599194338815fd10e2c4c2f9a5666dd1409a560144635fa2196f9",
  "kenney.platformer.hedge":
    "275e973361e25e15091892260f9888208255196850619de9915cbe56507a0a4c",
  "kenney.platformer.hedge-corner":
    "e3b7d576e8926c7545f291b3a3925cb183c8e8e61c89efe964b1ba55a4abf697",
  "kenney.platformer.star":
    "0aaa86f4a5a094bf92a943fb6c670345e54aa848c18825ca9d4d5832c8dcbd0b",
  "kenney.railroad.track-detailed":
    "a6a11643a311646acd9eba38d0b58e514fdc9d1e9ead3f9c3593384085b2144a",
  "kenney.railroad.train-tram-modern":
    "400f615d890bd073ae98fca4358c74fe0033a5267b910189fdab41cb222992a2",
  "kenney.space.gate":
    "e5a02553280069b53cba8ee395f6168d62a45679831f9b4fe156243c458a2781",
} as const;

function referenceRole(
  id: string,
  kind: RoleKind,
  assetId: keyof typeof sceneKitAssetPins,
  placement: string,
  required = true,
): CatalogSceneKitRole {
  return {
    id,
    kind,
    source: "catalog",
    asset: { id: assetId, sha256: sceneKitAssetPins[assetId] },
    placement,
    required,
  };
}

function authoredRole(
  id: string,
  kind: RoleKind,
  placement: string,
): CatalogSceneKitRole {
  return { id, kind, source: "authored", placement };
}

export const catalogSceneKits: readonly CatalogSceneKit[] = Object.freeze([
  {
    id: "lantern-planet",
    label: "Lantern garden planet",
    style: "stylized",
    searchTerms: [
      "storybook planet",
      "tiny planet",
      "night garden",
      "lantern switch",
      "little prince",
      "rose garden",
    ],
    palette: ["#182641", "#538b72", "#ffd584"],
    materials:
      "Matte midnight soil, soft mint foliage and warm amber lantern glass.",
    lighting:
      "Keep cool ambient light low enough to see the nearby flowers brighten under the amber lamp.",
    composition:
      "Start on the lit-facing hemisphere of a five-meter-radius sphere. Set a switch and post lamp beside a short flower path, with the keeper one meter beyond it.",
    roles: [
      referenceRole(
        "keeper",
        "protagonist",
        "kenney.mini-forest.character-archer",
        "Ground the archer on the radial surface. Use the verified arm-right pivot (node-6) and set an explicit arm-local offset for the carry lantern.",
      ),
      referenceRole(
        "lantern",
        "landmark",
        "kaykit.halloween.lantern-standing",
        "Place the carry loop within reach of the character and verify the lantern follows the moving arm pivot.",
      ),
      referenceRole(
        "postlamp",
        "prop",
        "kaykit.halloween.post-lantern",
        "Place the independent post lantern next to the path, with its light centered inside the amber glass.",
      ),
      authoredRole(
        "planet",
        "terrain",
        "Author the sphere and its surface anchors using the same radius and center as the supported planet controller.",
      ),
      authoredRole(
        "switch",
        "trigger",
        "Author a distinctly shaped, pickable switch on a small rock beside the path.",
      ),
      referenceRole(
        "flowers",
        "prop",
        "kenney.nature.flower-red-b",
        "Dress the path beside the switch where the lantern can illuminate the red bloom.",
      ),
      referenceRole(
        "fox",
        "prop",
        "kenney.cube-pets.animal-fox",
        "Place the cube fox at the edge of the garden, with its source pose and size intact.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "gardenlamp",
        kind: "lamp",
        targetRole: "postlamp",
        triggerRole: "switch",
        light: { color: "#ffd584", intensity: 4, distance: 8 },
        initialOn: false,
      },
    ],
    acceptance:
      "Verify a full grounded orbit, moving attachment, both visible light edges, save and reload, and restart back to darkness in the exported player.",
    fixture: {
      project:
        "docs/evidence/storybook-catalog-pilot-20261214/fixture-project.json",
      report: "docs/evidence/storybook-catalog-pilot-20261214/report.json",
    },
  },
  {
    id: "forest-lookout",
    label: "Forest lookout trail",
    style: "stylized",
    searchTerms: [
      "forest trail",
      "woodland exploration",
      "treehouse",
      "rope bridge",
      "fox forest",
      "forest camp",
    ],
    palette: ["#477467", "#bd7955", "#427ac0"],
    materials:
      "Soft evergreen crowns, rounded timber posts and blue cloth for camp landmarks.",
    lighting:
      "Use broad daylight and cool shadow under the lookout so the path stays legible from above.",
    composition:
      "Lay out two grassy shelves on opposite sides of a small ravine. Cross the rope bridge to reach the lookout and the flag.",
    roles: [
      referenceRole(
        "explorer",
        "protagonist",
        "kenney.cube-pets.animal-fox",
        "Place the fox upright at the first shelf. A source walk clip can play on the rig while terrain traversal is authored.",
      ),
      referenceRole(
        "bridge",
        "landmark",
        "kenney.mini-forest.bridge",
        "Span a short ravine and author an independent deck collider for the actual walking surface.",
      ),
      referenceRole(
        "shelves",
        "terrain",
        "kenney.mini-forest.platform",
        "Use the raised grassy platform as a rock shelf and align the bridge deck to its top.",
      ),
      referenceRole(
        "lookout",
        "prop",
        "kenney.mini-forest.building-platform",
        "Place the main lookout at the far end of the trail.",
      ),
      referenceRole(
        "flag",
        "prop",
        "kenney.mini-forest.flag",
        "Use the blue flag as a reachable collectible beyond the bridge.",
      ),
      referenceRole(
        "trees",
        "prop",
        "kenney.mini-forest.tree-high",
        "Cluster two or three pines behind each shelf to frame the route.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "trailflag",
        kind: "collectible",
        targetRole: "flag",
        score: 1,
      },
    ],
    acceptance:
      "Follow the path across the bridge without blocking the opening, then collect the flag once and observe a point increase.",
  },
  {
    id: "village-farm",
    label: "Village farm and mill",
    style: "stylized",
    searchTerms: [
      "village farm",
      "farmyard",
      "harvest",
      "waterwheel",
      "medieval village",
      "farm animals",
    ],
    palette: ["#64825d", "#b8835b", "#d9a055"],
    materials:
      "Matte green ground, terracotta crops, pale stone trim and warm timber.",
    lighting:
      "Use warm low daylight on the field rows and diffuse light on the opposite river bank.",
    composition:
      "Lay a short farm path between pumpkin rows and the mill stream. Put the cow in a fenced yard beside the route and leave room to walk around the crop.",
    roles: [
      referenceRole(
        "farmer",
        "protagonist",
        "kenney.mini-forest.character-archer",
        "Place the green-clad character at the first row with a scaled reference fit against fence posts.",
      ),
      referenceRole(
        "millwheel",
        "landmark",
        "kenney.fantasy-town.watermill",
        "Fit the waterwheel into an authored mill wall beside the stream as a static landmark.",
      ),
      referenceRole(
        "path",
        "terrain",
        "kenney.nature.ground-path-straight",
        "Repeat the dirt path between field rows and bridge approaches.",
      ),
      referenceRole(
        "pumpkin",
        "prop",
        "kenney.nature.crop-pumpkin",
        "Place one harvest target along the open side of the path.",
      ),
      referenceRole(
        "cow",
        "prop",
        "gobkit.farm.highlandcow",
        "Place the Highland cow inside a separate yard. The model ships source skeletal clips.",
      ),
      referenceRole(
        "fence",
        "prop",
        "kenney.nature.fence-planks",
        "Mark field edges and leave gaps at path crossings.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "cropbasket",
        kind: "collectible",
        targetRole: "pumpkin",
        score: 1,
      },
    ],
    acceptance:
      "Reach the pumpkin without leaving the path and collect it once. Check that the waterwheel reads clearly as a static mill part and the export preserves the farm path.",
  },
  {
    id: "cozy-diner",
    label: "Cozy diner counter",
    style: "stylized",
    searchTerms: [
      "cozy diner",
      "kitchen",
      "working stove",
      "cook",
      "restaurant",
      "food counter",
    ],
    palette: ["#2c8479", "#dd7943", "#e9e1d0"],
    materials:
      "Teal enamel, gray cookware, warm orange counters and small black-and-white tiles.",
    lighting:
      "Use warm task light over the serving pass with neutral fill in the cooking aisle.",
    composition:
      "Build one aisle from the refrigerator to the counter. Face the serving window toward stools and keep its approach from the kitchen clear.",
    roles: [
      referenceRole(
        "server",
        "protagonist",
        "kenney.arcade.character-employee",
        "Place the stylized employee by the prep counter and fit their scale to the furniture.",
      ),
      referenceRole(
        "pass",
        "landmark",
        "kaykit.restaurant.wall-orderwindow",
        "Set the window as the service boundary with tailored wall colliders around the opening.",
      ),
      referenceRole(
        "tile",
        "terrain",
        "kaykit.restaurant.floor-kitchen",
        "Repeat square tiles beneath the kitchen and place a continuous collision floor.",
      ),
      referenceRole(
        "stove",
        "prop",
        "kaykit.restaurant.stove-multi",
        "Use the four-burner fascia as the visual cook station.",
      ),
      referenceRole(
        "meal",
        "prop",
        "kaykit.restaurant.food-burger",
        "Put the selected serving target at the accessible end of the counter.",
      ),
      referenceRole(
        "fridge",
        "prop",
        "kaykit.restaurant.fridge-a",
        "Place the teal refrigerator behind the employee away from the pickup aisle.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "dinerorder",
        kind: "collectible",
        targetRole: "meal",
        score: 1,
      },
    ],
    acceptance:
      "Collect a single served meal and confirm the score increments once. Author and verify stove controls separately if cooking is requested.",
  },
  {
    id: "haunted-ruins",
    label: "Lantern-lit haunted ruins",
    style: "stylized",
    searchTerms: [
      "haunted ruins",
      "crypt graveyard",
      "fantasy ruins",
      "spooky",
      "stone arch",
      "halloween",
    ],
    palette: ["#302c43", "#667783", "#e98e42"],
    materials:
      "Cool gray block stone, dark timber, orange leaves and warm candle accents.",
    lighting:
      "Use directional twilight to silhouette the arch and a short-range amber practical near the route.",
    composition:
      "Enter through the open arch. Put the crypt off axis behind it and lead the eye toward a lamp and its stone switch.",
    roles: [
      referenceRole(
        "mage",
        "protagonist",
        "kaykit.adventurers.mage",
        "Start the pointed-hat mage beside the first stones and use a named source locomotion clip if needed.",
      ),
      referenceRole(
        "arch",
        "landmark",
        "kaykit.halloween.arch",
        "Align the stone opening over the walkable route and keep the opening free of collider blocks.",
      ),
      referenceRole(
        "paving",
        "terrain",
        "kaykit.halloween.path-a",
        "Use irregular flagstones as dressing over a continuous walk surface.",
      ),
      referenceRole(
        "lamp",
        "prop",
        "kaykit.halloween.post-lantern",
        "Place the amber lantern post between the entrance and the crypt.",
      ),
      authoredRole(
        "lever",
        "trigger",
        "Build a simple carved stone lever with a clear pick target on the arch side.",
      ),
      referenceRole(
        "crypt",
        "prop",
        "kaykit.halloween.crypt",
        "Set the crypt back behind the arch with an orange roof visible through it.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "ruinslamp",
        kind: "lamp",
        targetRole: "lamp",
        triggerRole: "lever",
        light: { color: "#ffb16b", intensity: 3.5, distance: 6 },
        initialOn: false,
      },
    ],
    acceptance:
      "Traverse the bare arch and click the stone lever twice. The lamp must visibly light the path and return to darkness.",
  },
  {
    id: "cave-expedition",
    label: "Cave gate expedition",
    style: "stylized",
    searchTerms: [
      "cave expedition",
      "mining cave",
      "cavern",
      "underground",
      "mine gate",
    ],
    palette: ["#403039", "#b27b59", "#d8ae7c"],
    materials:
      "Rough warm stone walls, darker dirt below, sparse timber supports and pale gate bars.",
    lighting:
      "Keep the opening brighter than the chamber. Use a soft pool of light where the gate control sits.",
    composition:
      "Connect one straight corridor to an open rock arch and a single main chamber. Make the entrance control reachable before the door panel.",
    roles: [
      referenceRole(
        "scout",
        "protagonist",
        "kaykit.adventurers.rogue-hooded",
        "Start the hooded scout at the centerline of the first corridor.",
      ),
      referenceRole(
        "arch",
        "landmark",
        "kenney.cave.gate-rock",
        "Use the rock arch as the fixed entrance frame and place narrow side colliders.",
      ),
      referenceRole(
        "corridor",
        "terrain",
        "kenney.cave.corridor",
        "Start with one open-topped corridor piece and author walls and ground colliders.",
      ),
      authoredRole(
        "shutter",
        "prop",
        "Author a standalone barred panel centered at [0,1.25,0] relative to the kit origin, with clearance above its travel.",
      ),
      authoredRole(
        "control",
        "trigger",
        "Create a reachable click target on the safe side of the shut gate.",
      ),
      referenceRole(
        "chamber",
        "prop",
        "kenney.cave.room-large",
        "Place the large chamber past the open gate and verify clear connections at the floor.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "cavegate",
        kind: "sliding-door",
        targetRole: "shutter",
        triggerRole: "control",
        openPosition: [0, 4, 0],
      },
    ],
    acceptance:
      "Click the control to raise the independent panel, walk through the opening, then close it and check that the resulting obstruction matches its collider.",
  },
  {
    id: "lunar-outpost",
    label: "Lunar exploration outpost",
    style: "stylized",
    searchTerms: [
      "lunar outpost",
      "moonbase",
      "space rover",
      "space exploration",
      "airlock",
      "lunar base",
    ],
    palette: ["#d0d6e0", "#edb852", "#594a79"],
    materials:
      "White paneling, restrained amber markers and desaturated lunar terrain.",
    lighting:
      "Use a sharp pale key on the exterior and leave enough cool fill to read door clearance inside.",
    composition:
      "Set an open habitat gate on the edge of a small landing apron. Park a rover beside the approach and place the control away from the moving door.",
    roles: [
      referenceRole(
        "astronaut",
        "protagonist",
        "kenney.platformer.character-oobi",
        "Place Oobi near the habitat entrance and preserve the original idle or walk clip if used.",
      ),
      referenceRole(
        "gate",
        "landmark",
        "kenney.space.gate",
        "Use the open frame for the habitat entrance. Author the door leaf as its own entity.",
      ),
      referenceRole(
        "terrain",
        "terrain",
        "kenney.moonbase.terrain-ramp",
        "Align a low lunar ramp with the landing apron and build a walkable collider.",
      ),
      referenceRole(
        "rover",
        "prop",
        "kenney.moonbase.rover",
        "Park the rover outside the gate as a visual prop.",
      ),
      authoredRole(
        "door",
        "prop",
        "Author a separate door leaf centered at [0,1,0] with a free translation path to the right.",
      ),
      authoredRole(
        "control",
        "trigger",
        "Place a broad airlock control on the left of the entrance outside the panel path.",
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "airlock",
        kind: "sliding-door",
        targetRole: "door",
        triggerRole: "control",
        openPosition: [3, 1, 0],
      },
    ],
    acceptance:
      "Verify the button opens a genuinely passable gate and closes it on the second press. Add a separately tested vehicle controller if driving the rover is required.",
  },
  {
    id: "city-rail",
    label: "City rail terminal",
    style: "stylized",
    searchTerms: [
      "city rail",
      "train station",
      "rail terminal",
      "tram",
      "city transport",
      "railway",
    ],
    palette: ["#4d6179", "#d5a34c", "#dce3e8"],
    materials:
      "Blue-gray steel rails, muted city paneling and warm boarding markers.",
    lighting:
      "Use clean daylight with brighter platform edges to keep the optional animated vehicle distinct from the avatar.",
    composition:
      "Build a terminal with a straight track centered on X=0. Keep the avatar platform on the side and run a short train motion demonstration between Z=-5 and Z=5.",
    roles: [
      referenceRole(
        "rider",
        "protagonist",
        "kenney.arcade.character-gamer",
        "Set the rider adjacent to the platform route with an authored avatar controller if needed.",
      ),
      referenceRole(
        "train",
        "landmark",
        "kenney.railroad.train-tram-modern",
        "Align the tram to the straight track in the direction of motion and keep it a scripted, non-rigid-body entity.",
      ),
      referenceRole(
        "track",
        "terrain",
        "kenney.railroad.track-detailed",
        "Repeat matching short track segments and align the visual rails with the tram chassis.",
      ),
      authoredRole(
        "platform",
        "prop",
        "Build a raised collision platform separated from the tram path.",
      ),
      referenceRole(
        "terminal",
        "prop",
        "kenney.office.building-e",
        "Place the stepped commercial block along the platform as a terminal backdrop.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "tramroute",
        kind: "patrol",
        targetRole: "train",
        points: [
          [0, 0, -5],
          [0, 0, 5],
        ],
        duration: 8,
      },
    ],
    acceptance:
      "Observe the tram move along the rails while the avatar stays on the platform. Verify path endpoints and restart. Seats and driving require separate behavior.",
  },
  {
    id: "factory-workshop",
    label: "Factory inspection workshop",
    style: "stylized",
    searchTerms: [
      "factory workshop",
      "machinery",
      "factory",
      "industrial conveyor",
      "robot arm",
      "machine inspection",
    ],
    palette: ["#424e69", "#eb9444", "#b1bfd0"],
    materials:
      "Slate housings, warm orange safety markings and medium gray hardware.",
    lighting:
      "Light the machine face with a broad neutral source and use the actual switchable beacon for the amber response.",
    composition:
      "Put the processing cabinet between a boxed cargo rack and the beacon. Keep a safe standing area in front and a clear inspection sightline.",
    roles: [
      referenceRole(
        "operator",
        "protagonist",
        "kenney.platformer.character-oobi",
        "Use the helmeted figure as a maintenance character at the edge of the painted safety area.",
      ),
      referenceRole(
        "machine",
        "landmark",
        "kenney.factory.machine",
        "Face the cabinet opening toward the safety area.",
      ),
      authoredRole(
        "floor",
        "terrain",
        "Author a continuous workshop floor under the machine, boxes and character.",
      ),
      referenceRole(
        "beacon",
        "prop",
        "kenney.factory.warning-orange",
        "Place the beacon above the front edge of the workbench.",
      ),
      authoredRole(
        "panel",
        "trigger",
        "Build a contrasting clickable button box next to the work area.",
      ),
      referenceRole(
        "gear",
        "prop",
        "kenney.factory.cog-a",
        "Place one recognizable gear near the cabinet for close-up inspection.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "safetybeacon",
        kind: "lamp",
        targetRole: "beacon",
        triggerRole: "panel",
        light: { color: "#ffad55", intensity: 3, distance: 5 },
        initialOn: false,
      },
    ],
    acceptance:
      "Click the panel and check illumination changes on neighboring metal, then click again. Give moving machine parts separately authored behavior.",
  },
  {
    id: "underwater-garden",
    label: "Underwater creature garden",
    style: "stylized",
    searchTerms: [
      "underwater garden",
      "underwater",
      "aquarium",
      "ocean",
      "fish habitat",
      "underwater wildlife",
    ],
    palette: ["#245664", "#49afa4", "#e5a46b"],
    materials:
      "Rounded fish silhouettes, pale seabed and layered blue-green plant shapes.",
    lighting:
      "Use diffuse blue-green fill and a softer warm spot on the central reef. Preserve the silhouettes without relying on transparent model materials.",
    composition:
      "Build a shallow open reef with an observation path above the seabed and a clear six-meter loop for the focal fish.",
    roles: [
      referenceRole(
        "fish",
        "protagonist",
        "gobkit.animal006.bluetang",
        "Use the blue tang as the moving focal character. Its admitted source clips can animate the rig alongside a scripted path.",
      ),
      authoredRole(
        "reef",
        "landmark",
        "Author a distinctive branching reef cluster in the center of the viewing loop.",
      ),
      authoredRole(
        "sand",
        "terrain",
        "Build a broad shallow seabed and round the transitions to the reef mound.",
      ),
      referenceRole(
        "plant",
        "prop",
        "kenney.nature.plant-flat-tall",
        "Use darkened matte leafy shapes to dress the reef edges.",
      ),
      referenceRole(
        "whale",
        "prop",
        "gobkit.animalb.whale",
        "Set the stylized whale beyond the reef as an optional second silhouette.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "reefpatrol",
        kind: "patrol",
        targetRole: "fish",
        points: [
          [-3, 1.4, 0],
          [0, 1.8, 2],
          [3, 1.4, 0],
          [0, 1.5, -2],
          [-3, 1.4, 0],
        ],
        duration: 10,
      },
    ],
    acceptance:
      "Confirm the fish remains above the seabed while moving around the reef in the saved and exported scene. Author swimming controls separately for a player-operated fish.",
  },
  {
    id: "harbor-lantern",
    label: "Coastal harbor lights",
    style: "stylized",
    searchTerms: [
      "harbor lights",
      "pirate harbor",
      "coastal",
      "dock",
      "shipyard",
      "harbor",
    ],
    palette: ["#375661", "#a87256", "#f5b956"],
    materials:
      "Dark seawater, warm timber, matte slate watchtowers and amber practicals.",
    lighting:
      "Use blue twilight and amber pools on the wharf to separate the ship, platform and water line.",
    composition:
      "Lay the wharf beside a water plane. Moor a ship parallel to the deck and use a lit lantern at the handoff point.",
    roles: [
      referenceRole(
        "courier",
        "protagonist",
        "kaykit.adventurers.rogue-hooded",
        "Place the hooded courier on the wharf clear of the lantern and water edge.",
      ),
      referenceRole(
        "ship",
        "landmark",
        "kenney.pirate.ship-pirate-large",
        "Place the large ship beside the deck as a stationary harbor landmark.",
      ),
      referenceRole(
        "wharf",
        "terrain",
        "kenney.pirate.structure-platform-dock",
        "Use the dock with mooring posts as the visible deck and author its walkable platform.",
      ),
      referenceRole(
        "lamp",
        "prop",
        "kaykit.halloween.lantern-hanging",
        "Hang the amber lantern above the handoff point.",
      ),
      authoredRole(
        "switch",
        "trigger",
        "Create a click target on a dockside post at a reachable height.",
      ),
      referenceRole(
        "tower",
        "prop",
        "kenney.pirate.tower-complete-large",
        "Place the blue-roofed tower beyond the ship as the skyline landmark.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "docklamp",
        kind: "lamp",
        targetRole: "lamp",
        triggerRole: "switch",
        light: { color: "#ffd279", intensity: 3.2, distance: 7 },
        initialOn: false,
      },
    ],
    acceptance:
      "Reach the dockside switch and verify the deck changes visibly with both clicks. Keep the vessel stationary unless separate motion is authored and tested.",
  },
  {
    id: "arcade-maze",
    label: "Arcade hedge maze",
    style: "stylized",
    searchTerms: [
      "arcade maze",
      "maze game",
      "hedge maze",
      "collect stars",
      "arcade",
      "platformer maze",
    ],
    palette: ["#3f4867", "#467f65", "#f6bf4d"],
    materials:
      "Bright gold goals against green hedges with purple cabinet accents and a dark path.",
    lighting:
      "Use even readable fill for overhead navigation, with brighter accents on the eventual prize.",
    composition:
      "Build the smallest playable maze first with one clear route, one dead end and one collectible. Put the cabinet outside the maze to frame the start.",
    roles: [
      referenceRole(
        "player",
        "protagonist",
        "kenney.arcade.character-gamer",
        "Start the player-shaped figure at the main aisle before enabling controls.",
      ),
      referenceRole(
        "cabinet",
        "landmark",
        "kenney.arcade.arcade-machine",
        "Frame the start with the green upright cabinet as static dressing.",
      ),
      authoredRole(
        "floor",
        "terrain",
        "Author a continuous hard floor and test traversal with simple colliders before adding decor.",
      ),
      referenceRole(
        "walls",
        "prop",
        "kenney.platformer.hedge",
        "Use straight hedge sections with solid colliders as repeatable maze wall spans.",
      ),
      referenceRole(
        "star",
        "prop",
        "kenney.platformer.star",
        "Set one gold target on the reachable end tile.",
      ),
      referenceRole(
        "corner",
        "prop",
        "kenney.platformer.hedge-corner",
        "Use the L-shaped piece where a visual corner helps explain the turn.",
        false,
      ),
    ],
    prefabs: [
      {
        version: 1,
        id: "mazestar",
        kind: "collectible",
        targetRole: "star",
        score: 1,
      },
    ],
    acceptance:
      "Play from the start to the star, confirm solid walls block shortcuts, then verify the score changes once and restart restores the target.",
  },
]);

export interface CatalogSceneKitDescriptor {
  readonly schemaVersion: typeof CATALOG_SCENE_KIT_VERSION;
  readonly id: string;
  readonly label: string;
  readonly style: CatalogSceneKit["style"];
  readonly palette: CatalogSceneKit["palette"];
  readonly materials: string;
  readonly lighting: string;
  readonly composition: string;
  readonly roles: readonly CatalogSceneKitRole[];
  readonly prefabs: readonly CatalogSceneKitPrefab[];
  readonly acceptance: string;
}

export function getCatalogSceneKit(id: string): CatalogSceneKit | undefined {
  return catalogSceneKits.find((kit) => kit.id === id);
}

function words(value: string) {
  return value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
}

/** Query with the exact snapshot and capability-filtered IDs for this run. */
export function findCatalogSceneKits(options: {
  query: string;
  limit?: number;
  availableAssetIds: ReadonlySet<string>;
  availableAssetDigests?: ReadonlyMap<string, string>;
}): CatalogSceneKitDescriptor[] {
  const query = words(options.query.slice(0, MAX_QUERY_CHARACTERS));
  if (!query.length) return [];
  const queryWords = new Set(query);
  const queryPhrase = " " + query.join(" ") + " ";
  const available = (role: CatalogSceneKitRole) =>
    role.source === "authored" ||
    (options.availableAssetIds.has(role.asset.id) &&
      (!options.availableAssetDigests ||
        options.availableAssetDigests.get(role.asset.id) ===
          role.asset.sha256));
  const requestedLimit = options.limit ?? MAX_CATALOG_SCENE_KIT_RESULTS;
  const limit = Number.isFinite(requestedLimit)
    ? Math.max(
        0,
        Math.min(MAX_CATALOG_SCENE_KIT_RESULTS, Math.trunc(requestedLimit)),
      )
    : MAX_CATALOG_SCENE_KIT_RESULTS;

  return catalogSceneKits
    .filter(({ roles }) =>
      roles.every(
        (role) =>
          role.source === "authored" || !role.required || available(role),
      ),
    )
    .map((kit) => {
      const score = [
        kit.label,
        kit.id.replaceAll("-", " "),
        ...kit.searchTerms,
      ].reduce((best, term) => {
        const terms = words(term);
        if (!terms.every((word) => queryWords.has(word))) return best;
        const exact = queryPhrase.includes(" " + terms.join(" ") + " ");
        return Math.max(best, terms.length * 3 + (exact ? 2 : 0));
      }, 0);
      return { kit, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.kit.id.localeCompare(b.kit.id))
    .slice(0, limit)
    .map(({ kit }) => ({
      schemaVersion: CATALOG_SCENE_KIT_VERSION,
      id: kit.id,
      label: kit.label,
      style: kit.style,
      palette: [...kit.palette],
      materials: kit.materials,
      lighting: kit.lighting,
      composition: kit.composition,
      roles: kit.roles
        .filter(available)
        .map((role) =>
          role.source === "catalog"
            ? { ...role, asset: { ...role.asset } }
            : { ...role },
        ),
      prefabs: structuredClone(kit.prefabs),
      acceptance: kit.acceptance,
    }));
}

/** Role names and model IDs are guide data. Map each used role to a scene ID. */
export function catalogSceneKitBindings(
  kit: CatalogSceneKit,
  roleEntities: Readonly<Record<string, string>>,
  origin: Vec3 = [0, 0, 0],
): ReturnType<typeof interactionPrefabSchema.parse>[] {
  const sceneId = (role: string) => {
    const id = Object.hasOwn(roleEntities, role)
      ? roleEntities[role]
      : undefined;
    if (!id) throw Error(`Missing scene entity for kit role ${role}.`);
    return id;
  };
  const translate = ([x, y, z]: Vec3): [number, number, number] => [
    x + origin[0],
    y + origin[1],
    z + origin[2],
  ];

  const targets = new Set<string>();
  return kit.prefabs.map(({ targetRole, triggerRole, ...prefab }) => {
    const targetId = sceneId(targetRole);
    if (targets.has(targetId))
      throw Error("Kit prefabs require distinct target entities.");
    targets.add(targetId);
    const triggerId =
      triggerRole === undefined ? undefined : sceneId(triggerRole);
    if (targetId === triggerId)
      throw Error(
        "A kit target and its trigger require separate scene entities.",
      );
    const placement =
      prefab.kind === "patrol"
        ? { points: prefab.points.map(translate) }
        : prefab.kind === "sliding-door"
          ? { openPosition: translate(prefab.openPosition) }
          : {};
    return interactionPrefabSchema.parse({
      ...prefab,
      ...placement,
      targetId,
      ...(triggerId ? { triggerId } : {}),
    });
  });
}

export interface CatalogHeroCandidate {
  readonly asset: CatalogSceneKitAsset;
  readonly label: string;
  readonly focus: string;
  readonly sourceId: string;
  readonly sourceArchiveSha256: string;
  readonly triangles: number;
  readonly textureCount: number;
  readonly evidence: {
    readonly reviewRecord: string;
    readonly browserReportSha256: string;
    readonly contactSheetSha256: string;
    readonly angles: 3;
    readonly sourcePoseSamples: 0 | 2;
    readonly closeup: {
      readonly browserReportSha256: string;
      readonly evidenceIndexSha256: string;
      readonly views: 2;
      readonly sourcePoseSamples: 0 | 2;
    };
  };
  readonly qualification: {
    readonly catalogVisualAdmission: "approved";
    readonly dedicatedCloseupReview: "approved-for-focal-use";
    readonly deviceDetailProfile: "pending";
    readonly kitRuntimeAcceptance: "pending";
  };
}

const heroQualification = Object.freeze({
  catalogVisualAdmission: "approved",
  dedicatedCloseupReview: "approved-for-focal-use",
  deviceDetailProfile: "pending",
  kitRuntimeAcceptance: "pending",
} as const);

const heroCloseupReports = {
  initial: {
    browserReportSha256:
      "53197500a0c042ce1cf08c10e69c356a83ce527101647f0f02723c9378b0cca7",
    evidenceIndexSha256:
      "9ff3b64a4b969a9f84df0a14af99bbacef2bcd85e358c3e5273f1e4ec4238ff4",
  },
  replacements: {
    browserReportSha256:
      "6583662ad08ffd6db4cf2a92f84346242c1426e1387c706c78b79c3faf2db698",
    evidenceIndexSha256:
      "fda465f102caabe42fa06080af4016b531b1a0ed47b196b804d557a1e42a0ef6",
  },
  finalist: {
    browserReportSha256:
      "18f56248bf92ef428c77c5e39e2138a8ba805049fc5ed554cfbdde51180565ab",
    evidenceIndexSha256:
      "c2014e4d43e2c54157c4a48db4ff4b7f44a5b967663ebdac4fc88e6baa484afa",
  },
} as const;

const heroEvidenceGroups = [
  {
    sourceId: "kenney-mini-forest-animation-20261214",
    sourceArchiveSha256:
      "8691614018075a66458e35915b8c358c2e6178648aedadafcdf313b924aa6581",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review-animation.json",
    browserReportSha256:
      "bbaa5fe677df56050d84fd2eb113fe0a945733a99ac68c4a03959082d16b487e",
    contactSheetSha256:
      "1e5014fa74ae1f3ac602d79a64a7edae23b12e8b17b4fe3a29c26882f103da2c",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.mini-forest.character-archer",
          sha256:
            "5f6a75cbeb9360d98f1fdb785345b632ad767f45bebe8fdcdf28ee0349a5e4a2",
        },
        label: "Forest archer",
        focus:
          "Facial readability, moving right-arm pivot and held-lantern framing.",
        triangles: 574,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "kenney-cube-pets-animation-20261214",
    sourceArchiveSha256:
      "b3bdc99a2ec92c687b875718c5d01e9231d2711ed0e2845f295b474bb42a1283",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review-animation.json",
    browserReportSha256:
      "bbaa5fe677df56050d84fd2eb113fe0a945733a99ac68c4a03959082d16b487e",
    contactSheetSha256:
      "afdaf5787e15a814a3571bfe15a9a15dd44d653c1afd205f6deaed8fc8580d9a",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.cube-pets.animal-fox",
          sha256:
            "9fe47f0284e42aaafc227802b0245e463056a5a52af817add3c99caec85526a9",
        },
        label: "Cube fox",
        focus:
          "Tail and leg silhouettes in source motion and close object edits.",
        triangles: 568,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "kaykit-halloween-bits-20261214",
    sourceArchiveSha256:
      "17b6155ba9aab19cc0c39468c3dd6791aaa99078e44c8e76f68f7af2d1309bba",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review.json",
    browserReportSha256:
      "cfed69173c2dedee28bd01edaeea3b91cb66b1a0765a346defb8c7ddd764e0e0",
    contactSheetSha256:
      "32e2272538622ca25d72fe82b6f7e1bba0311ac1a6d0a2043dca1243d8b36c10",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kaykit.halloween.lantern-standing",
          sha256:
            "8c02eafae20a7012605ff203bac0749de870ecaf6bdb649c427c1c08b2e68f81",
        },
        label: "Amber hand lantern",
        focus:
          "Handle clearance and amber glass readability beside a real light.",
        triangles: 264,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kaykit.halloween.crypt",
          sha256:
            "46a7ac69cef8ea6d2195d4b74434bc0dbea58061187d3481711fd3e23c4e8b80",
        },
        label: "Crypt",
        focus: "Stone trims and orange roof separation from dark vegetation.",
        triangles: 952,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kaykit.halloween.arch",
          sha256:
            "06c174efc5b389d4ea6a8b516561fbd755adb613a90ebad4a8cf336945d96e4e",
        },
        label: "Mortared stone archway",
        focus: "Block joints and opening silhouette in a ruins foreground.",
        triangles: 436,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kaykit.halloween.skull-candle",
          sha256:
            "868880a53b6730ad37daefcb0bed8420f9b09202fcbd0a388a4632da95c944fb",
        },
        label: "Skull candle",
        focus: "Small candle and skull details under a warm close-up key.",
        triangles: 542,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kaykit.halloween.pumpkin-orange-jackolantern",
          sha256:
            "0f307bfeb48d1e6261af4df24813f1ef7c751e82a3bbee4866db6cad3c3602d9",
        },
        label: "Carved jack-o’-lantern",
        focus:
          "Carved face readability with and without a nearby authored light.",
        triangles: 374,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-mini-forest-20261214",
    sourceArchiveSha256:
      "8691614018075a66458e35915b8c358c2e6178648aedadafcdf313b924aa6581",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review.json",
    browserReportSha256:
      "cfed69173c2dedee28bd01edaeea3b91cb66b1a0765a346defb8c7ddd764e0e0",
    contactSheetSha256:
      "268932f8b0d539b1a6939cc656b562443f34027f52df4b8bf19dd0b5b6282f14",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.mini-forest.bridge",
          sha256:
            "660698aee857357fe8b67afc238d0d5f92da3758b2ed882489fb1b29c91f6b72",
        },
        label: "Forest rope bridge",
        focus:
          "Rope rail and curved deck silhouette from a low traversal camera.",
        triangles: 372,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.mini-forest.tree-high",
          sha256:
            "04a1879aeedb6f4ebba7b7470458425203898f978c9095d166650e70f16e38fc",
        },
        label: "Tall forest pine with side shoots",
        focus: "Canopy layering and trunk recognition at the lookout approach.",
        triangles: 266,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.mini-forest.tent",
          sha256:
            "75614842ec8cad5e0a01df33f444583b136012bb69d81efc7e14814531f20104",
        },
        label: "Blue forest A-frame tent",
        focus:
          "Blue cloth silhouette and entrance readability in a camp close-up.",
        triangles: 847,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "gobkit-farm-pack-20261214",
    sourceArchiveSha256:
      "b0175a2ae6bd371e0e5238fe10513c501d3766bd8b351f865f1f2786f80f3896",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "62069800986d88880724d4d561098dfe792e68670c27d3926b935fda230f70c0",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "gobkit.farm.highlandcow",
          sha256:
            "ae0e83bf40bb67274ca63ceb0ad0dca9d164f4cede4790b20c437dc36b88638e",
        },
        label: "Highland cow",
        focus:
          "Coat, rounded horns and native motion silhouette at a farm fence.",
        triangles: 678,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "kenney-fantasy-town-kit-20261214",
    sourceArchiveSha256:
      "1a7530c09f4d2fa2cdee259876f089334f8b1f27fa86a0c4f54ef86cdd8676ef",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review.json",
    browserReportSha256:
      "cfed69173c2dedee28bd01edaeea3b91cb66b1a0765a346defb8c7ddd764e0e0",
    contactSheetSha256:
      "975bcfd8689a629f6919557646b546d9a1b4f8e8f6cb26877f649abe7be6c5f5",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.fantasy-town.watermill",
          sha256:
            "e4913e32df90ef2bab45e7d2ca8de5dc14c4b8394c1e0c30deb9cf45778da0ca",
        },
        label: "Waterwheel",
        focus:
          "Paddle construction and a clear silhouette against the mill wall.",
        triangles: 600,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.fantasy-town.cart-high",
          sha256:
            "60b5f051d2860939c338eae0636c51e406a5301f92847488c75b9d7db8ee3d10",
        },
        label: "Covered wooden cart",
        focus:
          "Covered wagon profile and wheel detail at village camera distance.",
        triangles: 1028,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-mini-arcade-animation-20261214",
    sourceArchiveSha256:
      "2acfe5cb44d392e834f77cf5488528c7cd45427cdf5fb941ce99856276158c19",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review-animation.json",
    browserReportSha256:
      "bbaa5fe677df56050d84fd2eb113fe0a945733a99ac68c4a03959082d16b487e",
    contactSheetSha256:
      "e2b0e08208876f67896bab9b895390b85438084ad5dd46388f449166f5e9263e",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.arcade.character-employee",
          sha256:
            "f70f24813bc9c67a3eacbb8b58a9311f3bf1580c4177935acda750718fcd278f",
        },
        label: "Arcade employee",
        focus: "Readable face and apron colors in a tight service aisle.",
        triangles: 524,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "kaykit-restaurant-bits-20261214",
    sourceArchiveSha256:
      "5d2ebd136bfe116b78d5e931e0ceb14391fac3dee29e561d962b5fff90101d0a",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review.json",
    browserReportSha256:
      "cfed69173c2dedee28bd01edaeea3b91cb66b1a0765a346defb8c7ddd764e0e0",
    contactSheetSha256:
      "8aff6e5108f0ecf115fbddd199ce3a36956c869ddfa782adfcb5a8f7039b6f4b",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kaykit.restaurant.stove-multi",
          sha256:
            "2122b44f365984683485e5fbf997676be96580fc727513c452969f3fa488b4a6",
        },
        label: "Red four-burner stovetop",
        focus: "Grate and front knob separation in a kitchen inspection shot.",
        triangles: 1084,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kaykit.restaurant.fridge-a",
          sha256:
            "d35a8cc2881330ca7841b9c36d344cf62cd81ab339184aa3e578a9049f8ba6c5",
        },
        label: "Teal two-door refrigerator",
        focus: "Doors and handles readable from both service aisle angles.",
        triangles: 614,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kaykit.restaurant.table-round-a-decorated",
          sha256:
            "be95f9b1c57777f089ee1db1d8d44a519d8af8dd374b2e25162e63b23d4f9066",
        },
        label: "Set round diner table",
        focus:
          "Readable food and seating arrangement from overhead and eye level.",
        triangles: 4422,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kaykit-adventurers-animation-20261214",
    sourceArchiveSha256:
      "00777a7b9811a7c7f8dd3fda4e56604f6a93b33673d64557153f354d677b47af",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "c535334c2d3439404a6b989f63b397c622903ade2fd83f50a5b535dfdb645b7c",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kaykit.adventurers.mage",
          sha256:
            "9dc16f63b3c0c2a66dca232216e69730e85ffd8846212c34ba2659061e8caa95",
        },
        label: "Pointed-hat mage adventurer",
        focus:
          "Hat silhouette and exact source pose framing under a dramatic key.",
        triangles: 5683,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
      {
        asset: {
          id: "kaykit.adventurers.rogue-hooded",
          sha256:
            "3d886b8edd1b2d6f7fded56adfcd491d327e29282b11718100b06f915ae74fe5",
        },
        label: "Hooded rogue adventurer",
        focus: "Distinct hood and costume profile against dim cave stone.",
        triangles: 6035,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "kenney-modular-cave-kit-20261214",
    sourceArchiveSha256:
      "48f37a6d4f241124cd7da17da1c6d4ed1bf1820bb149dcb233fbd5ebdd8ba996",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review.json",
    browserReportSha256:
      "cfed69173c2dedee28bd01edaeea3b91cb66b1a0765a346defb8c7ddd764e0e0",
    contactSheetSha256:
      "e2f5ef0c25520b48c451c706536542762e038e1755c1987aabc3676a68c5fc43",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.cave.room-large",
          sha256:
            "2caaa4ef005c64eae91115a74d1a24314ef33d6c0c76a48f07ed57f113f72654",
        },
        label: "Room large",
        focus: "Floor levels and visual exits from the intended cave camera.",
        triangles: 8080,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-platformer-kit-animation-20261214",
    sourceArchiveSha256:
      "899605d237367688c6b42e41fff2206c0fb8d626163158294556353f7baa7c1b",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review-animation.json",
    browserReportSha256:
      "bbaa5fe677df56050d84fd2eb113fe0a945733a99ac68c4a03959082d16b487e",
    contactSheetSha256:
      "c3e09b924ffb902d9c00d2507465cb013d0342f25ce49ec700df3bc83963f3dd",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.platformer.character-oobi",
          sha256:
            "69926b28742599194338815fd10e2c4c2f9a5666dd1409a560144635fa2196f9",
        },
        label: "Oobi in a round space suit",
        focus:
          "Helmet, face and native locomotion silhouette against white modules.",
        triangles: 1096,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "kenney-space-kit-20261214",
    sourceArchiveSha256:
      "d5d7cdf2635ed5a43a9187deaf409b6f47484e402321128341d3c3698e9ef4d9",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-two/visual-review.json",
    browserReportSha256:
      "f85d3245cec7f3d7bfa1b24ca0605d4fd6e5921da7e06f536ab33aeda4a6bf4b",
    contactSheetSha256:
      "eaf7aaae2d6b91def6e4aca14d9c2ceb53e9bda7127c20d0b2156b7ddaf13557",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.moonbase.rover",
          sha256:
            "9784549775017e540ab84e6fc0eb8a1902dbeff9ba4285cecb97c086d2937fa5",
        },
        label: "Wheeled lunar rover",
        focus: "Wheel and chassis readability at simulated traversal distance.",
        triangles: 172,
        textureCount: 0,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.moonbase.craft-cargo-a",
          sha256:
            "b9676e838c605699e164c4c1779262bf47db1562a1504ceb29764828cbaa80c2",
        },
        label: "Yellow flatbed cargo shuttle",
        focus: "Cargo bed shape and front profile beside a lunar apron.",
        triangles: 264,
        textureCount: 0,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-train-kit-20261214",
    sourceArchiveSha256:
      "cf50d77e8cbacbf38dd50826d4bce5392db8e4f67373d3c4e583b0ed0e474475",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-four/visual-review.json",
    browserReportSha256:
      "dd3a45f997f9331dafffb099d94ca9e9c16db515c238c265c4e1d07381deaa3f",
    contactSheetSha256:
      "30b6bc81ed53ade7ee1dfe18cf21ece10c8f667e0d5b833e83c1bcec124aad66",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.railroad.train-tram-modern",
          sha256:
            "400f615d890bd073ae98fca4358c74fe0033a5267b910189fdab41cb222992a2",
        },
        label: "Modern blue tram",
        focus: "Rail alignment, front pose and windows from platform height.",
        triangles: 1498,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.railroad.train-locomotive-a",
          sha256:
            "9f53ab341895c01855ff7b0bb3cc40ce155d08ba6d49a032aedd0eff74b7888b",
        },
        label: "Green steam locomotive",
        focus: "Cab, wheels and steam outline at close play-camera distance.",
        triangles: 1666,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.railroad.train-electric-bullet-a",
          sha256:
            "fee5abb09d2b2db28792e4237b2241abb39bfe5f4409e6f2d013e75784fbac0a",
        },
        label: "Blue bullet-train nose car",
        focus: "Nose silhouette and surface highlights along straight rail.",
        triangles: 1261,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-factory-kit-20261214",
    sourceArchiveSha256:
      "7e31fb2308e90304672bd15cd18fa9d9f02c03731a8cbc57a8e3e1c181dfb0a7",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-four/visual-review.json",
    browserReportSha256:
      "dd3a45f997f9331dafffb099d94ca9e9c16db515c238c265c4e1d07381deaa3f",
    contactSheetSha256:
      "7227cbaec0b3d7e0eec5c7d2d003e0a716e519a689d8694139d4a12e5d307bb3",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.factory.robot-arm-a",
          sha256:
            "cac9b52dba9b1fe54237f3c2004eae0f6534ab100ee94c0bc68d67b0743e5f95",
        },
        label: "Segmented robotic arm",
        focus: "Joint outline and scale at a factory inspection desk.",
        triangles: 472,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-city-kit-industrial-20261214",
    sourceArchiveSha256:
      "5b381164e5760f3830a2dbee43b972deee38b2a695d091b56e238ab2910c96d2",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-four/visual-review.json",
    browserReportSha256:
      "dd3a45f997f9331dafffb099d94ca9e9c16db515c238c265c4e1d07381deaa3f",
    contactSheetSha256:
      "40322f677028bb229b4b9b2cfdc4100d7b3d7b158efe8b871afe4ec7b499c607",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.industrial.windmill",
          sha256:
            "78990b5c5cfbe2593a5003a9c8cf38413aaef5e3d0b6922993e988a3b536153e",
        },
        label: "Industrial wind turbine",
        focus: "Blade and tower silhouette at the edge of an industrial area.",
        triangles: 456,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "gobkit-animal006-pack-20261214",
    sourceArchiveSha256:
      "348c344ac76532e0e15bb8f4b05ad6e730286d48f90fe237fee758a8a398ca1e",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "362daf0dc545fbd92dffbb166621baba075c62913aab494a77a3d9c148f9015d",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "gobkit.animal006.bluetang",
          sha256:
            "39b7cf230fe35bcdc647efab682771cff23f50c20ae073bb55f975bd31943a3e",
        },
        label: "Blue tang",
        focus: "Fin, tail and source motion readability in diffuse reef light.",
        triangles: 542,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "gobkit-animal-pack-20261214",
    sourceArchiveSha256:
      "464195cacd537c34c99dc15d6e250077975e475f22243a616caa0208b494e457",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "d64820da89e264026a3627e39f59703c6b3729b570f693ba65566b65dd83d3d8",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "gobkit.animal.anglerfish",
          sha256:
            "b0ebf7e73aac95888f943b2f516c45222011a419b09cea73fca32eaa5dc0c43d",
        },
        label: "Anglerfish",
        focus: "Head lure and tail silhouette in dark underwater lighting.",
        triangles: 266,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "gobkit-animalb-pack-20261214",
    sourceArchiveSha256:
      "a5d73ab6621b7526caf16ea33f65d76a53071278be63d5bae3f68f5204a68bc5",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "1fb7708d994b41c7ef5da9de6306c15cf7f966574ec18ee923ea1aeb8c46069d",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "gobkit.animalb.whale",
          sha256:
            "b08ebf6ee177886b174b20a0b3fe1cad196e831c68462691c9945800228759be",
        },
        label: "Whale",
        focus: "Body and tail silhouette at reef-camera distance.",
        triangles: 272,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "gobkit-animal008-pack-20261214",
    sourceArchiveSha256:
      "3231d945120cd6103bb41064e0787af5b11bf7a0a0e22fe048a4afa9ba286a58",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "8f805d3c3be951cdf062de4b28544df848c8c68fa37b84ae13669b83d90a5402",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "gobkit.animal008.manatee",
          sha256:
            "3b49810e97c0fd31922bb7f836c967b5e2c6e6b140a227507a5d6b2e7de13962",
        },
        label: "Manatee",
        focus: "Soft body profile and native pose in a broad water shot.",
        triangles: 394,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "kenney-pirate-kit-20261214",
    sourceArchiveSha256:
      "667ed2caf92954ddb98f7b7cede831fe99ab75063c26b25e23d32715bee9c943",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-two/visual-review.json",
    browserReportSha256:
      "f85d3245cec7f3d7bfa1b24ca0605d4fd6e5921da7e06f536ab33aeda4a6bf4b",
    contactSheetSha256:
      "73e89520cf761f8e4e1fa8a5a851a50e480c0af63639ecf308373c83086dec97",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.pirate.ship-pirate-large",
          sha256:
            "912d4c8eeb4bada7dca1328e70b99eebc46a9f13a2f0e7486ed2d7eb110d4b2d",
        },
        label: "Large wooden pirate ship",
        focus: "Hull, deck and rigging readability from wharf height.",
        triangles: 1938,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.pirate.tower-complete-large",
          sha256:
            "2f584a8b978bcb2669029152adb2dcf0a619343025d79840bdd5a1ae211fef97",
        },
        label: "Coastal watchtower with blue roof",
        focus: "Blue roof landmark silhouette from water level.",
        triangles: 604,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-pirate-kit-20261214",
    sourceArchiveSha256:
      "667ed2caf92954ddb98f7b7cede831fe99ab75063c26b25e23d32715bee9c943",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-three/visual-review.json",
    browserReportSha256:
      "3c5e3f70122c5beadf4e01de27e2b67637b370708f4f8590c74b987f98a42f3c",
    contactSheetSha256:
      "0b1aec0173240f6fb03e23003ceeae872cb5c7b5afe053bba5f1301a50b4992a",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.pirate.ship-wreck",
          sha256:
            "a039860d4b4e5a4cefbe8bc823ed7c845253a76aa071c30bca6ad1651f9d4523",
        },
        label: "Wrecked wooden sailboat",
        focus: "Broken hull and exposed mast readable as a wreck.",
        triangles: 2282,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-mini-arcade-20261214",
    sourceArchiveSha256:
      "2acfe5cb44d392e834f77cf5488528c7cd45427cdf5fb941ce99856276158c19",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-two/visual-review.json",
    browserReportSha256:
      "f85d3245cec7f3d7bfa1b24ca0605d4fd6e5921da7e06f536ab33aeda4a6bf4b",
    contactSheetSha256:
      "382108dc64700ebb22ef26363df12dfe3378a26ba8369e117f12cb88acc083eb",
    closeupReport: "initial",
    candidates: [
      {
        asset: {
          id: "kenney.arcade.arcade-machine",
          sha256:
            "c39bbf64050bb103636bf48268b761561ae525737688f2b9ac2a967e7852be4c",
        },
        label: "Green upright arcade cabinet",
        focus: "Cabinet face and controls readable at the room entrance.",
        triangles: 392,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.arcade.dance-machine",
          sha256:
            "3e47032a26bea58edddfb4ef95f2d6edc4a3e69d2ec94dcb05ccda5ec2d968a7",
        },
        label: "Dance arcade cabinet",
        focus: "Pad and display silhouette under colored arcade lights.",
        triangles: 654,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.arcade.air-hockey",
          sha256:
            "42c0bbccbe7cfcaf1805b663d509142880a9ca6dc01345548cb6fa5da8ab9132",
        },
        label: "Air-hockey table",
        focus: "Table boundaries and corner markings in overhead play framing.",
        triangles: 438,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.arcade.basketball-game",
          sha256:
            "36820c180cbe2f82a03a1fc6f8a9651437b27345c69a8a30574b76c9ad525e0b",
        },
        label: "Basketball arcade cabinet",
        focus:
          "Scoring target and cabinet outline in a close room composition.",
        triangles: 526,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "gobkit-dino-pack-20261214",
    sourceArchiveSha256:
      "b950716a36d27b10f0b1b1bb2c79251b4e406e1d230d7e73bda39a8c64156253",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "fee498fab67400a790071d97c24bbc9ca7e7af219cc1360a3066541dab7ce44e",
    closeupReport: "replacements",
    candidates: [
      {
        asset: {
          id: "gobkit.dino.trex",
          sha256:
            "899d71cb521bc0de99eea33f3b4a5704e3c5aaab1251bae48d76d7cb778735f2",
        },
        label: "Tyrannosaurus rex",
        focus:
          "Serrated mouth, tiny forelimbs and substantial tail read together in a low prehistoric encounter frame.",
        triangles: 520,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
      {
        asset: {
          id: "gobkit.dino.stegosaurus",
          sha256:
            "5ad3c037edadf700dbb97bb14b469b063859276c3b32abe08345ee7348706e7f",
        },
        label: "Stegosaurus",
        focus:
          "Back plates and tail spikes stay recognizable through the source walking pose.",
        triangles: 982,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
      {
        asset: {
          id: "gobkit.dino.pterodactylus",
          sha256:
            "42acca1f40b20f7f9675b9919cac956366f6e1810dc5106c4a3274eccafe350f",
        },
        label: "Pterodactylus",
        focus:
          "Long beak and triangular wings in a prehistoric portrait. The sampled source clip is walk.",
        triangles: 758,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "gobkit-animal007-pack-20261214",
    sourceArchiveSha256:
      "c7e57148db1c9b771c2978e3fa0cbbc521bbfcb5b22861bd3740e345ee043293",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "6a5de71cea284ab59a44aa371bdd3cb78f626475be480cd08a02cfd9fb0e3712",
    closeupReport: "replacements",
    candidates: [
      {
        asset: {
          id: "gobkit.animal007.scorpion",
          sha256:
            "07a8542dfcbf24a79fdbe3641f49bf5dbcb278f27dbca56e8321aee559f095c7",
        },
        label: "Scorpion",
        focus:
          "Tail, pincers and multi-leg body are readable in a low desert close-up.",
        triangles: 720,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "gobkit-birds-pack-20261214",
    sourceArchiveSha256:
      "7cf64f45a8c155918859c207773e4b53ef99103b9c4ebd32242c8400c3903cef",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "6cd24e9536147f935a349177c839a1cd2b1e65317de9e3e705f034587afc381a",
    closeupReport: "replacements",
    candidates: [
      {
        asset: {
          id: "gobkit.birds.peacock",
          sha256:
            "fee9501102342fc020de97985169feec126d4d478d5ce538375929aad4be148b",
        },
        label: "Peacock",
        focus:
          "Layered tail plumage and high head crest support a formal garden centerpiece.",
        triangles: 734,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "gobkit-animal013-pack-20261214",
    sourceArchiveSha256:
      "077dc5bda43e6050a35c5efda08b8918b07d8b491cb70053bfaa7d1ca4e02868",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/animated-supply/visual-review.json",
    browserReportSha256:
      "84d4d1e1b3e018b6835cddd7be65049163aace2c0e1eea7e99cf74f6bab7e2b3",
    contactSheetSha256:
      "4cc7d38f05445fbdbc2c9bdc672fa21e993e617623f385b12edf30c4e1af96bd",
    closeupReport: "replacements",
    candidates: [
      {
        asset: {
          id: "gobkit.animal013.barnowl",
          sha256:
            "9bc5c2d1197cbcc5319a55d7538f6cbaeaae58671e048390f52d5ec2367725b2",
        },
        label: "Barn owl",
        focus:
          "Pale facial mask and folded wing panels in a woodland portrait. The sampled source clip is walk.",
        triangles: 520,
        textureCount: 1,
        sourcePoseSamples: 2,
      },
    ],
  },
  {
    sourceId: "kenney-holiday-kit-20261214",
    sourceArchiveSha256:
      "fde4d514d7297388d98058e8933ff614e071886f7ce57f9aea4b00d7698dd769",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-four/visual-review.json",
    browserReportSha256:
      "dd3a45f997f9331dafffb099d94ca9e9c16db515c238c265c4e1d07381deaa3f",
    contactSheetSha256:
      "313ecb9b3e2e76c5ff6dd070e33f00c1cacf8b1fccdff8d84e527f1ce928d82c",
    closeupReport: "replacements",
    candidates: [
      {
        asset: {
          id: "kenney.winter.nutcracker",
          sha256:
            "f352bdca7e1eb7cda55dd4e9c220b5fc8b08ab82346b30e37fb5a07c1cbeff51",
        },
        label: "Festive nutcracker figure",
        focus:
          "Painted uniform, mouth and hat silhouette support a holiday display portrait.",
        triangles: 812,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
      {
        asset: {
          id: "kenney.winter.tree-decorated-snow",
          sha256:
            "ba2bb95195baf556b626c7df61212623d3989a60d6be01c63708d42dac4e9ce8",
        },
        label: "Snowy decorated holiday tree",
        focus:
          "Snow, warm decorations and tiered branches define a snowy village centerpiece.",
        triangles: 810,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-survival-kit-20261214",
    sourceArchiveSha256:
      "c3586341b5932c87eb43d75d915434f47daed168b17ed36a03e8ca9977c7443e",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-four/visual-review.json",
    browserReportSha256:
      "dd3a45f997f9331dafffb099d94ca9e9c16db515c238c265c4e1d07381deaa3f",
    contactSheetSha256:
      "9890538b23ecda15d40efdfcbd33b3542a5934414c34c0bc712b85c7c4cfee32",
    closeupReport: "replacements",
    candidates: [
      {
        asset: {
          id: "kenney.survival.workbench-anvil",
          sha256:
            "5ee49a601d4721de61c6328a0c02ec6fe132344dfbdb59a377b6f19b548445ae",
        },
        label: "Timber anvil workbench",
        focus:
          "Distinct anvil, timber work surface and braces support a workshop inspection shot.",
        triangles: 298,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kenney-space-kit-20261214",
    sourceArchiveSha256:
      "d5d7cdf2635ed5a43a9187deaf409b6f47484e402321128341d3c3698e9ef4d9",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/wave-two/visual-review.json",
    browserReportSha256:
      "f85d3245cec7f3d7bfa1b24ca0605d4fd6e5921da7e06f536ab33aeda4a6bf4b",
    contactSheetSha256:
      "eaf7aaae2d6b91def6e4aca14d9c2ceb53e9bda7127c20d0b2156b7ddaf13557",
    closeupReport: "replacements",
    candidates: [
      {
        asset: {
          id: "kenney.moonbase.satellite-dish-detailed",
          sha256:
            "143dd36b2c427e3201110967a18fd836bc7aa8002dbf3e44efa42c75fbb44ae5",
        },
        label: "Framed lunar satellite dish",
        focus:
          "Reflector ribs and dish mounting frame read against an open lunar skyline.",
        triangles: 390,
        textureCount: 0,
        sourcePoseSamples: 0,
      },
    ],
  },
  {
    sourceId: "kaykit-restaurant-bits-20261214",
    sourceArchiveSha256:
      "5d2ebd136bfe116b78d5e931e0ceb14391fac3dee29e561d962b5fff90101d0a",
    reviewRecord:
      "assets/catalog/admissions/expansion-20261214/visual-review.json",
    browserReportSha256:
      "cfed69173c2dedee28bd01edaeea3b91cb66b1a0765a346defb8c7ddd764e0e0",
    contactSheetSha256:
      "8aff6e5108f0ecf115fbddd199ce3a36956c869ddfa782adfcb5a8f7039b6f4b",
    closeupReport: "finalist",
    candidates: [
      {
        asset: {
          id: "kaykit.restaurant.kitchentable-sink-large-decorated",
          sha256:
            "7404c13fb9e90d9e02dbb6c2e9b54f4eda80ca36ae980177e5e975428f19dc66",
        },
        label: "Dishwashing station with dishes",
        focus:
          "Basin, dishes and rack form a distinct dishwashing station for a tight kitchen work-area shot.",
        triangles: 2589,
        textureCount: 1,
        sourcePoseSamples: 0,
      },
    ],
  },
] as const;

export const catalogHeroCandidates: readonly CatalogHeroCandidate[] =
  Object.freeze(
    heroEvidenceGroups.flatMap(
      ({
        sourceId,
        sourceArchiveSha256,
        reviewRecord,
        browserReportSha256,
        contactSheetSha256,
        closeupReport,
        candidates,
      }) =>
        candidates.map(({ sourcePoseSamples, ...candidate }) => ({
          ...candidate,
          sourceId,
          sourceArchiveSha256,
          evidence: {
            reviewRecord,
            browserReportSha256,
            contactSheetSha256,
            angles: 3 as const,
            sourcePoseSamples,
            closeup: {
              ...heroCloseupReports[closeupReport],
              views: 2 as const,
              sourcePoseSamples,
            },
          },
          qualification: heroQualification,
        })),
    ),
  );

export function getCatalogHeroCandidate(
  id: string,
): CatalogHeroCandidate | undefined {
  return catalogHeroCandidates.find(({ asset }) => asset.id === id);
}
