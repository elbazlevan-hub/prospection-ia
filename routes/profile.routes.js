// ==========================================================================
// FICHIER : routes/profile.routes.js
//
// À QUOI IL SERT : Les adresses de la fiche infos du vendeur (signature, prix, délais, liens...).
//
// UTILISÉ PAR : routes/index.js (/api/profile).
// ==========================================================================

// Router = un petit groupe d'adresses
import { Router } from "express";
// auth = vérifie qu'on est connecté
import { auth } from "../middlewares/auth.middleware.js";
// validate = vérifie les données envoyées avec Zod
import { validate } from "../middlewares/validate.middleware.js";
// la règle Zod de la fiche infos du vendeur
import { sellerProfileSchema } from "../validations/profile.schema.js";
// les fonctions qui lisent et enregistrent la fiche
import { getProfile, updateProfile } from "../controllers/profile.controller.js";

// on crée le groupe d'adresses /api/profile
const router = Router();

// toutes ces adresses demandent d'être connecté
router.use(auth);

// lire ma fiche infos (signature, prix, liens...)
router.get("/", getProfile);
// enregistrer ma fiche (après vérification des données)
router.put("/", validate(sellerProfileSchema), updateProfile);

// on exporte pour routes/index.js
export default router;
