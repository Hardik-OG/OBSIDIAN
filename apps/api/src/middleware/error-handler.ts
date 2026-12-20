import type { ErrorRequestHandler } from "express";

type HttpLikeError = {
  status?: unknown;
  statusCode?: unknown;
  type?: unknown;
  message?: unknown;
};

function readStatus(err: HttpLikeError): number {
  if (typeof err.status === "number" && err.status >= 400 && err.status < 600) {
    return err.status;
  }
  if (typeof err.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 600) {
    return err.statusCode;
  }
  return 500;
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }

  const candidate = (typeof err === "object" && err !== null ? err : {}) as HttpLikeError;

  if ((err instanceof SyntaxError && "body" in err) || candidate.type === "entity.parse.failed") {
    res.status(400).json({ error: "Invalid JSON request body" });
    return;
  }

  if (candidate.type === "entity.too.large") {
    res.status(413).json({ error: "Request payload is too large" });
    return;
  }

  const status = readStatus(candidate);
  if (status >= 500) {
    const label = err instanceof Error ? err.name : "UnexpectedError";
    console.error(`[obsidian-api] ${status} ${label}`);
    res.status(status).json({ error: "Internal server error" });
    return;
  }

  const message =
    typeof candidate.message === "string" && candidate.message.trim()
      ? candidate.message
      : "Request failed";
  res.status(status).json({ error: message });
};
