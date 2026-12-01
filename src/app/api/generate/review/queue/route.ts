import { handleCallback } from "@vercel/queue";
import {
  detachedReviewWakeupSchema,
  processDetachedAuthoringReview,
} from "@/lib/server/durable-authoring-review";

export const runtime = "nodejs";
export const maxDuration = 300;

class ContinueReview extends Error {
  constructor(readonly delaySeconds: number) {
    super("Extended review has another checkpoint.");
  }
}

export const POST = handleCallback(
  async (message) => {
    const wakeup = detachedReviewWakeupSchema.safeParse(message);
    if (!wakeup.success) return;
    const state = await processDetachedAuthoringReview(wakeup.data);
    console.info(
      JSON.stringify({
        event: "authoring-background-delivery",
        jobId: wakeup.data.jobId,
        outcome: state,
      }),
    );
    if (state !== "done") throw new ContinueReview(state === "next" ? 1 : 10);
  },
  {
    visibilityTimeoutSeconds: 310,
    retry: (error) => ({
      afterSeconds: error instanceof ContinueReview ? error.delaySeconds : 15,
    }),
  },
);
