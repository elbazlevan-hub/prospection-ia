// ==========================================================================
// FICHIER : routes/offer.routes.js
//
// À QUOI IL SERT : Les adresses des offres : créer, lire, modifier, supprimer (CRUD) + chercher, analyser, débloquer, exporter.
//
// COMMENT ÇA MARCHE :
//   router.use(auth) en haut : TOUTES ces routes demandent d'être connecté.
//   "/templates" est déclaré AVANT "/:id", sinon Express croirait que « templates » est un id.
//   :id = un paramètre dans l'adresse, lu dans le controller avec req.params.id.
//
// UTILISÉ PAR : routes/index.js (/api/offers).
//
// MOTS À CONNAÎTRE : CRUD = Create, Read, Update, Delete ; PUT = remplacer ; DELETE = supprimer
// ==========================================================================

import { Router } from "express";
// auth = vérifie qu'on est connecté
import { auth } from "../middlewares/auth.middleware.js";
// validate = vérifie les données envoyées avec Zod
import { validate } from "../middlewares/validate.middleware.js";
// aiLimiter = 60 appels à l'IA par heure maximum ; searchLimiter = 20 recherches par heure (chaque appel à l'IA ou à Google nous coûte de l'argent)
import { aiLimiter, searchLimiter } from "../middlewares/rateLimit.middleware.js";
// les règles Zod des offres
import { offerSchema, suggestOfferSchema, unlockSchema } from "../validations/offer.schema.js";
// les fonctions du controller des offres (créer, lire, modifier, supprimer...)
import {
  createOffer,
  getOffers,
  getOfferById,
  updateOffer,
  deleteOffer,
  getTemplates,
  suggest,
  unlockBest,
} from "../controllers/offer.controller.js";
// les fonctions des autres controllers utilisés par les offres
import { searchBusinesses, getOfferLeads } from "../controllers/search.controller.js";
import { analyzeLeads } from "../controllers/analyze.controller.js";
import { generateOfferMessages } from "../controllers/message.controller.js";
import { exportLeadsCsv } from "../controllers/export.controller.js";

// on crée le groupe d'adresses /api/offers
const router = Router();

router.use(auth); // auth s'applique à TOUTES les routes en dessous : il faut être connecté

// "/templates" doit être écrit AVANT "/:id" : sinon Express croirait que le mot « templates » est un id d'offre
router.get("/templates", getTemplates);                          // modèles d'offres par métier
router.post("/suggest", aiLimiter, validate(suggestOfferSchema), suggest);  // AIDY remplit l'offre à partir d'un texte

// créer une offre : on vérifie les données (Zod), puis createOffer l'enregistre
router.post("/", validate(offerSchema), createOffer);
// lire toutes mes offres
router.get("/", getOffers);
// lire UNE offre (:id = son identifiant dans l'adresse)
router.get("/:id", getOfferById);
// modifier une offre (PUT = on renvoie toute l'offre)
router.put("/:id", validate(offerSchema), updateOffer);
// supprimer une offre
router.delete("/:id", deleteOffer);

// les actions sur une offre (:id = l'id de l'offre, lu avec req.params.id)
router.post("/:id/search", searchLimiter, searchBusinesses); // lance la recherche Google
router.post("/:id/analyze", searchLimiter, analyzeLeads);    // analyse les sites + calcule les scores
router.post("/:id/messages", aiLimiter, generateOfferMessages); // messages IA pour les meilleurs prospects
router.get("/:id/export", exportLeadsCsv);   // fichier CSV / Excel des prospects
router.get("/:id/leads", getOfferLeads);      // les prospects trouvés (triés par score, verrouillés masqués)
router.post("/:id/unlock", validate(unlockSchema), unlockBest); // débloque les meilleurs (crédits) + messages AIDY

// on exporte pour routes/index.js
export default router;
