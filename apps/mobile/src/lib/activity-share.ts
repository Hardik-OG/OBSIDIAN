export type SharedIntentFileLike = {
  fileName?: string | null;
  mimeType?: string | null;
  path?: string | null;
  filePath?: string | null;
  contentUri?: string | null;
};

export type ClassifiedShareFiles = {
  track: SharedIntentFileLike | null;
  image: SharedIntentFileLike | null;
  error: string | null;
};

function trackKind(file: SharedIntentFileLike): "track" | "image" | "unsupported" {
  const extension = file.fileName?.toLowerCase().split(".").pop() ?? "";
  const mimeType = file.mimeType?.toLowerCase() ?? "";
  if (["gpx", "tcx", "fit"].includes(extension)) return "track";
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.includes("gpx") || mimeType.includes("tcx") || mimeType.includes("fit")) return "track";
  return "unsupported";
}

export function resolveSharedFileSource(file: SharedIntentFileLike): string | null {
  return file.path || (file.filePath ? `file://${file.filePath}` : null) || file.contentUri || null;
}

export function classifySharedFiles(files: SharedIntentFileLike[]): ClassifiedShareFiles {
  let track: SharedIntentFileLike | null = null;
  let image: SharedIntentFileLike | null = null;
  for (const file of files) {
    const kind = trackKind(file);
    if (kind === "track") {
      if (track) return { track: null, image: null, error: "Share one activity track at a time." };
      track = file;
    } else if (kind === "image") {
      if (image) return { track: null, image: null, error: "Share one activity image at a time." };
      image = file;
    } else {
      return { track: null, image: null, error: "OBSIDIAN accepts GPX, TCX, or FIT activity files and optional JPEG, PNG, or WebP images." };
    }
  }
  return { track, image, error: null };
}
