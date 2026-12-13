# Gameplay feedback

Author cues with `set_environment.artDirection.feedback`. Each cue accepts a six-digit hex `color`, a built-in `tone`, or both. Tones are `chime`, `success`, `warning`, and `pulse`. The `score`, `win`, and `loss` fields retain their existing settings and behavior.

```json
{
  "type": "set_environment",
  "artDirection": {
    "feedback": {
      "gateOpen": {
        "binding": { "kind": "hidden", "entityId": "entry-gate" },
        "color": "#f7ca78",
        "tone": "chime"
      },
      "damage": {
        "binding": { "kind": "health", "moduleId": "vitality" },
        "color": "#e8796d",
        "tone": "warning"
      },
      "pursuit": {
        "binding": { "kind": "steering", "entityId": "sentry" },
        "color": "#eca35f",
        "tone": "pulse"
      }
    }
  }
}
```

| Cue        | Committed play state that triggers it                                                                                                                                                                                                                                                             |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gateOpen` | The bound entity becomes hidden through `set_visibility` with `visible: false`. Use the same solid entity that blocks the route.                                                                                                                                                                  |
| `damage`   | The bound `health` module's value decreases, such as after a `damage` action.                                                                                                                                                                                                                     |
| `pursuit`  | The bound entity enters or leaves a `steer_entity` follow policy targeting the player. `stop_motion` and replacing that policy with a path or a different target can end pursuit. The start and end messages describe the active policy, which can remain active while the actor is out of range. |

Use exact ready entity or module IDs from the same level. A binding whose target is absent stays inactive. An update to a semantic cue includes its binding and at least one appearance field. Pass `null` for a cue to remove it.

Both renderers and the downloaded player use the same feedback presentation. The three semantic cues have short onscreen messages that are also announced by assistive technology. An audio toggle appears during play when a tone is authored. The system's reduced-motion preference suppresses the edge animation. Stop, restart, and a change of world clear ongoing cues.

Cues reflect the resulting state of each committed game event. For example, if one event damages and heals a module back to the same value, the health cue stays quiet. Simultaneous changes share the screen accent and tone, with damage taking priority. Gameplay conditions and outcomes are independent of the presentation.
