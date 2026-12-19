import type { RequestHandler } from "express";
import { verifyAccessToken } from "../lib/auth-tokens.js";

declare global {
  namespace Express {
    interface Request {
      userId?: string;
    }
  }
}

export const requireAuth: RequestHandler = (req, res, next) => {
  const authorization = req.header("authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : null;

  if (!token) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  try {
    req.userId = verifyAccessToken(token);
    next();
  } catch {
    res.status(401).json({ error: "Session expired or invalid" });
  }
};
