import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Encoder } from "@garmin/fitsdk";
import {
  ActivityImportError,
  MAX_ACTIVITY_FILE_BYTES,
  parseActivityFile,
} from "../dist/lib/activity-import-parser.js";

const gpx = Buffer.from(`<?xml version="1.0"?><gpx version="1.1" creator="OBSIDIAN"><trk><name>Evening Run</name><type>Run</type><trkseg><trkpt lat="51.5000" lon="-0.1000"><ele>12</ele><time>2026-05-04T10:00:00Z</time><extensions><gpxtpx:TrackPointExtension xmlns:gpxtpx="urn:gpxtpx"><gpxtpx:hr>140</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt><trkpt lat="51.5005" lon="-0.1000"><ele>16</ele><time>2026-05-04T10:00:30Z</time><extensions><gpxtpx:TrackPointExtension xmlns:gpxtpx="urn:gpxtpx"><gpxtpx:hr>150</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt></trkseg></trk></gpx>`);
const tcx = Buffer.from(`<?xml version="1.0"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="Running"><Id>2026-05-04T10:00:00Z</Id><Lap StartTime="2026-05-04T10:00:00Z"><TotalTimeSeconds>30</TotalTimeSeconds><DistanceMeters>120</DistanceMeters><Calories>8</Calories><Track><Trackpoint><Time>2026-05-04T10:00:00Z</Time><Position><LatitudeDegrees>51.5</LatitudeDegrees><LongitudeDegrees>-0.1</LongitudeDegrees></Position><AltitudeMeters>12</AltitudeMeters><HeartRateBpm><Value>140</Value></HeartRateBpm></Trackpoint><Trackpoint><Time>2026-05-04T10:00:30Z</Time><Position><LatitudeDegrees>51.5005</LatitudeDegrees><LongitudeDegrees>-0.1</LongitudeDegrees></Position><AltitudeMeters>16</AltitudeMeters><HeartRateBpm><Value>150</Value></HeartRateBpm></Trackpoint></Track></Lap></Activity></Activities></TrainingCenterDatabase>`);

function makeFit() {
  const encoder = new Encoder();
  encoder.writeMesg({
    mesgNum: 18,
    startTime: new Date("2026-05-04T10:00:00Z"),
    sport: "running",
    totalElapsedTime: 180,
    totalTimerTime: 170,
    totalDistance: 1_000,
    totalAscent: 14,
    avgHeartRate: 148,
    maxHeartRate: 165,
  });
  encoder.writeMesg({
    mesgNum: 20,
    timestamp: new Date("2026-05-04T10:00:00Z"),
    positionLat: Math.round(51.5 * (2_147_483_648 / 180)),
    positionLong: Math.round(-0.1 * (2_147_483_648 / 180)),
    altitude: 12,
    heartRate: 142,
  });
  return Buffer.from(encoder.close());
}

describe("GPX, TCX, and FIT activity parsing", () => {
  it("reads GPX route, date, distance, duration, elevation, pace, and heart rate", () => {
    const activity = parseActivityFile("run.gpx", gpx);
    assert.equal(activity.name, "Evening Run");
    assert.equal(activity.sportType, "Run");
    assert.equal(activity.startDate.toISOString(), "2026-05-04T10:00:00.000Z");
    assert.ok(activity.distanceMeters > 50 && activity.distanceMeters < 70);
    assert.equal(activity.movingTimeSeconds, null);
    assert.equal(activity.elapsedTimeSeconds, 30);
    assert.equal(activity.averageHeartrateBpm, 145);
    assert.equal(activity.maxHeartrateBpm, 150);
    assert.equal(activity.totalElevationGainM, 4);
    assert.equal(activity.routePoints.length, 2);
    assert.ok(activity.averageSpeedMps > 0);
  });

  it("reads TCX summary metrics and route records", () => {
    const activity = parseActivityFile("run.tcx", tcx);
    assert.equal(activity.sportType, "Running");
    assert.equal(activity.startDate.toISOString(), "2026-05-04T10:00:00.000Z");
    assert.equal(activity.distanceMeters, 120);
    assert.equal(activity.movingTimeSeconds, null);
    assert.equal(activity.elapsedTimeSeconds, 30);
    assert.equal(activity.averageHeartrateBpm, 145);
    assert.equal(activity.totalElevationGainM, 4);
    assert.equal(activity.routePoints.length, 2);
  });

  it("decodes FIT sessions and optional record data", () => {
    const activity = parseActivityFile("run.fit", makeFit());
    assert.equal(activity.sportType, "running");
    assert.equal(activity.startDate.toISOString(), "2026-05-04T10:00:00.000Z");
    assert.equal(activity.distanceMeters, 1_000);
    assert.equal(activity.movingTimeSeconds, 170);
    assert.equal(activity.elapsedTimeSeconds, 180);
    assert.equal(activity.totalElevationGainM, 14);
    assert.equal(activity.averageHeartrateBpm, 142);
    assert.equal(activity.maxHeartrateBpm, 165);
    assert.equal(activity.routePoints.length, 1);
    assert.ok(Math.abs(activity.routePoints[0].latitude - 51.5) < 0.001);
    assert.equal(activity.routePoints[0].elevationM, 12);
  });

  it("keeps unavailable metrics null instead of fabricating values", () => {
    const activity = parseActivityFile("minimal.gpx", Buffer.from("<gpx><trk><name>Shared session</name></trk></gpx>"));
    assert.equal(activity.name, "Shared session");
    assert.equal(activity.startDate, null);
    assert.equal(activity.distanceMeters, null);
    assert.equal(activity.movingTimeSeconds, null);
    assert.equal(activity.averageSpeedMps, null);
    assert.equal(activity.routePoints, null);
  });

  it("rejects malformed tracks, unsupported formats, empty files, and oversized files", () => {
    assert.throws(() => parseActivityFile("broken.gpx", Buffer.from("<gpx")), ActivityImportError);
    assert.throws(() => parseActivityFile("broken.fit", Buffer.from("not a FIT")), ActivityImportError);
    assert.throws(() => parseActivityFile("run.csv", Buffer.from("x")), ActivityImportError);
    assert.throws(() => parseActivityFile("empty.tcx", Buffer.alloc(0)), ActivityImportError);
    assert.throws(() => parseActivityFile("large.fit", Buffer.alloc(MAX_ACTIVITY_FILE_BYTES + 1)), (error) => error instanceof ActivityImportError && error.status === 413);
  });
});
