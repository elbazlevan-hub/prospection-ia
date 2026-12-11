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
import { auth } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { aiLimiter, searchLimiter } from "../middlewares/rateLimit.middleware.js";
import { offerSchema, suggestOfferSchema, unlockSchema } from "../validations/offer.schema.js";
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
import { searchBusinesses, getOfferLeads } from "../controllers/search.controller.js";
import { analyzeLeads } from "../controllers/analyze.controller.js";
import { generateOfferMessages } from "../controllers/message.controller.js";
import { exportLeadsCsv } from "../controllers/export.controller.js";

const router = Router();

router.use(auth); // toutes les routes des offres demandent d'être connecté

// avant "/:id" : sinon "templates" serait pris pour un id
router.get("/templates", getTemplates);                          // modèles d'offres par métier
router.post("/suggest", aiLimiter, validate(suggestOfferSchema), suggest);  // AIDY remplit l'offre à partir d'un texte

router.post("/", validate(offerSchema), createOffer);
router.get("/", getOffers);
router.get("/:id", getOfferById);
router.put("/:id", validate(offerSchema), updateOffer);
router.delete("/:id", deleteOffer);

router.post("/:id/search", searchLimiter, searchBusinesses); // lance la recherche Google
router.post("/:id/analyze", searchLimiter, analyzeLeads);    // analyse les sites + calcule les scores
router.post("/:id/messages", aiLimiter, generateOfferMessages); // messages IA pour les meilleurs prospects
router.get("/:id/export", exportLeadsCsv);   // fichier CSV / Excel des prospects
router.get("/:id/leads", getOfferLeads);      // les prospects trouvés (triés par score, verrouillés masqués)
router.post("/:id/unlock", validate(unlockSchema), unlockBest); // débloque les meilleurs (crédits) + messages AIDY

export default router;
