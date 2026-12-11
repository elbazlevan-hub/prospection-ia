// ==========================================================================
// FICHIER : validations/profile.schema.js
//
// À QUOI IL SERT : Les règles (schéma Zod) de la fiche infos du vendeur.
//
// UTILISÉ PAR : routes/profile.routes.js via validate(...).
// ==========================================================================

import { z } from "zod";

const text = (max) => z.string().trim().max(max).optional();
const url = z.string().trim().url("must be a full link (https://...)").max(300).optional().or(z.literal(""));

// PUT /api/profile : la fiche infos du vendeur
export const sellerProfileSchema = z.object({
  signature: text(60),
  contactPreference: z.enum(["message", "call", "either"]).optional(),
  priceInfo: text(500),
  deliveryTime: text(200),
  portfolioUrl: url,
  bookingUrl: url,
  guarantees: text(300),
  faq: text(1500),
});
