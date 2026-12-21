import { Router, type NextFunction, type Request, type Response } from "express";
import multer, { MulterError } from "multer";
import { Prisma, StravaActivitySource } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import {
  ActivityImportError,
  MAX_ACTIVITY_FILE_BYTES,
  MAX_ACTIVITY_IMAGE_BYTES,
  parseActivityFile,
  sha256,
  type ParsedActivityFile,
} from "../lib/activity-import-parser.js";
import { requireAuth } from "../middleware/require-auth.js";

export const activityImportsRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ACTIVITY_FILE_BYTES, files: 2, fields: 8, fieldSize: 4_000 },
}).fields([{ name: "track", maxCount: 1 }, { name: "image", maxCount: 1 }]);

type RequestImport = {
  source: StravaActivitySource;
  dedupeId: string;
  sourceUrl: string | null;
  name: string | null;
  sportType: string | null;
  startDate: Date | null;
  parsed: ParsedActivityFile | null;
  image: Express.Multer.File | null;
};

function getFiles(req: Request): { track: Express.Multer.File | null; image: Express.Multer.File | null } {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  return { track: files?.track?.[0] ?? null, image: files?.image?.[0] ?? null };
}

function safeSharedText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\u0000/g, "").trim().slice(0, 2_000);
}

function extractUrl(value: string): string | null {
  const match = value.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  const candidate = match[0].replace(/[),.;!?\]]+$/, "");
  let url: URL;
  try { url = new URL(candidate); } catch { throw new ActivityImportError("Share a valid Strava activity URL."); }
  if (url.protocol !== "https:" || !["strava.com", "www.strava.com", "m.strava.com", "strava.app.link"].includes(url.hostname.toLowerCase())) {
    throw new ActivityImportError("Only Strava activity links are supported.");
  }
  if (url.hostname.toLowerCase() !== "strava.app.link" && !/^\/activities\/\d+(?:\/|$)/.test(url.pathname)) {
    throw new ActivityImportError("The shared link must point to a Strava activity.");
  }
  url.search = "";
  url.hash = "";
  return url.toString();
}

function getActivityId(sourceUrl: string | null): string | null {
  if (!sourceUrl) return null;
  const url = new URL(sourceUrl);
  return url.pathname.match(/^\/activities\/(\d+)(?:\/|$)/)?.[1] ?? null;
}

function imageMime(file: Express.Multer.File): string {
  if (file.size > MAX_ACTIVITY_IMAGE_BYTES) throw new ActivityImportError("Activity images must be 1 MB or smaller.", 413);
  const bytes = file.buffer;
  const isPng = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp = bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  const actual = isPng ? "image/png" : isJpeg ? "image/jpeg" : isWebp ? "image/webp" : null;
  if (!actual || (file.mimetype.toLowerCase() !== "application/octet-stream" && file.mimetype.toLowerCase() !== actual)) {
    throw new ActivityImportError("Choose a valid JPEG, PNG, or WebP image.");
  }
  return actual;
}

function optionalMetadata(body: Record<string, unknown>) {
  const name = body.name === undefined ? null : typeof body.name === "string" ? body.name.trim() : null;
  const sportType = body.sportType === undefined ? null : typeof body.sportType === "string" ? body.sportType.trim() : null;
  const rawDate = body.startDate;
  const startDate = rawDate === undefined ? null : typeof rawDate === "string" ? new Date(rawDate) : new Date(Number.NaN);
  if (body.name !== undefined && (!name || name.length > 120)) throw new ActivityImportError("Activity name must be 1 to 120 characters.");
  if (body.sportType !== undefined && (!sportType || sportType.length > 60)) throw new ActivityImportError("Activity type must be 1 to 60 characters.");
  if (rawDate !== undefined && (!startDate || !Number.isFinite(startDate.getTime()))) throw new ActivityImportError("Activity date is invalid.");
  return { name, sportType, startDate };
}

