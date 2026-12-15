// ==========================================================================
// FICHIER : routes/i18n.routes.js
//
// À QUOI IL SERT : L'adresse qui renvoie l'app traduite dans une langue (traduction faite par l'IA puis gardée en base).
//
// UTILISÉ PAR : routes/index.js (/api/i18n).
//
// MOTS À CONNAÎTRE : i18n = « internationalization » (18 lettres entre le i et le n)
// ==========================================================================

// Router = un petit groupe d'adresses
import { Router } from "express";
// auth = vérifie qu'on est connecté
import { auth } from "../middlewares/auth.middleware.js";
// aiLimiter = pas plus de 60 appels à l'IA par heure
import { aiLimiter } from "../middlewares/rateLimit.middleware.js";
// la fonction qui renvoie l'app traduite
import { getTranslation } from "../controllers/i18n.controller.js";

// on crée le groupe d'adresses /api/i18n
const router = Router();

// réservé aux utilisateurs connectés (chaque nouvelle langue coûte un appel à l'IA)
// :lang = le code de la langue dans l'adresse (ex. /api/i18n/he pour l'hébreu)
router.post("/:lang", auth, aiLimiter, getTranslation);

// on exporte pour routes/index.js
export default router;
