// Each row gives the ID, label, family, search tags, low/high albedo, repeat
// distance in meters, roughness, metalness, and relief pattern.
export const collectionPatterns = [
  // Terrain and trails
  ["black-garden-loam", "Black Garden Loam", "earth", ["soil", "dirt", "garden", "planting", "ground"], "#231b16", "#5e4733", 0.95, 0.96, 0, "earth"],
  ["dry-playa-mud", "Dry Playa Mud", "earth", ["cracked", "desert", "mud", "salt flat", "dry lake"], "#8b7259", "#c8ad8c", 1.1, 0.98, 0, "clay"],
  ["ochre-dune-ridges", "Ochre Dune Ridges", "earth", ["desert", "windblown", "sand", "dune", "gold"], "#a17139", "#dbb775", 1.15, 0.93, 0, "sand"],
  ["red-canyon-scree", "Red Canyon Scree", "earth", ["gravel", "talus", "rubble", "trail", "desert"], "#713a2c", "#cd7a55", 0.7, 0.94, 0, "aggregate"],
  ["alpine-moss-bed", "Alpine Moss Bed", "earth", ["green", "tundra", "meadow", "groundcover", "forest"], "#344128", "#80913e", 0.75, 0.94, 0, "moss"],
  ["heathland-peat-bank", "Heathland Peat Bank", "earth", ["peat", "soil", "bog", "bank", "layered"], "#26231d", "#766044", 1.1, 0.97, 0, "strata"],
  ["gray-volcanic-lapilli", "Gray Volcanic Lapilli", "earth", ["lava", "ash", "gravel", "cinders", "volcano"], "#272727", "#67625e", 0.55, 0.98, 0, "pebbles"],
  ["raked-shell-sand", "Raked Shell Sand", "earth", ["sand", "garden", "path", "beach", "cream"], "#a79b7f", "#e0d3ab", 0.85, 0.94, 0, "raked"],

  // Quarried stone and exposed bedrock
  ["banded-canyon-sandstone", "Banded Canyon Sandstone", "stone", ["rock", "sediment", "cliff", "sandstone", "strata"], "#7d4733", "#cc925b", 1.75, 0.88, 0, "strata"],
  ["deep-gray-mica-schist", "Deep Gray Mica Schist", "stone", ["rock", "mineral", "cleavage", "layered", "gray"], "#39363b", "#817c84", 1.15, 0.73, 0, "slate"],
  ["ivory-marble-gray-veins", "Ivory Marble with Gray Veins", "stone", ["marble", "veins", "honed", "countertop", "white"], "#dfd7c6", "#656b74", 1.65, 0.32, 0, "marble"],
  ["honeycombed-limestone", "Honeycombed Limestone", "stone", ["rock", "limestone", "porous", "cave", "beige"], "#947f61", "#cab087", 0.7, 0.89, 0, "travertine"],
  ["black-pitted-pumice", "Black Pitted Pumice", "stone", ["volcanic", "rock", "porous", "matte", "black"], "#222125", "#605959", 0.48, 0.93, 0, "casting"],
  ["pink-granite-spall", "Pink Granite Spall", "stone", ["granite", "rock", "crystalline", "speckled", "pink"], "#695455", "#d59e8e", 0.65, 0.87, 0, "aggregate"],
  ["lichen-covered-granite", "Lichen-Covered Granite", "stone", ["outcrop", "lichen", "mottled", "rock", "yellow green"], "#414536", "#bcc46a", 0.85, 0.94, 0, "lichen"],
  ["fractured-black-obsidian", "Fractured Black Obsidian", "stone", ["volcanic", "glass", "rock", "black", "fractured"], "#191923", "#555364", 0.6, 0.29, 0, "ice"],

  // Streets, courtyards, and building facades
  ["charcoal-running-bond-brick", "Charcoal Running Bond Brick", "masonry", ["brick", "wall", "facade", "mortar", "industrial"], "#2e2928", "#665852", 1.45, 0.86, 0, "coursed"],
  ["sandstone-cobbled-lane", "Sandstone Cobbled Lane", "masonry", ["cobble", "pavers", "road", "old town", "stone"], "#6c6255", "#ad9577", 1.45, 0.9, 0, "pebbles"],
  ["clinker-courtyard-chevron", "Clinker Courtyard Chevron", "masonry", ["brick", "clay", "paver", "courtyard", "diagonal"], "#6f392a", "#b66a4c", 1.25, 0.88, 0, "chevron"],
  ["castle-flagstone", "Castle Flagstone", "masonry", ["flagstone", "medieval", "floor", "ruin", "stone"], "#343d3b", "#757c72", 2.0, 0.87, 0, "slate"],
  ["brick-herringbone-walkway", "Brick Herringbone Walkway", "masonry", ["brick", "garden path", "herringbone", "terra cotta", "pavers"], "#995646", "#dca687", 1.8, 0.86, 0, "herringbone"],
  ["sand-lime-checker-paving", "Sand-Lime Checker Paving", "masonry", ["checkerboard", "plaza", "patio", "floor", "pavers"], "#564f48", "#bcb099", 1.9, 0.81, 0, "checker"],
  ["gray-hex-sidewalk-pavers", "Gray Hex Sidewalk Pavers", "masonry", ["sidewalk", "hexagon", "concrete", "pavers", "city"], "#58595a", "#979891", 1.7, 0.86, 0, "hex"],
  ["courtyard-pebble-mosaic", "Courtyard Pebble Mosaic", "masonry", ["mosaic", "courtyard", "paving", "stone", "inlay"], "#565044", "#c3af8c", 1.25, 0.83, 0, "mosaic"],

  // Composite surfaces and civil works
  ["porous-volcanic-concrete", "Porous Volcanic Concrete", "aggregate", ["concrete", "pumice", "porous", "cement", "wall"], "#5b5b52", "#a8a89c", 0.9, 0.93, 0, "casting"],
  ["polished-oyster-terrazzo", "Polished Oyster Terrazzo", "aggregate", ["terrazzo", "composite", "floor", "chips", "lobby"], "#a39c94", "#e0d9ca", 0.7, 0.38, 0, "terrazzo"],
  ["red-running-track-granules", "Red Running Track Granules", "aggregate", ["sport", "track", "stadium", "rubber", "red"], "#6e3029", "#ba5c4f", 0.45, 0.93, 0, "aggregate"],
  ["smooth-concrete-screed", "Smooth Concrete Screed", "aggregate", ["cement", "concrete", "warehouse", "floor", "troweled"], "#757672", "#b2b5ad", 1.65, 0.63, 0, "plaster"],
  ["rammed-earth-formwork", "Rammed Earth Formwork", "aggregate", ["earth", "clay", "layered", "wall", "architecture"], "#8c674f", "#c19b75", 1.6, 0.94, 0, "strata"],
  ["hairline-cracked-cement", "Hairline-Cracked Cement", "aggregate", ["cement", "concrete", "crack", "weathered", "pavement"], "#625d55", "#aaa296", 1.3, 0.88, 0, "crackle"],
  ["bound-pebble-paving", "Bound Pebble Paving", "aggregate", ["resin", "gravel", "pebble", "landscape", "path"], "#615347", "#bda58b", 0.7, 0.77, 0, "pebbles"],
  ["engineered-cork-flooring", "Engineered Cork Flooring", "aggregate", ["cork", "floor", "acoustic", "composite", "interior"], "#745331", "#b2854d", 0.58, 0.66, 0, "cork"],

  // Furniture, veneers, flooring, and timber cladding
  ["oiled-teak-grain", "Oiled Teak Grain", "wood", ["teak", "deck", "woodgrain", "furniture", "oiled"], "#523421", "#b57b42", 0.72, 0.53, 0, "grain"],
  ["limed-oak-parquet-chevron", "Limed Oak Chevron Parquet", "wood", ["oak", "parquet", "floor", "chevron", "bleached"], "#97866f", "#d7c6a3", 1.15, 0.6, 0, "chevron"],
  ["wide-aged-fir-boards", "Wide Aged Fir Boards", "wood", ["fir", "planks", "floor", "reclaimed", "cabin"], "#493c2e", "#9e8260", 2.2, 0.78, 0, "plank"],
  ["charred-cedar-cladding", "Charred Cedar Cladding", "wood", ["cedar", "burnt", "shou sugi ban", "facade", "black"], "#201d1c", "#56413a", 1.1, 0.89, 0, "bark"],
  ["maple-veneered-cabinet", "Maple Cabinet Veneer", "wood", ["maple", "veneer", "cabinet", "pale", "furniture"], "#ae8a5d", "#ead3a4", 0.82, 0.58, 0, "quartersawn"],
  ["lathe-turned-birch", "Lathe-Turned Birch", "wood", ["birch", "turned", "bowl", "circular", "woodworking"], "#947553", "#dcc19a", 0.35, 0.56, 0, "turned"],
  ["fluted-walnut-paneling", "Fluted Walnut Paneling", "wood", ["walnut", "ribbed", "fluted", "joinery", "wall"], "#39251f", "#986849", 0.64, 0.59, 0, "rib"],
  ["smoked-bamboo-staves", "Smoked Bamboo Staves", "wood", ["bamboo", "staves", "screen", "slats", "brown"], "#483022", "#a47747", 0.9, 0.72, 0, "reeds"],

  // Vegetation, bark, and leaf reliefs
  ["deep-grooved-pine-bark", "Deep-Grooved Pine Bark", "botanical", ["bark", "tree", "pine", "trunk", "forest"], "#3e2a22", "#917057", 0.78, 0.95, 0, "bark"],
  ["silver-birch-ridges", "Silver Birch Ridges", "botanical", ["bark", "tree", "birch", "white", "trunk"], "#756d5d", "#d9cdb8", 0.55, 0.88, 0, "strata"],
  ["yellow-crustose-lichen", "Yellow Crustose Lichen", "botanical", ["lichen", "encrusted", "rock", "yellow", "mottled"], "#5a5034", "#ceae46", 0.42, 0.94, 0, "lichen"],
  ["velvety-moss-cushions", "Velvety Moss Cushions", "botanical", ["moss", "forest", "groundcover", "green", "flora"], "#26361f", "#74a34e", 0.46, 0.92, 0, "moss"],
  ["waxed-tropical-leaf", "Waxed Tropical Leaf", "botanical", ["leaf", "veins", "foliage", "jungle", "green"], "#234429", "#80ab51", 0.44, 0.47, 0, "leaf"],
  ["ginkgo-leaf-imprint", "Ginkgo Leaf Imprint", "botanical", ["ginkgo", "leaf", "embossed", "botanical", "decorative panel"], "#3d5653", "#a7b791", 0.62, 0.58, 0, "ginkgo-mask"],
  ["bound-marsh-reeds", "Bound Marsh Reeds", "botanical", ["reed", "thatch", "marsh", "straw", "screen"], "#5b5737", "#b6a36c", 0.82, 0.86, 0, "reeds"],
  ["compressed-bark-chips", "Compressed Bark Chips", "botanical", ["bark", "mulch", "garden", "wood chips", "groundcover"], "#412820", "#9a6c4f", 0.54, 0.94, 0, "cork"],

  // Water, ice, snow, and shoreline
  ["shallow-lagoon-ripples", "Shallow Lagoon Ripples", "water", ["water", "lagoon", "sea", "wave", "turquoise"], "#236161", "#64baa9", 1.25, 0.25, 0, "water"],
  ["stormwater-chop", "Stormwater Chop", "water", ["water", "waves", "storm", "ocean", "gray blue"], "#273743", "#637888", 2.1, 0.39, 0, "water"],
  ["black-pond-ice", "Black Pond Ice", "water", ["ice", "winter", "pond", "frozen", "fracture"], "#23343e", "#849aa5", 1.5, 0.24, 0, "ice"],
  ["packed-ski-snow", "Packed Ski Snow", "water", ["snow", "winter", "slope", "white", "packed"], "#b5c8d6", "#f2f3ef", 1.0, 0.85, 0, "snow"],
  ["low-tide-sand-ripples", "Low-Tide Sand Ripples", "water", ["sand", "tidal", "beach", "wet", "coast"], "#6e6250", "#b9a380", 0.8, 0.7, 0, "sand"],
  ["tidal-silt-crust", "Tidal Silt Crust", "water", ["silt", "mudflat", "coast", "dried", "cracked"], "#5c554b", "#998c73", 0.72, 0.86, 0, "clay"],
  ["wet-black-shingle", "Wet Black Shingle", "water", ["pebbles", "beach", "gravel", "shore", "black"], "#20262b", "#657783", 0.55, 0.48, 0, "pebbles"],
  ["salt-crystal-shoreline", "Salt Crystal Shoreline", "water", ["salt", "coast", "crust", "mineral", "white"], "#aaad9d", "#e9e4d0", 0.58, 0.83, 0, "aggregate"],

  // Ceramic floors, tilework, and glazes
  ["cream-zellige-squares", "Cream Zellige Squares", "glaze", ["zellige", "ceramic", "tile", "square", "backsplash"], "#a39980", "#e8daba", 0.4, 0.33, 0, "tile"],
  ["smoke-blue-crackle-enamel", "Smoke Blue Crackle Enamel", "glaze", ["glaze", "ceramic", "crazing", "pottery", "blue"], "#363e52", "#7c9ab0", 0.33, 0.28, 0, "crackle"],
  ["plum-glazed-fan-tiles", "Plum Glazed Fan Tiles", "glaze", ["glaze", "fishscale", "scallop", "ceramic", "purple"], "#362238", "#a56383", 0.68, 0.35, 0, "glazed-scale"],
  ["ivory-charcoal-checker-tile", "Ivory and Charcoal Checker Tile", "glaze", ["checkerboard", "period", "tile", "floor", "monochrome"], "#292d2e", "#e2ddca", 1.45, 0.42, 0, "checker"],
  ["sea-glass-mosaic-tile", "Sea Glass Mosaic Tile", "glaze", ["mosaic", "pool", "glass", "tile", "aqua"], "#266b6f", "#99c8ba", 0.35, 0.32, 0, "mosaic"],
  ["graphite-porcelain-hex-tile", "Graphite Porcelain Hex Tile", "glaze", ["porcelain", "hexagon", "tile", "bathroom", "black"], "#2d3033", "#686967", 0.66, 0.43, 0, "hex"],
  ["unglazed-wheel-thrown-clay", "Unglazed Wheel-Thrown Clay", "glaze", ["pottery", "earthenware", "ceramic", "clay", "vessel"], "#965f44", "#cd9566", 0.32, 0.86, 0, "turned"],
  ["fluted-ochre-ceramic", "Fluted Ochre Ceramic", "glaze", ["ceramic", "ochre", "ribbed", "fluted", "wall tile"], "#8e582a", "#dba653", 0.5, 0.42, 0, "rib"],

  // Walls, coatings, and decorative finishes
  ["powder-blue-limewash", "Powder Blue Limewash", "paint", ["limewash", "blue", "wall", "chalk", "interior"], "#6d8d9b", "#bbd1d2", 1.25, 0.95, 0, "wash"],
  ["rose-marmorino-plaster", "Rose Marmorino Plaster", "paint", ["plaster", "venetian", "troweled", "wall", "pink"], "#a47469", "#e5b6a0", 1.35, 0.65, 0, "plaster"],
  ["chipped-barn-red-paint", "Chipped Barn Red Paint", "paint", ["chipped", "red", "barn", "paint", "weathered"], "#735849", "#aa493e", 0.85, 0.73, 0, "paint"],
  ["antique-ivory-crazed-lacquer", "Antique Ivory Crazed Lacquer", "paint", ["lacquer", "crackle", "furniture", "antique", "ivory"], "#937e62", "#dbcca7", 0.45, 0.49, 0, "crackle"],
  ["cream-dash-stucco", "Cream Dash Stucco", "paint", ["stucco", "pebble dash", "wall", "facade", "cream"], "#a49576", "#d9ceaf", 1.0, 0.94, 0, "aggregate"],
  ["damp-cellar-plaster", "Damp Cellar Plaster", "paint", ["plaster", "cellar", "stained", "wall", "aged"], "#534f3a", "#b3a589", 1.4, 0.86, 0, "lichen"],
  ["powder-coated-charcoal", "Powder-Coated Charcoal", "paint", ["powder coat", "metal coating", "matte", "cabinet", "dark"], "#272b30", "#64676a", 0.38, 0.7, 0, "casting"],
  ["corded-lime-plaster", "Corded Lime Plaster", "paint", ["plaster", "scored", "textured", "wall", "lime"], "#a69c84", "#e0d2b3", 1.15, 0.92, 0, "raked"],

  // Metals for hardware, structural parts, and ornament
  ["brushed-gunmetal-titanium", "Brushed Gunmetal Titanium", "metal", ["titanium", "brushed", "hardware", "gunmetal", "dark"], "#424d57", "#8f9da6", 0.48, 0.42, 1, "brush"],
  ["hand-planished-pewter", "Hand-Planished Pewter", "metal", ["pewter", "hammered", "dimpled", "silver", "hardware"], "#626968", "#aeb8b3", 0.32, 0.54, 1, "hammer"],
  ["machined-stainless-rings", "Machined Stainless Rings", "metal", ["steel", "machined", "lathe", "circular", "tooling"], "#677278", "#c4cace", 0.38, 0.35, 1, "turned"],
  ["sand-cast-brass", "Sand-Cast Brass", "metal", ["brass", "casting", "pitted", "foundry", "gold"], "#665033", "#bfa067", 0.4, 0.62, 1, "casting"],
  ["weathered-copper-flashing", "Weathered Copper Flashing", "metal", ["copper", "verdigris", "patina", "roof", "flashing"], "#573626", "#b66b41", 1.0, 0.56, 1, "patina"],
  ["aluminum-diamond-walkplate", "Aluminum Diamond Walkplate", "metal", ["aluminum", "tread", "walkway", "utility", "nonslip"], "#596571", "#abb8bd", 0.65, 0.5, 1, "tread"],
  ["perforated-stainless-mesh", "Perforated Stainless Mesh", "metal", ["steel", "perforated", "grille", "vent", "sheet"], "#38464c", "#aeb9bd", 0.46, 0.46, 1, "perforated"],
  ["scored-zinc-sheet", "Scored Zinc Sheet", "metal", ["zinc", "cross brushed", "metal", "roofing", "gray"], "#5b6a6e", "#a6b1ad", 0.78, 0.61, 1, "cross-brush"],

  // Elastomers, grip pads, and molded plastics
  ["neoprene-grip-skin", "Neoprene Grip Skin", "rubber", ["rubber", "neoprene", "matte", "grip", "equipment"], "#222326", "#55545a", 0.2, 0.87, 0, "rubber"],
  ["blue-silicone-ribbing", "Blue Silicone Ribbing", "rubber", ["silicone", "ribbing", "handle", "blue", "flexible"], "#233b56", "#527c9b", 0.22, 0.7, 0, "rib"],
  ["diamond-toolbox-liner", "Diamond Toolbox Liner", "rubber", ["rubber", "diamond", "nonslip", "liner", "workshop"], "#1b2222", "#53625b", 0.46, 0.84, 0, "tread"],
  ["soft-touch-vented-polymer", "Soft-Touch Vented Polymer", "rubber", ["perforated", "polymer", "vent", "grip", "graphite"], "#22272d", "#59616a", 0.3, 0.72, 0, "perforated"],
  ["recycled-gym-floor", "Recycled Gym Floor", "rubber", ["rubber", "crumb", "gym", "flooring", "recycled"], "#2d2f2d", "#777e73", 0.61, 0.92, 0, "aggregate"],
  ["honey-gum-basket-tread", "Honey Gum Basket Tread", "rubber", ["sole", "rubber", "traction", "basketweave", "gum"], "#654322", "#b88145", 0.38, 0.76, 0, "basket"],
  ["zigzag-rain-tread", "Zigzag Rain Tread", "rubber", ["tire", "rubber", "tread", "chevron", "grip"], "#202429", "#52575d", 0.58, 0.82, 0, "chevron"],
  ["embossed-black-vinyl", "Embossed Black Vinyl", "rubber", ["vinyl", "upholstery", "embossed", "black", "marine"], "#222528", "#555454", 0.53, 0.61, 0, "leather"],

  // Apparel, furnishings, and soft goods
  ["coastal-cotton-canvas", "Coastal Cotton Canvas", "textile", ["canvas", "cotton", "cloth", "sail", "natural"], "#88837a", "#c7c6b6", 0.29, 0.92, 0, "weave"],
  ["olive-workwear-twill", "Olive Workwear Twill", "textile", ["twill", "fabric", "olive", "workwear", "cotton"], "#424733", "#81825e", 0.22, 0.92, 0, "twill"],
  ["petrol-blue-velour", "Petrol Blue Velour", "textile", ["velour", "pile", "upholstery", "velvet", "blue"], "#22323c", "#496e77", 0.58, 0.84, 0, "velvet"],
  ["navy-ticking-stripe", "Navy Ticking Stripe", "textile", ["ticking", "stripe", "cotton", "mattress", "blue"], "#323c51", "#b5b3a7", 0.34, 0.87, 0, "stripe"],
  ["chunky-wool-stockinette", "Chunky Wool Stockinette", "textile", ["wool", "knit", "yarn", "sweater", "cream"], "#8f8173", "#d4c5aa", 0.26, 0.94, 0, "knit"],
  ["diamond-quilted-nylon", "Diamond-Quilted Nylon", "textile", ["nylon", "quilt", "padded", "lining", "jacket"], "#38354e", "#796986", 0.43, 0.61, 0, "quilt"],
  ["black-cream-woven-check", "Black and Cream Woven Check", "textile", ["check", "gingham", "cloth", "tablecloth", "two tone"], "#35302d", "#c6ba9f", 0.21, 0.91, 0, "checker"],
  ["coarse-umber-hemp-sack", "Coarse Umber Hemp Sack", "textile", ["hemp", "burlap", "sack", "coarse", "woven"], "#624733", "#a17c56", 0.31, 0.96, 0, "burlap"],

  // Leather goods, luggage, and upholstered furniture
  ["pebbled-saddle-leather", "Pebbled Saddle Leather", "leather", ["saddle", "leather", "grain", "tack", "tan"], "#71401f", "#b77f43", 0.33, 0.58, 0, "leather"],
  ["creased-olive-hide", "Creased Olive Hide", "leather", ["leather", "wrinkles", "upholstery", "hide", "olive"], "#3e422d", "#77744c", 0.62, 0.54, 0, "creases"],
  ["quilted-ivory-upholstery", "Quilted Ivory Upholstery", "leather", ["leather", "quilt", "padded", "upholstery", "cream"], "#9b8b72", "#e1d4b8", 0.57, 0.59, 0, "quilt"],
  ["oxblood-braided-leather", "Oxblood Braided Leather", "leather", ["leather", "braid", "strap", "belt", "red"], "#3f1c25", "#854550", 0.22, 0.51, 0, "braid"],
  ["waxed-black-scale-emboss", "Waxed Black Scale Emboss", "leather", ["leather", "scale", "reptile", "embossed", "black"], "#191c20", "#4c5052", 0.4, 0.42, 0, "scales"],
  ["sandstone-suede-nap", "Sandstone Suede Nap", "leather", ["suede", "nap", "matte", "boot", "tan"], "#8d6e50", "#c8a786", 0.33, 0.93, 0, "velvet"],
  ["basket-stamped-tan-hide", "Basket-Stamped Tan Hide", "leather", ["leather", "basketweave", "embossed", "saddle", "tan"], "#865734", "#cb9158", 0.3, 0.59, 0, "basket"],
  ["perforated-navy-seat-leather", "Perforated Navy Seat Leather", "leather", ["leather", "perforated", "seat", "automotive", "blue"], "#222c3d", "#5b728c", 0.38, 0.57, 0, "perforated"],

  // Natural-fiber panels, mats, rope, and basketry
  ["open-wicker-basketweave", "Open Wicker Basketweave", "woven", ["wicker", "basket", "rattan", "woven", "furniture"], "#76502d", "#c79c60", 0.45, 0.8, 0, "basket"],
  ["braided-sisal-rope", "Braided Sisal Rope", "woven", ["sisal", "rope", "braid", "natural fiber", "rug"], "#766045", "#bb9a67", 0.29, 0.92, 0, "braid"],
  ["rush-tatami-mat", "Rush Tatami Mat", "woven", ["rush", "tatami", "mat", "straw", "floor"], "#6d6b47", "#b4ae76", 0.52, 0.9, 0, "weave"],
  ["palm-thatch-chevron", "Palm Thatch Chevron", "woven", ["thatch", "palm", "roof", "woven", "chevron"], "#635638", "#a58955", 1.2, 0.9, 0, "chevron"],
  ["rough-coir-doormat", "Rough Coir Doormat", "woven", ["coir", "coconut fiber", "doormat", "rug", "coarse"], "#6b4830", "#9c6c42", 0.42, 0.97, 0, "burlap"],
  ["smoked-reed-window-blind", "Smoked Reed Window Blind", "woven", ["reed", "blind", "screen", "woven", "brown"], "#4e3626", "#8d653e", 0.75, 0.82, 0, "reeds"],
  ["charcoal-dyed-jute-twill", "Charcoal-Dyed Jute Twill", "woven", ["jute", "twill", "rug", "woven", "charcoal"], "#3c3831", "#80725f", 0.48, 0.94, 0, "twill"],
  ["striped-seagrass-runner", "Striped Seagrass Runner", "woven", ["seagrass", "stripe", "mat", "rug", "green"], "#5d6546", "#aaa274", 0.67, 0.92, 0, "stripe"],

  // Paper goods, wallcoverings, and cartons
  ["cotton-rag-watercolor-paper", "Cotton Rag Watercolor Paper", "paper", ["paper", "watercolor", "cotton", "artist", "uncoated"], "#bdb7a7", "#eee8d9", 0.32, 0.92, 0, "paper"],
  ["fluted-kraft-cardboard", "Fluted Kraft Cardboard", "paper", ["cardboard", "corrugated", "kraft", "carton", "packaging"], "#765537", "#b58e58", 0.26, 0.9, 0, "rib"],
  ["mottled-vellum-sheet", "Mottled Vellum Sheet", "paper", ["vellum", "parchment", "aged", "book", "writing"], "#a99673", "#e0d1a7", 0.42, 0.85, 0, "wash"],
  ["marbled-indigo-endpaper", "Marbled Indigo Endpaper", "paper", ["marbled paper", "indigo", "endpaper", "bookbinding", "veined"], "#263654", "#b3b4a6", 0.38, 0.76, 0, "marble"],
  ["woven-bookcloth-cover", "Woven Bookcloth Cover", "paper", ["bookcloth", "cover", "binding", "linen", "green"], "#465447", "#7f8265", 0.22, 0.86, 0, "weave"],
  ["gilded-fan-wallpaper", "Gilded Fan Wallpaper", "paper", ["wallpaper", "fan", "art deco", "scallop", "gold"], "#65533c", "#bd975d", 0.78, 0.58, 0, "scales"],
  ["embossed-diamond-paper", "Embossed Diamond Paper", "paper", ["paper", "embossed", "stationery", "diamond", "cream"], "#a79b86", "#dfd3b9", 0.3, 0.86, 0, "quilt"],
  ["faded-striped-wallpaper", "Faded Striped Wallpaper", "paper", ["wallpaper", "stripes", "faded", "vintage", "cream"], "#8a6b62", "#d1b69a", 0.82, 0.83, 0, "stripe"],

  // Electronics enclosures and technical surfaces
  ["jade-etched-circuit-board", "Jade Etched Circuit Board", "electronics", ["circuit", "pcb", "traces", "computer", "green"], "#15382d", "#79a65d", 0.38, 0.58, 0, "circuit"],
  ["black-carbon-fiber-twill", "Black Carbon-Fiber Twill", "electronics", ["carbon fiber", "twill", "composite", "chassis", "black"], "#181b21", "#5d626c", 0.27, 0.39, 0, "twill"],
  ["matte-polymer-control-panel", "Matte Polymer Control Panel", "electronics", ["polymer", "plastic", "matte", "panel", "console"], "#30353b", "#656a6c", 0.41, 0.77, 0, "casting"],
  ["graphite-speaker-grille", "Graphite Speaker Grille", "electronics", ["speaker", "grille", "perforated", "audio", "hardware"], "#262a2e", "#72767a", 0.35, 0.59, 1, "perforated"],
  ["copper-heatsink-fins", "Copper Heatsink Fins", "electronics", ["copper", "heatsink", "ribbed", "computer", "industrial"], "#613420", "#c8864e", 0.33, 0.45, 1, "rib"],
  ["braided-cable-sleeve", "Braided Cable Sleeve", "electronics", ["cable", "braided", "sleeve", "wire", "nylon"], "#29292d", "#666166", 0.15, 0.78, 0, "braid"],
  ["brushed-titanium-faceplate", "Brushed Titanium Faceplate", "electronics", ["titanium", "brushed", "faceplate", "console", "silver"], "#596069", "#a6aab2", 0.46, 0.4, 1, "cross-brush"],
  ["white-ceramic-insulator", "White Ceramic Insulator", "electronics", ["ceramic", "porcelain", "insulator", "electric", "white"], "#ada9a1", "#ebe8dc", 0.28, 0.33, 0, "turned"],

  // Readable graphic patterns for props and game tiles
  ["opal-dragon-scales", "Opal Dragon Scales", "stylized", ["scales", "dragon", "fantasy", "armor", "teal"], "#325356", "#92c4aa", 0.8, 0.51, 0, "scales"],
  ["arcade-neon-circuit", "Arcade Neon Circuit", "stylized", ["circuit", "arcade", "neon", "cyberpunk", "purple"], "#221a3e", "#b568c4", 0.82, 0.59, 0, "circuit"],
  ["brass-contour-inlay", "Brass Contour Inlay", "stylized", ["contour", "engraved", "inlay", "brass", "topographic"], "#463821", "#c89d59", 0.65, 0.49, 1, "contour"],
  ["brass-temple-mosaic", "Brass Temple Mosaic", "stylized", ["mosaic", "temple", "gold", "ornament", "tiles"], "#645033", "#d3ac66", 1.1, 0.52, 1, "mosaic"],
  ["frosted-amethyst-crystal", "Frosted Amethyst Crystal", "stylized", ["crystal", "amethyst", "purple", "fantasy", "fracture"], "#463758", "#b28cc7", 1.35, 0.35, 0, "ice"],
  ["graphite-yellow-chevron", "Graphite and Yellow Chevron", "stylized", ["chevron", "hazard", "industrial", "yellow", "floor"], "#302e2a", "#c79d35", 1.15, 0.71, 0, "chevron"],
  ["starship-hex-panel", "Starship Hex Panel", "stylized", ["hexagon", "sci fi", "panel", "spaceship", "wall"], "#465667", "#92a6b1", 1.1, 0.54, 1, "hex"],
  ["nautical-turquoise-check", "Nautical Turquoise Check", "stylized", ["checkerboard", "turquoise", "nautical", "painted", "retro"], "#286771", "#dbdfbf", 1.0, 0.58, 0, "checker"],
];
