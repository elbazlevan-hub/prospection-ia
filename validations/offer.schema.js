// ==========================================================================
// FICHIER : validations/offer.schema.js
//
// À QUOI IL SERT : Les règles (schémas Zod) d'une offre : titre, pays, catégories, villes, prix, critères...
//
// UTILISÉ PAR : routes/offer.routes.js via validate(...).
// ==========================================================================

// z = la librairie Zod, qui vérifie la forme des données
import { z } from "zod";
// on réutilise les listes du modèle : les critères possibles et les monnaies
import { CRITERIA, CURRENCIES } from "../models/offer.model.js";

// même schéma pour POST (création) et PUT (remplacement complet)
export const offerSchema = z
  .object({
    // le titre : 3 à 100 caractères
    title: z.string().trim().min(3, "title must be at least 3 characters").max(100),
    description: z.string().trim().max(1000).optional(),
    serviceType: z.string().trim().min(2, "serviceType is required"),
    // z.array = une liste ; ici une liste de 1 à 10 catégories
    targetCategories: z
      .array(z.string().trim().min(2))
      .min(1, "choose at least one category")
      .max(10, "max 10 categories"),
    // length(2) = exactement 2 lettres (ex. US, FR)
    targetCountry: z.string().trim().length(2, "targetCountry = ISO code (US, FR, GB...)"),
    targetCities: z.array(z.string().trim().min(2)).max(10, "max 10 cities").optional(),
    targetCity: z.string().trim().min(2).optional(), // ancien format (1 ville), encore accepté
    // default([]) = si rien n'est envoyé, on met une liste vide
    criteria: z.array(z.enum(CRITERIA)).default([]), // facultatif : vide = tous les commerces du type
    sellingPoint: z.string().trim().max(300, "max 300 characters").optional(),
    // or(z.literal("")) = on accepte aussi un champ vide
    cvUrl: z.string().trim().url("must be a full link (https://...)").max(500).optional().or(z.literal("")),
    messageLanguage: z.string().trim().length(2, "messageLanguage = 2 letters (en, fr, es...)"),
    customCriterion: z.string().trim().min(5, "customCriterion is too short").max(300).optional(),
    // default(0) = si le prix n'est pas envoyé, il vaut 0
    price: z.number().min(0, "price must be positive").max(1_000_000).default(0),
    priceOnQuote: z.boolean().default(false),
    currency: z.enum(CURRENCIES).default("USD"),
    includeLandlines: z.boolean().default(false),
  })
  // une recherche = (villes x catégories) : on limite pour protéger le quota Google
  .refine((o) => (o.targetCities?.length || 1) * o.targetCategories.length <= 20, {
    message: "too many searches: cities x categories must be 20 or less",
    path: ["targetCities"],
  })
  // on range tout dans targetCities (sans doublons)
  .transform(({ targetCity, targetCities, ...rest }) => {
    // new Set(...) enlève les doublons ; ... (spread) met les éléments de plusieurs listes ensemble
    const cities = [...new Set([...(targetCities || []), ...(targetCity ? [targetCity] : [])])];
    // on renvoie les données nettoyées : c'est ce que reçoit le controller dans req.body
    return { ...rest, targetCities: cities, targetCity: cities[0] };
  });

// POST /api/offers/suggest : AIDY remplit l'offre à partir d'une description libre
export const suggestOfferSchema = z.object({
  // le texte de l'utilisateur : 15 à 1500 caractères
  text: z.string().trim().min(15, "describe what you sell in at least 15 characters").max(1500),
  // toUpperCase = on met en majuscules (us -> US)
  country: z.string().trim().length(2, "country = ISO code (US, FR, GB...)").toUpperCase().optional(),
  city: z.string().trim().min(2).max(80).optional(),
  language: z.string().trim().length(2, "language = 2 letters (en, fr, es...)").toLowerCase().optional(),
});

// POST /api/offers/:id/unlock : débloquer les meilleurs prospects
export const unlockSchema = z.object({
  // int() = un nombre entier ; entre 1 et 100 ; 5 si rien n'est envoyé
  count: z.number().int().min(1).max(100, "max 100 leads at once").default(5),
});
