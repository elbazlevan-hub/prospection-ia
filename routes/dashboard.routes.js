// ==========================================================================
// FICHIER : routes/dashboard.routes.js
//
// À QUOI IL SERT : Les adresses des tableaux de bord : le plan du jour, les statistiques, « À répondre », les étapes « Bien démarrer ».
//
// UTILISÉ PAR : routes/index.js (/api/dashboard).
// ==========================================================================

import { Router } from "express";
import { auth } from "../middlewares/auth.middleware.js";
import { getToday, getStats, getInbox, getOnboarding } from "../controllers/dashboard.controller.js";

const router = Router();

router.use(auth);

router.get("/today", getToday); // plan du jour : relances + prospects à contacter (?offerId=)
router.get("/stats", getStats); // statistiques et argent gagné (?offerId=)
router.get("/inbox", getInbox); // à répondre, classé par priorité (?offerId=)
router.get("/onboarding", getOnboarding); // les étapes « Bien démarrer » déjà faites

export default router;
