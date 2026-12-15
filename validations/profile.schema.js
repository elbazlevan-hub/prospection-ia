// ==========================================================================
// FICHIER : validations/profile.schema.js
//
// À QUOI IL SERT : Les règles (schéma Zod) de la fiche infos du vendeur.
//
// UTILISÉ PAR : routes/profile.routes.js via validate(...).
// ==========================================================================

// z = la librairie Zod, qui vérifie la forme des données
import { z } from "zod";

// petite fonction pour ne pas répéter : un texte facultatif de max caractères
const text = (max) => z.string().trim().max(max).optional();
// un lien complet (https://...), facultatif, ou vide
const url = z.string().trim().url("must be a full link (https://...)").max(300).optional().or(z.literal(""));

// PUT /api/profile : la fiche infos du vendeur
export const sellerProfileSchema = z.object({
  // la signature à la fin des messages (60 caractères max)
  signature: text(60),
  // comment le vendeur préfère être contacté : message, appel, ou les deux
  contactPreference: z.enum(["message", "call", "either"]).optional(),
  priceInfo: text(500),
  deliveryTime: text(200),
  portfolioUrl: url,
  bookingUrl: url,
  guarantees: text(300),
  faq: text(1500),
});
