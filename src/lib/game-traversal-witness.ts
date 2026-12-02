import type { GameTraversalWaypoint } from "./game-verification-plan";

export type GameTraversalSample = {
  position: readonly [number, number, number];
  groundedOn?: string;
  landedOn?: string;
  bouncedOn?: string;
  touched?: readonly string[];
  rideEligible: boolean;
  supportEpoch: number;
};

/** Tracks ordered physical observations for one traversal check. */
export class GameTraversalWitness {
  private readonly waypoints: readonly GameTraversalWaypoint[];
  private waypointIndex = 0;
  private rideStart?: readonly [number, number, number];
  private rideSupportEpoch?: number;

  constructor(waypoints: readonly GameTraversalWaypoint[]) {
    this.waypoints = waypoints.map((waypoint) => ({ ...waypoint }));
  }

  get completed() {
    return this.waypointIndex;
  }

  get passed() {
    return this.waypointIndex === this.waypoints.length;
  }

  observe(sample: GameTraversalSample) {
    if (this.passed) return;

    const waypoint = this.waypoints[this.waypointIndex];
    if (!waypoint) return;

    if (waypoint.type === "ride") {
      this.observeRide(waypoint, sample);
      return;
    }

    this.clearRideMeasurement();
    const matched =
      (waypoint.type === "land" && sample.landedOn === waypoint.entityId) ||
      (waypoint.type === "bounce" && sample.bouncedOn === waypoint.entityId) ||
      (waypoint.type === "touch" &&
        sample.touched?.includes(waypoint.entityId) === true);
    if (matched) this.waypointIndex += 1;
  }

  reset() {
    this.waypointIndex = 0;
    this.clearRideMeasurement();
  }

  /** Preserve reached waypoints across an authored teleport. */
  interruptRide() {
    this.clearRideMeasurement();
  }

  private observeRide(
    waypoint: Extract<GameTraversalWaypoint, { type: "ride" }>,
    sample: GameTraversalSample,
  ) {
    if (!sample.rideEligible || sample.groundedOn !== waypoint.entityId) {
      this.clearRideMeasurement();
      return;
    }

    if (
      this.rideStart === undefined ||
      this.rideSupportEpoch !== sample.supportEpoch
    ) {
      this.rideStart = [...sample.position];
      this.rideSupportEpoch = sample.supportEpoch;
      return;
    }

    const distance = Math.hypot(
      sample.position[0] - this.rideStart[0],
      sample.position[1] - this.rideStart[1],
      sample.position[2] - this.rideStart[2],
    );
    if (distance >= waypoint.minMeters) {
      this.waypointIndex += 1;
      this.clearRideMeasurement();
    }
  }

  private clearRideMeasurement() {
    this.rideStart = undefined;
    this.rideSupportEpoch = undefined;
  }
}