function makeImport(req: Request): RequestImport {
  const { track, image } = getFiles(req);
  const sharedText = safeSharedText(req.body?.sharedText);
  const sourceUrl = extractUrl(sharedText);
  if (!track && !sharedText) throw new ActivityImportError("Share a Strava activity link or an exported GPX, TCX, or FIT file.");
  const parsed = track ? parseActivityFile(track.originalname, track.buffer) : null;
  if (image) imageMime(image);
  const idFromUrl = getActivityId(sourceUrl);
  const source = track ? StravaActivitySource.ACTIVITY_FILE : StravaActivitySource.STRAVA_SHARE;
  const dedupeId = idFromUrl ?? (track
    ? `file:${sha256(track.buffer)}`
    : `share:${sha256(sourceUrl ?? sharedText.toLowerCase().replace(/\s+/g, " "))}`);
  const title = sharedText && !sourceUrl ? sharedText : "";
  const metadata = optionalMetadata(req.body ?? {});
  return {
    source,
    dedupeId,
    sourceUrl,
    name: metadata.name ?? parsed?.name ?? (title ? title.slice(0, 120) : null),
    sportType: metadata.sportType ?? parsed?.sportType ?? null,
    startDate: metadata.startDate ?? parsed?.startDate ?? null,
    parsed,
    image,
  };
}

function uploadMiddleware(req: Request, res: Response, next: NextFunction) {
  upload(req, res, (error: unknown) => {
    if (!error) { next(); return; }
    if (error instanceof MulterError) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      res.status(status).json({ error: error.code === "LIMIT_FILE_SIZE" ? "Activity files must be 10 MB or smaller." : "The shared files are invalid or too numerous." });
      return;
    }
    next(error);
  });
}

function previewData(input: RequestImport) {
  return {
    source: input.source,
    sourceUrl: input.sourceUrl,
    name: input.name,
    sportType: input.sportType,
    startDate: input.startDate?.toISOString() ?? null,
    distanceMeters: input.parsed?.distanceMeters ?? null,
    movingTimeSeconds: input.parsed?.movingTimeSeconds ?? null,
    elapsedTimeSeconds: input.parsed?.elapsedTimeSeconds ?? null,
    averageSpeedMps: input.parsed?.averageSpeedMps ?? null,
    totalElevationGainM: input.parsed?.totalElevationGainM ?? null,
    averageHeartrateBpm: input.parsed?.averageHeartrateBpm ?? null,
    maxHeartrateBpm: input.parsed?.maxHeartrateBpm ?? null,
    routePoints: input.parsed?.routePoints ?? null,
    hasImage: Boolean(input.image),
    needsExportedFile: Boolean(input.sourceUrl && !input.parsed),
  };
}

