# Clockwork theatre offline replay

The live benchmark generated the clockwork theatre at revision 19. The exported `project.json` matches the saved editor scene, including all eight entities, the environment, and every game rule. The exporter clears the three editor conversation messages. All eight bundled GLBs match their declared lengths and SHA-256 digests. The live harness now compares projects in their JSON representation so optional JavaScript properties with an undefined value cannot cause a false export mismatch.

The replay served the original archive on loopback in Chromium 153 with WebGL at 1280 × 840. Seven trusted pointer clicks drove the puzzle with sound muted. The replay used the player's read-only gameplay observations for score, visibility, and round status, and sampled the rendered WebGL framebuffer to check the cue and wash colors. The loopback server received every asset the player requested. The browser attempted zero external requests and raised zero page errors.

| Action | Observed outcome |
| --- | --- |
| Click the curtain and switch before the rescue, then wait | Score stays 0, cage stays visible, and the red lamp stays on. |
| Click the cage | The cage disappears and the score becomes 1. |
| Click the switch with the red cue | Score stays 1 and the stage wash remains blue. |
| Click the switch with the green cue | Score becomes 2. The green lamp is visible with sound muted. |
| Click the curtain before the stage wash turns gold | Score stays 2 and the curtain stays at its initial height. |
| Click the curtain after the gold wash appears | The curtain lifts. The player displays **Adventure complete** with a final score of 3. |
| Click **Play again** | Score returns to 0 and the cage, closed curtain, red cue, and blue wash return. |

The curtain rose from Y 1.65 to Y 2.687 m before the win. It stayed at 2.687 m 350 ms later, short of the authored Y 2.94 m. The game advances its win countdown on elapsed time and the curtain on simulation time. A slower renderer can reach the win while the curtain is moving. The win and restart both completed in this replay.

Run the [offline replay](../scripts/replay-live-clockwork-theatre.mjs) with the saved scene JSON, the original ZIP, and a new evidence directory. The script verifies the pinned archive hash and writes a report and four screenshots. Its click coordinates are specific to this archive and desktop viewport.

- Scene ID `ed4a72d2-0f57-4f68-8225-a90ae406c3e5`
- Archive SHA-256 `b805d6922da9646b93eadbd90d6d34f1b40837cf0c07c64b5cfc6a1571b7f127`
- Runtime SHA-256 `9e2a4a3a613d4ba619bd41bec72244cec252b0f455740e2a7166011dca613184`
