/** Worker thread: analyzes one world/viewport capture directory per message. */
import { parentPort } from "node:worker_threads";
import { analyzeWorldViewport } from "./analyze.mjs";

parentPort.on("message", async ({ id, dir }) => {
  try {
    parentPort.postMessage({ id, result: await analyzeWorldViewport(dir) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error?.stack ?? error) });
  }
});