function isUniqueConflict(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

activityImportsRouter.post("/preview", requireAuth, uploadMiddleware, async (req, res) => {
  try {
    const input = makeImport(req);
    const duplicate = await prisma.stravaActivity.findUnique({
      where: { userId_stravaActivityId: { userId: req.userId!, stravaActivityId: input.dedupeId } },
      select: { id: true },
    });
    res.json({ preview: { ...previewData(input), duplicate: Boolean(duplicate) } });
  } catch (error) {
    if (error instanceof ActivityImportError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    throw error;
  }
});
activityImportsRouter.post("/", requireAuth, uploadMiddleware, async (req, res) => {
  try {
    const input = makeImport(req);
    const parsed = input.parsed;
    const imageBytes = input.image?.buffer ?? null;
    const createData = {
      userId: req.userId!,
      connectionId: null,
      stravaActivityId: input.dedupeId,
      source: input.source,
      sourceUrl: input.sourceUrl,
      name: input.name,
      sportType: input.sportType,
      startDate: input.startDate,
      distanceMeters: parsed?.distanceMeters ?? null,
      movingTimeSeconds: parsed?.movingTimeSeconds ?? null,
      elapsedTimeSeconds: parsed?.elapsedTimeSeconds ?? null,
      averageSpeedMps: parsed?.averageSpeedMps ?? null,
      totalElevationGainM: parsed?.totalElevationGainM ?? null,
      averageHeartrateBpm: parsed?.averageHeartrateBpm ?? null,
      maxHeartrateBpm: parsed?.maxHeartrateBpm ?? null,
      ...(parsed?.routePoints ? { routePoints: parsed.routePoints as Prisma.InputJsonValue } : {}),
      imageData: imageBytes ? Uint8Array.from(imageBytes) : null,
      imageMimeType: input.image ? imageMime(input.image) : null,
    };
    const updateData = {
      source: input.source,
      ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
      ...(input.name ? { name: input.name } : {}),
      ...(input.sportType ? { sportType: input.sportType } : {}),
      ...(input.startDate ? { startDate: input.startDate } : {}),
      ...(parsed?.distanceMeters === null || parsed?.distanceMeters === undefined ? {} : { distanceMeters: parsed.distanceMeters }),
      ...(parsed?.movingTimeSeconds === null || parsed?.movingTimeSeconds === undefined ? {} : { movingTimeSeconds: parsed.movingTimeSeconds }),
      ...(parsed?.elapsedTimeSeconds === null || parsed?.elapsedTimeSeconds === undefined ? {} : { elapsedTimeSeconds: parsed.elapsedTimeSeconds }),
      ...(parsed?.averageSpeedMps === null || parsed?.averageSpeedMps === undefined ? {} : { averageSpeedMps: parsed.averageSpeedMps }),
      ...(parsed?.totalElevationGainM === null || parsed?.totalElevationGainM === undefined ? {} : { totalElevationGainM: parsed.totalElevationGainM }),
      ...(parsed?.averageHeartrateBpm === null || parsed?.averageHeartrateBpm === undefined ? {} : { averageHeartrateBpm: parsed.averageHeartrateBpm }),
      ...(parsed?.maxHeartrateBpm === null || parsed?.maxHeartrateBpm === undefined ? {} : { maxHeartrateBpm: parsed.maxHeartrateBpm }),
      ...(parsed?.routePoints ? { routePoints: parsed.routePoints as Prisma.InputJsonValue } : {}),
      ...(imageBytes ? { imageData: Uint8Array.from(imageBytes), imageMimeType: imageMime(input.image!) } : {}),
      importedAt: new Date(),
    };
    const select = {
        id: true, userId: true, connectionId: true, stravaActivityId: true, source: true, sourceUrl: true,
        name: true, sportType: true, startDate: true, distanceMeters: true, movingTimeSeconds: true,
        elapsedTimeSeconds: true, averageSpeedMps: true, maxSpeedMps: true, totalElevationGainM: true,
        averageHeartrateBpm: true, maxHeartrateBpm: true, caloriesKcal: true, routePoints: true,
        imageMimeType: true, importedAt: true,
      } as const;
    let duplicate = false;
    let activity;
    try {
      activity = await prisma.stravaActivity.create({ data: createData, select });
    } catch (error) {
      if (!isUniqueConflict(error)) throw error;
      duplicate = true;
      activity = await prisma.stravaActivity.update({
        where: { userId_stravaActivityId: { userId: req.userId!, stravaActivityId: input.dedupeId } },
        data: updateData,
        select,
      });
    }
    res.status(duplicate ? 200 : 201).json({ activity, duplicate });
  } catch (error) {
    if (error instanceof ActivityImportError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    throw error;
  }
});

activityImportsRouter.get("/:id/image", requireAuth, async (req, res) => {
  const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const activity = await prisma.stravaActivity.findFirst({
    where: { id, userId: req.userId! },
    select: { imageData: true, imageMimeType: true },
  });
  if (!activity?.imageData || !activity.imageMimeType) {
    res.status(404).json({ error: "Activity image not found." });
    return;
  }
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.type(activity.imageMimeType).send(Buffer.from(activity.imageData));
});
