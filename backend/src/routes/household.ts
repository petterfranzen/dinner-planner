import { Router, type Request, type Response } from "express";
import {
  createInvite,
  describeHousehold,
  describeInvite,
  HouseholdError,
  joinHousehold,
  leaveHousehold,
  revokeInvite,
} from "../household.js";
import { isPlainObject } from "../requestBody.js";
import { say } from "../messages.js";

export const householdRouter = Router();

/** Runs `answer` for the signed-in user; a refusal goes out as its status and message. */
const forUser =
  (answer: (userId: number, req: Request, res: Response) => unknown) =>
  (req: Request, res: Response): void => {
    if (!req.user) {
      // Login off, or the API_TOKEN bearer: there is nobody to share with.
      res.status(404).json({ error: say("Households need a login.") });
      return;
    }
    try {
      answer(req.user.id, req, res);
    } catch (err) {
      if (!(err instanceof HouseholdError)) throw err;
      res.status(err.status).json({ error: err.message, ...err.details });
    }
  };

const bodyOf = (req: Request): Record<string, unknown> => (isPlainObject(req.body) ? req.body : {});

/** In the body, not the URL, so that no log on the way sees it. */
function tokenOf(req: Request): string {
  const { token } = bodyOf(req);
  if (typeof token !== "string" || !token) throw new HouseholdError(400, "token is required");
  return token;
}

householdRouter.get("/", forUser((userId, _req, res) => res.json(describeHousehold(userId))));

householdRouter.post("/invites", forUser((userId, _req, res) => res.status(201).json(createInvite(userId))));

householdRouter.delete(
  "/invites/:id",
  forUser((userId, req, res) => {
    if (!revokeInvite(userId, Number(req.params.id))) throw new HouseholdError(404, say("Invitation not found"));
    res.status(204).send();
  }),
);

// Changes nothing: joining is a separate request, sent when the person says yes.
householdRouter.post("/invites/lookup", forUser((userId, req, res) => res.json(describeInvite(userId, tokenOf(req)))));

householdRouter.post(
  "/join",
  forUser((userId, req, res) => {
    const token = tokenOf(req);
    const { bringRecipes } = bodyOf(req);
    if (typeof bringRecipes !== "boolean") throw new HouseholdError(400, "bringRecipes must be true or false");
    const joined = joinHousehold(userId, token, bringRecipes);
    res.json({ household: describeHousehold(userId), ...joined });
  }),
);

householdRouter.post(
  "/leave",
  forUser((userId, req, res) => {
    const left = leaveHousehold(userId, bodyOf(req).leaveBehind === true);
    res.json({ household: describeHousehold(userId), ...left });
  }),
);
