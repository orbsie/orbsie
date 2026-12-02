# Development model and bounded execution policy

- The project manager leads the six-agent Orbsie team and owns architecture, tickets, shared interfaces, acceptance, integration, and deployment. Review each diff against its reproduction steps and acceptance checks.
- One product manager collects browser evidence for object, world, and game journeys. Use a fixed benchmark set and fresh prompts at release milestones. Report the prompt, artifact or request ID, expected and observed behavior, timing when measured, and user impact.
- Up to four GPT-6.2 Sol engineering agents implement one independent ticket each on separate Git worktrees. Default lanes cover generation and recovery, geometry and materials, gameplay and export, and editor and progress. Reassign an idle engineer to the next independent ticket.
- Inspect relevant source before dispatch. Give each agent a bounded task, owned files, dependencies, and required acceptance evidence. Launch in fresh contexts and keep delegation with the lead. Where the host exposes fewer subagent slots, use separate local Codex worktree sessions with the same assignments.
- Use completion notifications to drive coordination. Astra does useful independent work while the worker runs and does not spin status-only polls or automatic continuation chatter. If explicit tool waiting is necessary, use at most 60 seconds per blocking call and do not start a new turn just to recheck unchanged state.
- Batch fixes and run targeted validation for each change. Reserve full E2E and live model calls for meaningful integration or release milestones; do not repeat green checks unless a relevant change, failure, or new risk justifies them.
- Resume from `docs/development-checkpoint.md` and verify its source against the worktree. Update that compact checkpoint at task handoff; do not copy the conversation into it.
- Use regular processing (`service_tier = "default"`) for development agents, with Fast mode off. Use DeepSeek through the existing OpenRouter connection for authorized live validation. Preserve credential-specific output and spending limits.
- Follow the development execution and quality plan in `prompt.md`. Repository policy cannot disable host-level automatic goal continuation, change subscription accounting, or guarantee a 2x saving; those are external settings and billing behavior.

## Local Blender access

- For asset construction, write a bounded typed modeling job and run `node scripts/run-blender-job.mjs JOB.json NEW_OUTPUT_DIRECTORY`. See `docs/agent-blender-runtime.md` for the schema example and runtime prerequisites.
- Reuse this isolated executor; do not run arbitrary generated Python in a normal Blender session. The command returns `model.glb` and metadata without making model calls.
- Installed-runtime success does not complete the separate portable Blender release requirements in `prompt.md`.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
