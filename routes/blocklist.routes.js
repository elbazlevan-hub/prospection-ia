// ==========================================================================
// FICHIER : routes/blocklist.routes.js
//
// À QUOI IL SERT : Les adresses de la liste « ne plus contacter » : voir la liste et retirer un commerce.
//
// UTILISÉ PAR : routes/index.js (/api/blocklist).
// ==========================================================================

import { Router } from "express";
import { auth } from "../middlewares/auth.middleware.js";
import { getBlocklist, removeFromBlocklist } from "../controllers/blocklist.controller.js";

const router = Router();

router.use(auth);

router.get("/", getBlocklist);
router.delete("/:id", removeFromBlocklist);

export default router;
