// ==========================================================================
// FICHIER : routes/dashboard.routes.js
//
// À QUOI IL SERT : Les adresses des tableaux de bord : le plan du jour, les statistiques, « À répondre », les étapes « Bien démarrer ».
//
// UTILISÉ PAR : routes/index.js (/api/dashboard).
// ==========================================================================

// Router = un petit groupe d'adresses
import { Router } from "express";
// auth = vérifie qu'on est connecté
import { auth } from "../middlewares/auth.middleware.js";
// les fonctions des tableaux de bord
import { getToday, getStats, getInbox, getOnboarding } from "../controllers/dashboard.controller.js";

// on crée le groupe d'adresses /api/dashboard
const router = Router();

// toutes ces adresses demandent d'être connecté
router.use(auth);

router.get("/today", getToday); // plan du jour : relances + prospects à contacter (?offerId=)
router.get("/stats", getStats); // statistiques et argent gagné (?offerId=)
router.get("/inbox", getInbox); // à répondre, classé par priorité (?offerId=)
router.get("/onboarding", getOnboarding); // les étapes « Bien démarrer » déjà faites

// on exporte pour routes/index.js
export default router;
