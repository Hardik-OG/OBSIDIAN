import { createHash } from "node:crypto";
import { Decoder, Stream } from "@garmin/fitsdk";
import { XMLParser } from "fast-xml-parser";

export const MAX_ACTIVITY_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_ACTIVITY_IMAGE_BYTES = 1024 * 1024;
const MAX_ROUTE_POINTS = 1_000;

export type ActivityRoutePoint = {
  latitude: number;
  longitude: number;
  elevationM?: number;
  timestamp?: string;
};

export type ParsedActivityFile = {
  name: string | null;
  sportType: string | null;
  startDate: Date | null;
  distanceMeters: number | null;
  movingTimeSeconds: number | null;
  elapsedTimeSeconds: number | null;
  averageSpeedMps: number | null;
  totalElevationGainM: number | null;
  averageHeartrateBpm: number | null;
  maxHeartrateBpm: number | null;
  routePoints: ActivityRoutePoint[] | null;
};

export class ActivityImportError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "ActivityImportError";
    this.status = status;
  }
}

type XmlObject = Record<string, unknown>;

function asObject(value: unknown): XmlObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as XmlObject
    : null;
}

function localName(key: string): string {
  return key.replace(/^@_/, "").split(":").pop()?.toLowerCase() ?? key.toLowerCase();
}

function direct(value: unknown, key: string): unknown {
  const object = asObject(value);
  if (!object) return undefined;
  const match = Object.keys(object).find((candidate) => localName(candidate) === key.toLowerCase());
  return match === undefined ? undefined : object[match];
}

