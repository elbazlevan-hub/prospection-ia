// ==========================================================================
// FICHIER : routes/blocklist.routes.js
//
// À QUOI IL SERT : Les adresses de la liste « ne plus contacter » : voir la liste et retirer un commerce.
//
// UTILISÉ PAR : routes/index.js (/api/blocklist).
// ==========================================================================

// Router = un petit groupe d'adresses
import { Router } from "express";
// auth = vérifie qu'on est connecté
import { auth } from "../middlewares/auth.middleware.js";
// les fonctions de la liste « ne plus contacter »
import { getBlocklist, removeFromBlocklist } from "../controllers/blocklist.controller.js";

// on crée le groupe d'adresses /api/blocklist
const router = Router();

// toutes ces adresses demandent d'être connecté
router.use(auth);

// lire ma liste « ne plus contacter »
router.get("/", getBlocklist);
// retirer un commerce de la liste (:id = son identifiant)
router.delete("/:id", removeFromBlocklist);

// on exporte pour routes/index.js
export default router;
