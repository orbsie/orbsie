import { describe, expect, it } from "vitest";
import { assetPromptCatalog } from "../src/lib/asset-catalog";
import { createAssetRetrievalIndex } from "../src/lib/server/asset-retrieval-index";

type Candidate = {
  readonly id: string;
  readonly label: string;
  readonly keywords: readonly string[];
  readonly summary: string;
  readonly useFor: readonly string[];
};

describe("asset retrieval index", () => {
  it("prefers a distinguishing object term over a pack-wide finish tag", () => {
    const panels = Array.from({ length: 20 }, (_, index) => ({
      id: `fixture.panel.${index}`,
      label: "Steel panel",
      keywords: ["polished"],
      summary: "",
      useFor: [],
    }));
    const doorway = {
      id: "fixture.frame.oak",
      label: "Oak frame",
      keywords: ["doorway"],
      summary: "",
      useFor: [],
    };
    expect(
      createAssetRetrievalIndex([...panels, doorway]).search(
        "polished doorway",
        1,
      )[0].id,
    ).toBe(doorway.id);
  });

  it("finds the textured Fly Agaric through hyphen and plural normalization", () => {
    const index = createAssetRetrievalIndex(assetPromptCatalog);

    expect(index.search("textured fly agarics", 3)[0]?.id).toBe(
      "assetquest.mushroom.fly-agaric-basic",
    );
  });

  it("finds a wood bridge by its subject tags", () => {
    const index = createAssetRetrievalIndex(assetPromptCatalog);

    expect(index.search("wood bridges", 3)[0]?.id).toBe(
      "kenney.nature.bridge-wood",
    );
  });

  it("covers multiple requested asset roles in mixed prompts", () => {
    const index = createAssetRetrievalIndex(assetPromptCatalog);

    const topTwo = index.search(
      "textured Fly Agaric mushroom and a wood bridge",
      2,
    );
    expect(topTwo.map(({ id }) => id)).toEqual(
      expect.arrayContaining([
        "assetquest.mushroom.fly-agaric-basic",
        "kenney.nature.bridge-wood",
      ]),
    );
  });

  it("keeps a second explicit role when the first role has many strong matches", () => {
    const candidates: Candidate[] = Array.from({ length: 24 }, (_, i) => ({
      id: `asset.role.dragon-${i}`,
      label: "Scarlet dragon",
      keywords: [],
      summary: "",
      useFor: [],
    }));
    candidates.push({
      id: "asset.role.stone-archway",
      label: "Stone archway",
      keywords: [],
      summary: "",
      useFor: [],
    });

    const topTwo = createAssetRetrievalIndex(candidates).search(
      "scarlet dragon and stone archway",
      2,
    );
    expect(topTwo.map(({ id }) => id)).toEqual([
      "asset.role.dragon-0",
      "asset.role.stone-archway",
    ]);
  });

  it("keeps compound modifiers together when there is no role boundary", () => {
    const candidates: Candidate[] = [
      {
        id: "asset.role.rusted-statue",
        label: "Rusted statue",
        keywords: [],
        summary: "",
        useFor: [],
      },
      {
        id: "asset.role.bronze-arch",
        label: "Bronze arch",
        keywords: [],
        summary: "",
        useFor: [],
      },
    ];

    expect(
      createAssetRetrievalIndex(candidates).search("rusted bronze arch", 2)[0]
        ?.id,
    ).toBe("asset.role.bronze-arch");
  });

  it("prioritizes a full usage alias over crowded partial subject matches", () => {
    const candidates: Candidate[] = Array.from({ length: 24 }, (_, i) => ({
      id: `asset.prop.wooden-item-${i}`,
      label: `Wooden item ${i}`,
      keywords: [],
      summary: "",
      useFor: [],
    }));
    candidates.push({
      id: "asset.prop.crossing",
      label: "Arched crossing",
      keywords: [],
      summary: "",
      useFor: ["footbridge"],
    });
    expect(
      createAssetRetrievalIndex(candidates).search("wooden footbridges", 1)[0]
        ?.id,
    ).toBe("asset.prop.crossing");
  });

  it("covers separate asset roles through curated alternate names", () => {
    const candidates = [
      { id: "fixture.props.sofa", label: "Sofa", keywords: ["seat"] },
      { id: "fixture.props.wrench", label: "Wrench", keywords: ["tool"] },
      {
        id: "fixture.props.life-jacket",
        label: "Life jacket",
        keywords: ["water"],
      },
      {
        id: "fixture.props.gate-latch",
        label: "Gate latch",
        keywords: ["hardware"],
      },
      {
        id: "fixture.props.cupboard",
        label: "Cupboard",
        keywords: ["cabinet"],
      },
    ].map((candidate) => ({ ...candidate, summary: "", useFor: [] }));
    const index = createAssetRetrievalIndex(candidates);
    expect(index.search("settee; spanner; life vest; gate catch", 4)).toEqual(
      expect.arrayContaining(candidates.slice(0, 4)),
    );
    expect(index.search("sofa", 1)).toEqual([candidates[0]]);
  });

  it("returns no results for irrelevant or non-useful queries", () => {
    const index = createAssetRetrievalIndex(assetPromptCatalog);

    expect(index.search("unrelated quantum teapot", 5)).toEqual([]);
    expect(index.search("A detailed trilobite fossil", 5)).toEqual([]);
    expect(index.search("detailed bush", 5)[0]?.id).toBe(
      "kenney.nature.bush-detailed",
    );
    expect(index.search("and the with", 5)).toEqual([]);
    expect(index.search("tree", 0)).toEqual([]);
  });

  it("does not return prose-only or partial ID matches", () => {
    const index = createAssetRetrievalIndex([
      {
        id: "kenney.nature.special-object",
        label: "Plain item",
        keywords: ["prop"],
        summary: "A distant arch appears in the painted background.",
        useFor: [],
      },
    ]);

    expect(index.search("arch", 5)).toEqual([]);
    expect(index.search("kenney", 5)).toEqual([]);
  });

  it("uses style modifiers to rank a matched subject without admitting unrelated objects", () => {
    const index = createAssetRetrievalIndex([
      {
        id: "fixture.trim.plain",
        label: "Ribbed facade panel",
        keywords: ["cladding"],
        summary: "",
        useFor: [],
      },
      {
        id: "fixture.trim.detailed",
        label: "Detailed ribbed facade panel",
        keywords: ["detailed", "facade cladding"],
        summary: "",
        useFor: ["stylized"],
      },
    ]);

    expect(index.search("a detailed trilobite fossil", 12)).toEqual([]);
    expect(index.search("stylized trilobite fossil", 12)).toEqual([]);
    expect(index.search("detailed", 12)).toEqual([]);
    expect(index.search("detailed ribbed facade panel", 12)[0]?.id).toBe(
      "fixture.trim.detailed",
    );
    expect(index.search("fixture.trim.detailed", 12)[0]?.id).toBe(
      "fixture.trim.detailed",
    );
  });

  it("ranks exact IDs and subject tags above incidental summary mentions", () => {
    const candidates: Candidate[] = [
      {
        id: "asset.misc.decorative",
        label: "Decorative prop",
        keywords: ["prop"],
        summary: "A crimson vessel is painted on the wall behind it.",
        useFor: [],
      },
      {
        id: "asset.special.crimson-vessel",
        label: "Vessel / Crimson",
        keywords: ["crimson vessel"],
        summary: "A small red container.",
        useFor: [],
      },
      {
        id: "asset.id.exact-match",
        label: "Unrelated object",
        keywords: [],
        summary: "",
        useFor: [],
      },
    ];
    const index = createAssetRetrievalIndex(candidates);

    expect(index.search("crimson vessel", 3)[0]?.id).toBe(
      "asset.special.crimson-vessel",
    );
    expect(index.search("asset.id.exact-match", 3)[0]?.id).toBe(
      "asset.id.exact-match",
    );
  });

  it("ranks a strong match in a large synthetic corpus", () => {
    const candidates: Candidate[] = Array.from({ length: 2500 }, (_, i) => ({
      id: `asset.synthetic.${i}`,
      label: `Utility / object ${i}`,
      keywords: ["utility", "object"],
      summary: "A useful object for general decoration.",
      useFor: ["decoration"],
    }));
    candidates.push({
      id: "asset.synthetic.astral-compass",
      label: "Compass / Astral",
      keywords: ["astral", "compass"],
      summary: "A navigational instrument.",
      useFor: ["navigation"],
    });
    candidates.unshift({
      id: "asset.synthetic.wall-art",
      label: "Wall art",
      keywords: ["decoration"],
      summary: "A painting of an astral compass.",
      useFor: [],
    });
    const index = createAssetRetrievalIndex(candidates);

    expect(index.search("astral compass", 5)[0]?.id).toBe(
      "asset.synthetic.astral-compass",
    );
  });

  it("keeps exact catalog IDs distinct from inflected text matches", () => {
    const candidates = ["bush", "bushes"].map((label) => ({
      id: `asset.prop.${label}`,
      label,
      keywords: [],
      summary: "",
      useFor: [],
    }));
    expect(
      createAssetRetrievalIndex(candidates).search(
        "Place asset.prop.bushes.",
        1,
      ),
    ).toEqual([candidates[1]]);
  });

  it("keeps bounded context from the end of long prompts and normalizes sibilant plurals", () => {
    const index = createAssetRetrievalIndex([
      {
        id: "asset.geometry.arch",
        label: "Arch",
        keywords: ["arch"],
        summary: "A curved structure.",
        useFor: [],
      },
      {
        id: "asset.geometry.box",
        label: "Box",
        keywords: ["box"],
        summary: "A simple container.",
        useFor: [],
      },
    ]);

    expect(index.search("arches", 2)[0]?.id).toBe("asset.geometry.arch");
    expect(
      index.search(`${"ordinary words ".repeat(300)}arches`, 2)[0]?.id,
    ).toBe("asset.geometry.arch");
    expect(index.search("boxes", 2)[0]?.id).toBe("asset.geometry.box");
  });

  it("keeps ties in input order and caps results at twelve", () => {
    const tied: Candidate[] = ["first", "second"].map((name) => ({
      id: `asset.tie.${name}`,
      label: "Lantern",
      keywords: ["lantern"],
      summary: "A small light.",
      useFor: [],
    }));
    const many = Array.from({ length: 20 }, (_, i) => ({
      id: `asset.lantern.${i}`,
      label: `Lantern ${i}`,
      keywords: ["lantern"],
      summary: "A small light.",
      useFor: [],
    }));

    expect(
      createAssetRetrievalIndex(tied)
        .search("lantern", 2)
        .map(({ id }) => id),
    ).toEqual(["asset.tie.first", "asset.tie.second"]);
    expect(createAssetRetrievalIndex(many).search("lantern", 100)).toHaveLength(
      12,
    );
  });

  it("matches common morphological inflections without admitting noise modifiers", () => {
    const candidates: Candidate[] = [
      {
        id: "fixture.harbor.dock",
        label: "Wooden dock platform with mooring posts",
        keywords: ["harbor", "coastal"],
        summary: "A timber dock.",
        useFor: [],
      },
      {
        id: "fixture.town.tower",
        label: "Support tower",
        keywords: ["landmark", "tower"],
        summary: "A tall landmark tower.",
        useFor: ["landmark"],
      },
    ];
    const index = createAssetRetrievalIndex(candidates);

    expect(index.search("start and finish docking landmark", 2)[0]?.id).toBe(
      "fixture.harbor.dock",
    );
    expect(index.search("five red visible landmarks", 5)).toEqual([]);
  });

  it("keeps living cube-style animals out of geometric cube searches", () => {
    const candidates: Candidate[] = [
      {
        id: "fixture.pets.cube-beaver",
        label: "Cube beaver",
        keywords: ["Beaver", "animated animal", "cube-shaped animal"],
        summary: "A blocky beaver pet.",
        useFor: [],
      },
      {
        id: "fixture.props.wood-crate",
        label: "Wood crate",
        keywords: ["crate", "box"],
        summary: "A solid wooden crate.",
        useFor: [],
      },
    ];
    const index = createAssetRetrievalIndex(candidates);

    expect(index.search("two movable weighted cubes", 2)[0]?.id).toBe(
      "fixture.props.wood-crate",
    );
    expect(index.search("beaver", 2)[0]?.id).toBe("fixture.pets.cube-beaver");
  });

  it("covers multi-role token matches and keeps directional expansions one-way", () => {
    const candidates: Candidate[] = [
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `fixture.char.${i}`,
        label: `Character ${i}`,
        keywords: ["character"],
        summary: "",
        useFor: [],
      })),
      {
        id: "fixture.animal.crab",
        label: "Crab",
        keywords: ["crab", "animal"],
        summary: "",
        useFor: [],
      },
      {
        id: "fixture.marker.flag",
        label: "Flag",
        keywords: ["flag"],
        summary: "",
        useFor: [],
      },
      {
        id: "fixture.item.key",
        label: "Metal key",
        keywords: ["key"],
        summary: "",
        useFor: [],
      },
      {
        id: "fixture.item.chest",
        label: "Treasure chest",
        keywords: ["treasure", "chest"],
        summary: "",
        useFor: [],
      },
    ];
    const index = createAssetRetrievalIndex(candidates);

    const rangerTop = index
      .search("small crab character and return marker", 3)
      .map(({ id }) => id);
    expect(rangerTop).toEqual(
      expect.arrayContaining(["fixture.animal.crab", "fixture.marker.flag"]),
    );

    const treasureTop = index.search("treasure", 3).map(({ id }) => id);
    expect(treasureTop).toEqual(["fixture.item.chest"]);
  });

  it("disambiguates garden beds, fish schools, and marine piers by query context", () => {
    const candidates: Candidate[] = [
      {
        id: "fixture.furniture.double-bed",
        label: "Double bed",
        keywords: ["bed", "bedroom", "furniture"],
        summary: "A wooden sleeping bed.",
        useFor: [],
      },
      {
        id: "fixture.garden.planter-box",
        label: "Garden planter box",
        keywords: ["planter box", "garden"],
        summary: "A raised garden planter.",
        useFor: [],
      },
      {
        id: "fixture.garden.sprinkler",
        label: "Garden sprinkler",
        keywords: ["garden sprinkler", "irrigation"],
        summary: "Watering sprinkler.",
        useFor: [],
      },
      {
        id: "fixture.classroom.schooldesk",
        label: "School desk",
        keywords: ["school", "desk", "classroom"],
        summary: "A wooden classroom desk.",
        useFor: [],
      },
      {
        id: "fixture.ocean.bluetang",
        label: "Blue tang",
        keywords: ["tang", "fish", "animated creature"],
        summary: "A reef fish.",
        useFor: [],
      },
      {
        id: "fixture.road.bridge-pier",
        label: "Bridge pier",
        keywords: ["bridge pier", "bridge pillar"],
        summary: "An overpass concrete pier.",
        useFor: [],
      },
      {
        id: "fixture.harbor.dock-platform",
        label: "Wooden dock platform",
        keywords: ["dock", "harbor"],
        summary: "A wooden boat dock.",
        useFor: [],
      },
    ];
    const index = createAssetRetrievalIndex(candidates);

    expect(
      index.search("two beds with visible water activity", 2)[0]?.id,
    ).toBe("fixture.garden.sprinkler");
    expect(index.search("bedroom double bed", 2)[0]?.id).toBe(
      "fixture.furniture.double-bed",
    );
    expect(index.search("visibly moving coordinated school", 2)[0]?.id).toBe(
      "fixture.ocean.bluetang",
    );
    expect(index.search("classroom school desk", 2)[0]?.id).toBe(
      "fixture.classroom.schooldesk",
    );
    expect(
      index.search("pier start and finish docking landmark", 2)[0]?.id,
    ).toBe("fixture.harbor.dock-platform");
  });

  it("downweights subordinate unlock clauses and deduplicates repeated query tokens", () => {
    const candidates: Candidate[] = [
      {
        id: "fixture.station.gate-frame",
        label: "Hexagonal gate frame",
        keywords: ["gate frame", "portal"],
        summary: "Open ring exit gate.",
        useFor: [],
      },
      {
        id: "fixture.loot.crystal",
        label: "Crystal",
        keywords: ["crystal", "gem"],
        summary: "Collectible crystal.",
        useFor: [],
      },
      {
        id: "fixture.factory.beacon",
        label: "Orange factory beacon",
        keywords: ["beacon", "factory"],
        summary: "Warning beacon.",
        useFor: [],
      },
      {
        id: "fixture.city.traffic-light",
        label: "Traffic signal",
        keywords: ["signal", "light"],
        summary: "Road signal.",
        useFor: [],
      },
    ];
    const index = createAssetRetrievalIndex(candidates);

    expect(
      index.search("ring exit locked until five crystals", 2)[0]?.id,
    ).toBe("fixture.station.gate-frame");
    expect(index.search("beacon external beacon", 2)[0]?.id).toBe(
      "fixture.factory.beacon",
    );
  });
});
