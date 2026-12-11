// ==========================================================================
// FICHIER : routes/i18n.routes.js
//
// À QUOI IL SERT : L'adresse qui renvoie l'app traduite dans une langue (traduction faite par l'IA puis gardée en base).
//
// UTILISÉ PAR : routes/index.js (/api/i18n).
//
// MOTS À CONNAÎTRE : i18n = « internationalization » (18 lettres entre le i et le n)
// ==========================================================================

import { Router } from "express";
import { auth } from "../middlewares/auth.middleware.js";
import { aiLimiter } from "../middlewares/rateLimit.middleware.js";
import { getTranslation } from "../controllers/i18n.controller.js";

const router = Router();

// réservé aux utilisateurs connectés (chaque nouvelle langue coûte un appel à l'IA)
router.post("/:lang", auth, aiLimiter, getTranslation);

export default router;
