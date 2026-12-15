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
// auth = vérifie qu'on est connecté
import { auth } from "../middlewares/auth.middleware.js";
// validate = vérifie les données envoyées avec Zod
import { validate } from "../middlewares/validate.middleware.js";
// aiLimiter = pas plus de 60 appels à l'IA par heure
import { aiLimiter } from "../middlewares/rateLimit.middleware.js";
// les règles Zod des actions sur un prospect
import { updateLeadSchema, contactLeadSchema, blockLeadSchema, replySchema, replySentSchema } from "../validations/lead.schema.js";
// les fonctions du controller des prospects
import { getLead, updateLead, contactLead, blockLead, unlockLead, replyToLead, replySent, reportBadPhone, searchLeads } from "../controllers/lead.controller.js";
// la fonction qui fait écrire le message par l'IA
import { regenerateLeadMessage } from "../controllers/message.controller.js";

// on crée le groupe d'adresses /api/leads
const router = Router();

router.use(auth); // toutes les routes des prospects demandent d'être connecté

// attention : "/search" est AVANT "/:id", sinon Express croirait que "search" est un id
router.get("/search", searchLeads);                                    // ?q= : retrouver un commerce débloqué (nom, tél., email)
router.get("/:id", getLead);                                          // prospect + message + liens d'envoi
router.patch("/:id", validate(updateLeadSchema), updateLead);         // PATCH = modifier seulement certains champs : statut, notes, montant
router.post("/:id/contact", validate(contactLeadSchema), contactLead); // l'utilisateur a envoyé le message (ou la relance) : on note la date et on prévoit la relance suivante
router.post("/:id/block", validate(blockLeadSchema), blockLead);       // ne plus jamais contacter
router.post("/:id/message", aiLimiter, regenerateLeadMessage);                    // (ré)écrire le message IA
router.post("/:id/unlock", unlockLead);                                // débloquer (1 crédit) + message AIDY
router.post("/:id/bad-phone", reportBadPhone);                          // « le numéro ne marche pas » : le numéro est caché, et le crédit est rendu si les règles sont respectées
router.post("/:id/reply", aiLimiter, validate(replySchema), replyToLead);         // Premium : AIDY classe la réponse et écrit la sienne
router.post("/:id/reply/sent", validate(replySentSchema), replySent);  // la réponse a été envoyée

// on exporte pour routes/index.js
export default router;