function list(value: unknown): unknown[] {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function descendants(value: unknown, wanted: string): XmlObject[] {
  const found: XmlObject[] = [];
  if (Array.isArray(value)) {
    for (const item of value) found.push(...descendants(item, wanted));
    return found;
  }
  const object = asObject(value);
  if (!object) return found;
  for (const [key, child] of Object.entries(object)) {
    if (localName(key) === wanted.toLowerCase()) {
      for (const item of list(child)) {
        const itemObject = asObject(item);
        if (itemObject) found.push(itemObject);
      }
    }
    found.push(...descendants(child, wanted));
  }
  return found;
}

function valuesNamed(value: unknown, wanted: string): unknown[] {
  const found: unknown[] = [];
  if (Array.isArray(value)) {
    for (const item of value) found.push(...valuesNamed(item, wanted));
    return found;
  }
  const object = asObject(value);
  if (!object) return found;
  for (const [key, child] of Object.entries(object)) {
    if (localName(key) === wanted.toLowerCase()) found.push(...list(child));
    found.push(...valuesNamed(child, wanted));
  }
  return found;
}

function text(value: unknown): string | null {
  if (typeof value === "string" || typeof value === "number") return String(value).trim() || null;
  const object = asObject(value);
  if (object && "#text" in object) return text(object["#text"]);
  return null;
}

function numeric(value: unknown): number | null {
  const parsed = Number(text(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function date(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return value;
  const raw = text(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function distanceAndAscent(points: ActivityRoutePoint[]): { distance: number | null; ascent: number | null } {
  let distance = 0;
  let pairs = 0;
  let ascent = 0;
  let elevationPairs = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const latitudeDelta = (current.latitude - previous.latitude) * Math.PI / 180;
    const longitudeDelta = (current.longitude - previous.longitude) * Math.PI / 180;
    const a = Math.sin(latitudeDelta / 2) ** 2 +
      Math.cos(previous.latitude * Math.PI / 180) * Math.cos(current.latitude * Math.PI / 180) *
      Math.sin(longitudeDelta / 2) ** 2;
    distance += 6_371_000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    pairs += 1;
    if (previous.elevationM !== undefined && current.elevationM !== undefined) {
      ascent += Math.max(0, current.elevationM - previous.elevationM);
      elevationPairs += 1;
    }
  }
  return {
    distance: pairs ? distance : null,
    ascent: elevationPairs ? ascent : null,
  };
}

function sampleRoute(points: ActivityRoutePoint[]): ActivityRoutePoint[] | null {
  if (!points.length) return null;
  if (points.length <= MAX_ROUTE_POINTS) return points;
  const stride = (points.length - 1) / (MAX_ROUTE_POINTS - 1);
  return Array.from({ length: MAX_ROUTE_POINTS }, (_, index) => points[Math.round(index * stride)]);
}

function finish(input: {
  name?: string | null;
  sportType?: string | null;
  startDate?: Date | null;
  distanceMeters?: number | null;
  movingTimeSeconds?: number | null;
  elapsedTimeSeconds?: number | null;
  totalElevationGainM?: number | null;
  heartRates?: number[];
  maxHeartrateBpm?: number | null;
  routePoints?: ActivityRoutePoint[];
}): ParsedActivityFile {
  const points = input.routePoints ?? [];
  const derived = distanceAndAscent(points);
  const times = points.flatMap((point) => point.timestamp ? [new Date(point.timestamp).getTime()] : [])
    .filter(Number.isFinite);
  const startDate = input.startDate ?? (times.length ? new Date(Math.min(...times)) : null);
  const elapsed = input.elapsedTimeSeconds ?? (times.length > 1 ? Math.round((Math.max(...times) - Math.min(...times)) / 1000) : null);
  const moving = input.movingTimeSeconds ?? null;
  const distance = input.distanceMeters ?? derived.distance;
  const heartRates = input.heartRates ?? [];
  const paceDuration = moving ?? elapsed;
  const averageSpeed = distance !== null && paceDuration !== null && paceDuration > 0 ? distance / paceDuration : null;
  return {
    name: input.name?.trim().slice(0, 120) || null,
    sportType: input.sportType?.trim().slice(0, 60) || null,
    startDate,
    distanceMeters: distance !== null && distance >= 0 ? distance : null,
    movingTimeSeconds: moving !== null && moving >= 0 ? Math.round(moving) : null,
    elapsedTimeSeconds: elapsed !== null && elapsed >= 0 ? Math.round(elapsed) : null,
    averageSpeedMps: averageSpeed,
    totalElevationGainM: input.totalElevationGainM ?? derived.ascent,
    averageHeartrateBpm: average(heartRates),
    maxHeartrateBpm: input.maxHeartrateBpm ?? (heartRates.length ? Math.max(...heartRates) : null),
    routePoints: sampleRoute(points),
  };
}

function parseXml(bytes: Buffer): XmlObject {
  try {
    const parser = new XMLParser({ ignoreAttributes: false, trimValues: true, parseTagValue: true, processEntities: false });
    const parsed = asObject(parser.parse(bytes.toString("utf8")));
    if (!parsed || Object.keys(parsed).length === 0) throw new Error("empty document");
    return parsed;
  } catch {
    throw new ActivityImportError("The activity file is not valid GPX or TCX XML.");
  }
}

function gpxPoint(point: XmlObject): ActivityRoutePoint | null {
  const latitude = numeric(point["@_lat"] ?? point["@lat"]);
  const longitude = numeric(point["@_lon"] ?? point["@lon"]);
  if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const elevationM = numeric(direct(point, "ele"));
  const timestamp = date(direct(point, "time"));
  return {
    latitude,
    longitude,
    ...(elevationM === null ? {} : { elevationM }),
    ...(timestamp === null ? {} : { timestamp: timestamp.toISOString() }),
  };
}

function xmlRootName(root: XmlObject): string {
  return Object.keys(root).find((key) => !key.startsWith("?") && !key.startsWith("@")) ?? "";
}

function parseGpx(bytes: Buffer): ParsedActivityFile {
  const root = parseXml(bytes);
  if (localName(xmlRootName(root)) !== "gpx") throw new ActivityImportError("The GPX file has an unexpected document root.");
  const points = descendants(root, "trkpt").concat(descendants(root, "rtept"))
    .map(gpxPoint).filter((point): point is ActivityRoutePoint => point !== null);
  const track = descendants(root, "trk")[0];
  const name = text(direct(track, "name"));
  const sportType = text(direct(track, "type"));
  const heartRates = valuesNamed(root, "hr").map((item) => numeric(item)).filter((value): value is number => value !== null);
  if (!points.length && !name && !sportType) throw new ActivityImportError("The GPX file does not contain a readable activity track.");
  return finish({ name, sportType, routePoints: points, heartRates });
}

function parseTcx(bytes: Buffer): ParsedActivityFile {
  const root = parseXml(bytes);
  if (localName(xmlRootName(root)) !== "trainingcenterdatabase") throw new ActivityImportError("The TCX file has an unexpected document root.");
  const activities = descendants(root, "activity");
  const activity = activities[0];
  if (!activity) throw new ActivityImportError("The TCX file does not contain an activity.");
  const points = descendants(activity, "trackpoint").flatMap((point) => {
    const position = direct(point, "position");
    const latitude = numeric(direct(position, "latitudedegrees"));
    const longitude = numeric(direct(position, "longitudedegrees"));
    if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return [];
    const elevationM = numeric(direct(point, "altitudemeters"));
    const timestamp = date(direct(point, "time"));
    return [{ latitude, longitude, ...(elevationM === null ? {} : { elevationM }), ...(timestamp ? { timestamp: timestamp.toISOString() } : {}) }];
  });
  const laps = descendants(activity, "lap");
  const totalTime = laps.map((lap) => numeric(direct(lap, "totaltimeseconds")) ?? 0).reduce((sum, value) => sum + value, 0);
  const totalDistance = laps.map((lap) => numeric(direct(lap, "distancemeters")) ?? 0).reduce((sum, value) => sum + value, 0);
  const calories = laps.map((lap) => numeric(direct(lap, "calories")) ?? 0).reduce((sum, value) => sum + value, 0);
  const heartRates = descendants(activity, "heartratebpm").map((item) => numeric(direct(item, "value")))
    .filter((value): value is number => value !== null);
  const sportType = text(activity["@_Sport"] ?? activity["@Sport"]);
  const startDate = date(direct(activity, "id")) ?? date(direct(laps[0], "starttime"));
  return finish({
    sportType,
    startDate,
    distanceMeters: totalDistance > 0 ? totalDistance : null,
    movingTimeSeconds: null,
    elapsedTimeSeconds: totalTime > 0 ? totalTime : null,
    totalElevationGainM: distanceAndAscent(points).ascent,
    heartRates,
    maxHeartrateBpm: heartRates.length ? Math.max(...heartRates) : null,
    routePoints: points,
    name: text(direct(activity, "notes")),
  });
}

function semicirclesToDegrees(value: number): number {
  return value * (180 / 2_147_483_648);
}

function parseFit(bytes: Buffer): ParsedActivityFile {
  try {
    const decoder = new Decoder(Stream.fromBuffer(bytes));
    if (!decoder.isFIT() || !decoder.checkIntegrity()) throw new Error("invalid FIT data");
    const decoded = decoder.read();
    if (decoded.errors.length) throw new Error("FIT decode errors");
    const session = decoded.messages.sessionMesgs?.[0];
    const records = decoded.messages.recordMesgs ?? [];
    const points = records.flatMap((record) => {
      if (record.positionLat === undefined || record.positionLong === undefined) return [];
      const latitude = semicirclesToDegrees(record.positionLat);
      const longitude = semicirclesToDegrees(record.positionLong);
      if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return [];
      return [{
        latitude,
        longitude,
        ...(record.altitude === undefined ? {} : { elevationM: record.altitude }),
        ...(record.timestamp === undefined ? {} : { timestamp: new Date(record.timestamp).toISOString() }),
      }];
    });
    const heartRates = records.flatMap((record) => record.heartRate === undefined ? [] : [record.heartRate]);
    if (!heartRates.length && session?.avgHeartRate !== undefined) heartRates.push(session.avgHeartRate);
    const rawSport = session?.sport;
    const sportType = typeof rawSport === "string" ? rawSport : rawSport == null ? null : String(rawSport);
    return finish({
      name: null,
      sportType,
      startDate: session?.startTime instanceof Date ? session.startTime : records[0]?.timestamp instanceof Date ? records[0].timestamp : null,
      distanceMeters: session?.totalDistance ?? null,
      movingTimeSeconds: session?.totalTimerTime ?? null,
      elapsedTimeSeconds: session?.totalElapsedTime ?? null,
      totalElevationGainM: session?.totalAscent ?? null,
      heartRates,
      maxHeartrateBpm: session?.maxHeartRate ?? null,
      routePoints: points,
    });
  } catch {
    throw new ActivityImportError("The FIT file could not be decoded or failed its integrity check.");
  }
}

export function parseActivityFile(fileName: string, bytes: Buffer): ParsedActivityFile {
  if (bytes.length === 0) throw new ActivityImportError("The shared activity file is empty.");
  if (bytes.length > MAX_ACTIVITY_FILE_BYTES) throw new ActivityImportError("Activity files must be 10 MB or smaller.", 413);
  const extension = fileName.toLowerCase().split(".").pop();
  if (extension === "gpx") return parseGpx(bytes);
  if (extension === "tcx") return parseTcx(bytes);
  if (extension === "fit") return parseFit(bytes);
  throw new ActivityImportError("Choose a GPX, TCX, or FIT activity file.");
}

export function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}
