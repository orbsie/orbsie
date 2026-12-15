// Standalone-player stand-in for editor-only modules that the store loads with
// dynamic import() inside its generation run(): multi-level campaign
// authoring (src/lib/campaign-client.ts) and build-time gameplay verification
// (src/lib/game-verification-browser.ts, src/lib/authoring-playtest.ts). The
// player is read-only and never calls run(), so none of these can be reached.
// If that ever changes they reject loudly instead of silently skipping a check.
import type * as RealAuthoringPlaytest from "@/lib/authoring-playtest";
import type * as RealCampaignClient from "@/lib/campaign-client";
import type * as RealGameVerificationBrowser from "@/lib/game-verification-browser";

function editorOnly(name: string) {
  return new Error(
    `${name} is editor-only and is not part of the standalone player.`,
  );
}

export class CampaignFreeAccessError extends Error {
  constructor(
    readonly code: "FREE_LIMIT_REACHED" | "FREE_PROVIDER_UNAVAILABLE",
    message: string,
  ) {
    super(message);
  }
}

export const createCampaignFromPrompt: typeof RealCampaignClient.createCampaignFromPrompt =
  async () => {
    throw editorOnly("createCampaignFromPrompt");
  };

export const resumeCampaignFromProject: typeof RealCampaignClient.resumeCampaignFromProject =
  async () => {
    throw editorOnly("resumeCampaignFromProject");
  };

export const editCampaignFromPrompt: typeof RealCampaignClient.editCampaignFromPrompt =
  async () => {
    throw editorOnly("editCampaignFromPrompt");
  };

export const verifyGameInBackground: typeof RealGameVerificationBrowser.verifyGameInBackground =
  async () => {
    throw editorOnly("verifyGameInBackground");
  };

export const runAuthoringPlaytest: typeof RealAuthoringPlaytest.runAuthoringPlaytest =
  async () => {
    throw editorOnly("runAuthoringPlaytest");
  };

export const runGameVerification: typeof RealAuthoringPlaytest.runGameVerification =
  async () => {
    throw editorOnly("runGameVerification");
  };
