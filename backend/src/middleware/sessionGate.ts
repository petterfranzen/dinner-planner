import type { NextFunction, Request, Response } from "express";
import { sessionUser } from "../session.js";
import { createTokenGate } from "./tokenGate.js";
import { say } from "../messages.js";

/**
 * Gate used when at least one sign-in provider is configured: a valid session
 * (sets req.user) or a valid API_TOKEN bearer (no req.user) passes, anything
 * else gets a 401. Without a provider the app mounts the plain token gate
 * instead (see app.ts).
 */
export function createSessionGate(apiToken: string | undefined) {
  const tokenGate = apiToken ? createTokenGate(apiToken) : null;

  return (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader("Cache-Control", "no-store");
    const user = sessionUser(req, res);
    if (user) {
      req.user = user;
      next();
    } else if (tokenGate) {
      tokenGate(req, res, next);
    } else {
      res.status(401).json({ error: say("Unauthorized") });
    }
  };
}
