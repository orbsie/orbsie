# Game system recipes

`build_game_system` compiles one recipe into an ordinary `set_game` program. It replaces the previous program and uses the same save, Play and export paths. Build the referenced entities and finish their geometry first. A grid game can set its starting cell with `set_grid_spawn` after compiling the recipe.

This recipe lets the player pick up a pass and use it to cross a gate.

```json
{
  "type": "build_game_system",
  "recipe": {
    "id": "maze",
    "instructions": "Pick up the brass pass and cross the gate to reach the dock.",
    "controller": {
      "type": "grid",
      "cellSize": 1,
      "stepSeconds": 0.15,
      "repeat": "press"
    },
    "signals": [{ "type": "collect", "id": "pass", "entityId": "pass-object" }],
    "blockers": [
      { "id": "gate", "entityId": "gate-object", "requires": ["pass"] }
    ],
    "exit": { "entityId": "dock-object", "requires": ["pass"] }
  }
}
```

## Recipe fields

| Field                                 | Behavior                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `signals`                             | `collect` grants an inventory token and one score point on the first pickup. Use an object with `collect` behavior. A `switch` grants its token on `via: "touch"` or `via: "click"`, after all its optional `requires` tokens have been earned. `activeColor` can mark the activated state. A missed attempt requires another touch or click. |
| `blockers`                            | Each `{ id, entityId, requires }` hides its entity for the round once every required token has been earned. Start with a visible `solid` entity positioned to block the intended passage. Hidden entities are removed from the player and steering collision geometry.                                                                        |
| `checkpoints`                         | `initial` names an entry in `points`. Each `{ id, entityId, spawn }` selects that checkpoint on contact. The initial point may omit `entityId`. Each `{ id, entityId }` in `hazards` relocates the player to the last reached checkpoint, with `initial` as the fallback. Checkpoint spawns are world-space player center positions.          |
| `opponents`                           | A `patrol` follows a repeating `patrol: { points, duration }` track. A `pursuit` starts on that track, then follows the player once the signal named by `after` is earned. Both types need `onContact: "lose"` or `"respawn"`. The respawn option requires checkpoints.                                                                       |
| `exit`                                | `{ entityId, requires }` wins on contact when every listed token has been earned. Omit `requires` for an immediately available goal. Put the goal far enough from spawn to require play.                                                                                                                                                      |
| `spawn`, `controller`, `instructions` | These optional fields have the same format as `set_game`. Omit `controller` for standard movement or specify the grid cell size, step time and repeat setting.                                                                                                                                                                                |

Give every role its own entity. Keep pickup, switch, checkpoint and exit markers traversable and put each on a reachable path. A touch switch reacts to entry. Place dependent contacts far enough apart that players encounter the pickup before the switch. A click switch follows the normal game click behavior. For a rescue, require a pass on a switch attached to the captive and require the resulting token on a second switch or the final gate.

## Difficulty and restart

Patrol paths use world positions. `duration` is the time for the complete loop, including the return to the first point. Place each segment along a clear path. The authored track interpolates its points without collision routing. Pursuit uses the existing bounded planar solver. Its `pursuit` object sets `speed` in meters per second, `radius` for wall clearance and `range` for how far away the player can be followed. Optional `seconds` starts one countdown at the transition into pursuit. On expiry the opponent returns to the first patrol point and resumes the loop. Omit `seconds` to keep the pursuit phase active for the round. Use patrol duration, pursuit settings, and the grid step time to tune difficulty.

Checkpoint respawn relocates the player and keeps earned tokens, score, open gates, opponent phases and countdowns. A full restart clears those round changes, restores initial checkpoint state and starts the patrols at their first points.

The recipe ID accepts up to 12 letters, digits or hyphens and starts with a letter. Local IDs accept up to 14 characters with the same rules. Generated module and rule IDs use the `gs_<recipe-id>_` prefix. The inventory module ends in `inventory`, checkpoints in `checkpoints`, and an opponent's phase module in `p_<opponent-id>`. Pursuit phases are `patrol`, `pursuit` and, for timed pursuit, `returned`. Independent entries retain their rule IDs when geometry or difficulty values are edited. The recipe compiler rejects unknown or duplicate requirements, switch cycles and repeat use of an entity across roles. It accepts up to 16 signals, 8 blockers, 8 opponents, 16 checkpoint positions and 8 hazards. The expanded program must pass the standard game program limits, including the limit of 64 rules.

## Verification

The shared fixed-step verifier exercises two differently oriented mazes and a switch-based rescue. The East Maze requires two tokens before its gate opens. The South Maze uses a different barrier and route with the same collect-and-unlock behavior. Each gate prevents an exit-only shortcut, including a one-token attempt in the East Maze. The rescue trace shows that an early physical contact with the curtain switch leaves its token unset. The successful runs require movement, exercise the actual gate colliders and win again after restart. The same suite verifies a hazard-triggered checkpoint respawn with retained inventory and distinguishes a contact loss from a timed return to patrol. The click-based rescue uses the verifier's targeted GameSession click delivery. [Recipe compiler and runtime tests](../tests/game-system-recipes.test.ts)

Use `grid-blocker` to prove that the closed gate cuts off its downstream target and the played run reaches the target after the gate opens. Use `collect-after-input` and `input-dependent-win` to compare the played route against neutral input, and use `restart-replay` to play the restored layout. Check switches, opponents and checkpoints with named `module-state` conditions. [Gameplay verification guidance](game-program.md)
