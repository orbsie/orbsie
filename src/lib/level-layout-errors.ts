export const levelLayoutErrorCodes = [
  "invalid-level-spec",
  "duplicate-id",
  "unknown-zone",
  "unknown-endpoint",
  "unknown-connector",
  "missing-level-group",
  "missing-zone-group",
  "entity-limit",
  "group-limit",
  "duplicate-scene-id",
  "referenced-entity-removed",
  "below-ground-plane",
  "rotated-solid-collider-unsupported",
  "incompatible-collider",
  "overlapping-zones",
  "doorway-out-of-bounds",
  "narrow-opening",
  "blocked-doorway",
  "blocked-endpoint",
  "endpoint-out-of-bounds",
  "untouched-zone-wall-conflict",
  "elevation-mismatch",
  "steep-connector",
  "steep-terrain",
  "unreachable-gap",
  "unreachable-elevation",
  "invalid-drop-direction",
  "disconnected-threshold",
  "connector-obstructed",
  "disconnected-zone",
  "unreachable-route",
  "softlock-zone",
  "route-broken-by-revision",
  "scene-graph-invalid",
] as const;

export type LevelLayoutErrorCode = (typeof levelLayoutErrorCodes)[number];

export interface LevelLayoutIssue {
  readonly code: LevelLayoutErrorCode;
  readonly message: string;
  readonly remediation: string;
  readonly zoneId?: string;
  readonly connectorId?: string;
  readonly routeId?: string;
  readonly endpointId?: string;
  readonly entityIds?: readonly string[];
  readonly measured?: Readonly<Record<string, number>>;
}

export class LevelLayoutError extends Error {
  readonly code: LevelLayoutErrorCode;
  readonly issues: readonly LevelLayoutIssue[];

  constructor(
    code: LevelLayoutErrorCode,
    message: string,
    issues: readonly LevelLayoutIssue[] = [],
  ) {
    super(message);
    this.name = "LevelLayoutError";
    this.code = code;
    this.issues =
      issues.length > 0
        ? issues
        : [
            {
              code,
              message,
              remediation: "Fix the invalid level layout input.",
            },
          ];
  }
}
