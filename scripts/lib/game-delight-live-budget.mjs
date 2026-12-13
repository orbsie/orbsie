import { open } from "node:fs/promises";

export const liveConfig = Object.freeze({
  freeGenerationProvider: "openai",
  freeGenerationModel: "gpt-6-astra",
  freeGenerationReasoningEffort: "low",
  generationMaxTokens: 16384,
  authoringReview: false,
  generationContinuations: false,
});

export const creationCases = Object.freeze(
  [
    {
      id: "night-market",
      kind: "game",
      prompt:
        "Build a 3D night-market maze chase where a lantern cart gathers three stamped passes. Two market inspectors behave differently, and closing a stall shutter changes your safest return route.",
      expected:
        "Three input-earned passes, distinct inspectors, shutter changes the route, win, loss and replay.",
    },
    {
      id: "roof-garden",
      kind: "game",
      prompt:
        "Make a roof garden courier game where wind lifts crates between terraces, a spring ledge crosses the gap, and I must deliver two seeds to different beds.",
      expected:
        "Ride a lift, use the spring ledge, deliver to distinct beds, recover from a fall, and replay.",
    },
    {
      id: "clockwork-theatre",
      kind: "game",
      prompt:
        "Make a small clockwork theatre where I rescue a drummer, use his cue to time a switch, and open the final curtain after a lighting change.",
      expected:
        "Rescuing the drummer changes puzzle state, timing controls access, a muted player can read the cue, and the round can be restarted.",
    },
    {
      id: "tidepool-tea",
      kind: "game",
      prompt:
        "Create a tiny tidepool tea stall. Gather sea herbs, brew two teas for distinct visitors, and improve the stove between waves.",
      expected:
        "Input changes inventory, the two recipes serve distinct visitors, an upgrade affects the next wave, and restarting resets state.",
    },
    {
      id: "courier-model",
      kind: "model",
      prompt:
        "Model a small arcade maze-chase courier figurine with a translucent lantern and no gameplay.",
      expected:
        "Editable original figurine with a distinctive silhouette and an independently editable translucent lantern.",
    },
    {
      id: "little-prince",
      kind: "world",
      prompt:
        "build the littler prince world, with him turning on and off the lights. make it very detailed.",
      expected:
        "Detailed world that saves and reopens, with working light switching and no failed generated geometry.",
    },
  ].map(Object.freeze),
);

export const edits = Object.freeze({
  appearance: Object.freeze({
    id: "lantern-appearance",
    kind: "appearance",
    prompt:
      "Change only this selected lantern to teal (#00bfa6). Preserve its translucency, shape, transforms, and all other objects.",
    expected:
      "The selected lantern changes to teal and its geometry and unrelated scene remain unchanged.",
  }),
  gameplay: Object.freeze({
    id: "grid-step-timing",
    kind: "gameplay",
    prompt:
      "Set the time between grid steps to 0.22 seconds. Preserve all other controls, rules, routes, and objects.",
    expected:
      "Only the existing grid step timing changes to 0.22 seconds and gameplay remains available.",
  }),
});

const allCases = [...creationCases, ...Object.values(edits)];
export const maxRequests = allCases.length;

export function confirmedLiveConfig(config) {
  return Object.entries(liveConfig).every(
    ([key, value]) => config?.[key] === value,
  );
}

export function requestMatchesCase(
  input,
  planned,
  { projectId, selectedId } = {},
) {
  return Boolean(
    allCases.includes(planned) &&
    input?.provider === "free" &&
    (input.key === "" || input.key === undefined) &&
    (input.model === "" || input.model === undefined) &&
    input.prompt === planned.prompt &&
    input.authoringReview === false &&
    input.authoringResume === undefined &&
    Array.isArray(input.project?.entities) &&
    typeof input.project.id === "string" &&
    input.selected === selectedId &&
    (projectId
      ? input.project.id === projectId
      : input.project.revision === 0 && input.project.entities.length === 0),
  );
}

export async function openLiveLedger(path) {
  // Refuse a second process or restart with an already allocated ledger.
  const file = await open(path, "wx", 0o600);
  const used = new Set();
  let poisoned = false;

  return {
    async reserve(planned) {
      if (
        poisoned ||
        !allCases.includes(planned) ||
        used.has(planned.id) ||
        used.size >= maxRequests
      )
        throw Error("live-reservation-denied");
      used.add(planned.id);
      const entry = {
        number: used.size,
        id: planned.id,
        kind: planned.kind,
        startedAt: new Date().toISOString(),
      };
      try {
        await file.appendFile(JSON.stringify(entry) + "\n");
        await file.sync();
      } catch {
        poisoned = true;
        throw Error("live-ledger-unavailable");
      }
      return entry;
    },
    close: () => file.close(),
  };
}
