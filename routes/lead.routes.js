// ==========================================================================
// FICHIER : routes/lead.routes.js
//
// À QUOI IL SERT : Les adresses des prospects (leads) : voir un prospect, changer son statut, noter un envoi, débloquer, réponse IA...
//
// COMMENT ÇA MARCHE :
//   Toutes protégées par router.use(auth).
//   "/search" est AVANT "/:id" pour la même raison que dans offer.routes.js.
//
// UTILISÉ PAR : routes/index.js (/api/leads).
//
// MOTS À CONNAÎTRE : PATCH = modifier une partie seulement (ex. juste le statut)
// ==========================================================================

import { Router } from "express";
import { auth } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { aiLimiter } from "../middlewares/rateLimit.middleware.js";
import { updateLeadSchema, contactLeadSchema, blockLeadSchema, replySchema, replySentSchema } from "../validations/lead.schema.js";
import { getLead, updateLead, contactLead, blockLead, unlockLead, replyToLead, replySent, reportBadPhone, searchLeads } from "../controllers/lead.controller.js";
import { regenerateLeadMessage } from "../controllers/message.controller.js";

const router = Router();

router.use(auth); // toutes les routes des prospects demandent d'être connecté

router.get("/search", searchLeads);                                    // ?q= : retrouver un commerce débloqué (nom, tél., email)
router.get("/:id", getLead);                                          // prospect + message + liens d'envoi
router.patch("/:id", validate(updateLeadSchema), updateLead);         // statut, notes, montant
router.post("/:id/contact", validate(contactLeadSchema), contactLead); // message ou relance envoyé
router.post("/:id/block", validate(blockLeadSchema), blockLead);       // ne plus jamais contacter
router.post("/:id/message", aiLimiter, regenerateLeadMessage);                    // (ré)écrire le message IA
router.post("/:id/unlock", unlockLead);                                // débloquer (1 crédit) + message AIDY
router.post("/:id/bad-phone", reportBadPhone);                          // le numéro ne marche pas (crédit rendu sous conditions)
router.post("/:id/reply", aiLimiter, validate(replySchema), replyToLead);         // Premium : AIDY classe la réponse et écrit la sienne
router.post("/:id/reply/sent", validate(replySentSchema), replySent);  // la réponse a été envoyée

export default router;
