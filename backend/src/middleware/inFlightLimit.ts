import type { NextFunction, Request, Response } from "express";
import { say } from "../messages.js";

/** Far more than the app sends at once, even with a few tabs open. */
export const MAX_IN_FLIGHT_PER_USER = 10;

/**
 * Caps how many requests one signed-in user has open at the same time. A
 * response stays in memory until it is sent, and the largest one the limits
 * allow (a full week's shopping list) is about 5 MB, so enough of them at once
 * would exhaust the backend. nginx caps connections per address, but one user
 * can come from many. A request without a user is the household's: no cap.
 */
export function createInFlightLimiter(max = MAX_IN_FLIGHT_PER_USER) {
  const open = new Map<number, number>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const user = req.user?.id;
    if (user === undefined) return next();
    const count = open.get(user) ?? 0;
    if (count >= max) {
      res.setHeader("Retry-After", "1");
      res.status(429).json({ error: say("Too many requests at once - try again in a moment.") });
      return;
    }
    open.set(user, count + 1);
    // Fires once, whether the response was sent or the client went away.
    res.once("close", () => {
      const left = (open.get(user) ?? 1) - 1;
      if (left > 0) open.set(user, left);
      else open.delete(user);
    });
    next();
  };
}
