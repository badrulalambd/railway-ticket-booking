import type { Request, Response } from "express";

/**
 * LAYER: CONTROLLER — orchestrates one HTTP call and shapes the response.
 * No Mongo queries, no business rules (docs/03 §2.1).
 *
 * The only route in this module is `GET /me`. It runs behind
 * middleware/auth.middleware.ts#requireAuth, which resolves the session
 * through auth.service.ts and attaches `req.user` — so this handler only
 * shapes what the server already knows. The client's own claims are never
 * read.
 */
const getMe = async (req: Request, res: Response) => {
  res.status(200).send({ data: req.user ?? null });
};

export default {
  getMe,
};
