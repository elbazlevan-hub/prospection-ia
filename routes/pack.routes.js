// ==========================================================================
// FICHIER : routes/pack.routes.js
//
// À QUOI IL SERT : Les adresses des packs de crédits : voir les packs et en acheter un.
//
// UTILISÉ PAR : routes/index.js (/api/packs).
// ==========================================================================

// Router = un petit groupe d'adresses
import { Router } from "express";
// auth = vérifie qu'on est connecté
import { auth } from "../middlewares/auth.middleware.js";
// les fonctions des packs de crédits
import { getPacks, buyPack } from "../controllers/pack.controller.js";

// on crée le groupe d'adresses /api/packs
const router = Router();

// toutes ces adresses demandent d'être connecté
router.use(auth);

// lire la liste des packs à vendre
router.get("/", getPacks);
// :id = le nom du pack (ex. premium)
router.post("/:id/buy", buyPack); // acheter un pack. Pour l'instant c'est un paiement de démonstration (aucun vrai argent), bloqué quand le site est en ligne

// on exporte pour routes/index.js
export default router;
