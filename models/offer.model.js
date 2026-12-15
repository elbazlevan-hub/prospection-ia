// ==========================================================================
// FICHIER : models/offer.model.js
//
// À QUOI IL SERT : La forme d'une offre dans MongoDB (collection « offers ») : ce que l'utilisateur vend et à qui.
//
// COMMENT ÇA MARCHE :
//   userId relie l'offre à son propriétaire (ref: "User").
//   citiesOf(offer) renvoie les villes de l'offre (vide = tout le pays).
//
// UTILISÉ PAR : offer.controller.js, search.controller.js, analyze.controller.js, lead.controller.js...
//
// MOTS À CONNAÎTRE : ObjectId + ref = lien vers un document d'une autre collection
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";

// la liste des critères (problèmes) vient de lib/scoring.js
import { CRITERIA } from "../lib/scoring.js";

// limite fixe : 60 commerces contactés par jour maximum, pour tous les utilisateurs
export const DAILY_LIMIT = 60;

// on ré-exporte CRITERIA (la liste des problèmes) pour que les autres fichiers puissent l'importer d'ici
export { CRITERIA };

// CURRENCIES = la liste des monnaies acceptées pour le prix d'une offre (codes officiels ISO 4217 : EUR, USD...)
export const CURRENCIES = [
  "EUR", "USD", "GBP", "CHF", "CAD", "AUD", "NZD", "JPY", "CNY", "HKD", "SGD", "INR", "KRW",
  "AED", "SAR", "QAR", "KWD", "ILS", "TRY", "EGP", "MAD", "TND", "DZD", "XOF", "XAF", "ZAR", "NGN", "KES",
  "BRL", "MXN", "ARS", "CLP", "COP", "PEN", "SEK", "NOK", "DKK", "PLN", "CZK", "HUF", "RON", "BGN", "RUB", "UAH",
  "THB", "MYR", "IDR", "PHP", "VND",
];

// new mongoose.Schema({...}) = on décrit la forme d'une offre dans la base : ce que l'utilisateur vend et à qui
const offerSchema = new mongoose.Schema(
  {
    // lien vers l'utilisateur qui a créé l'offre ; index = recherche plus rapide
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    title: { type: String, required: true, trim: true },
    description: { type: String, trim: true, default: "" },
    serviceType: { type: String, required: true, trim: true },          // site, photo, marketing...
    targetCategories: { type: [String], required: true },               // barber, nail salon...
    targetCountry: { type: String, required: true, uppercase: true },   // code ISO : US, FR, GB...
    targetCities: { type: [String], default: [] },                      // une ou plusieurs villes
    targetCity: { type: String, trim: true },                           // ancien champ (1 seule ville), gardé pour les anciennes offres
    criteria: { type: [String], enum: CRITERIA, default: [] },          // problèmes recherchés (vide = tous les commerces du type)
    sellingPoint: { type: String, trim: true },                         // l'avantage du vendeur, ex. "moins cher, en gros, livré dans toute la France"
    cvUrl: { type: String, trim: true },                                // recherche d'emploi (serviceType "job") : lien vers le CV
    messageLanguage: { type: String, required: true, lowercase: true }, // en, fr, es...
    customCriterion: { type: String, trim: true }, // critère libre jugé par l'IA, ex. "restaurants qui semblent avoir besoin d'un service de nettoyage"
    price: { type: Number, min: 0, default: 0 },                        // prix du service (paiement unique)
    priceOnQuote: { type: Boolean, default: false },                    // prix "sur devis" (pas de prix fixe)
    currency: { type: String, enum: CURRENCIES, default: "USD" },
    dailyLimit: { type: Number, default: 60 },        // ancien champ : la limite est maintenant fixe (DAILY_LIMIT)
    includeLandlines: { type: Boolean, default: false },                // montrer aussi les numéros fixes (pour appeler)
    lastSearchAt: Date, // dernière recherche Google (limite : 1 par minute)
  },
  // timestamps: true = createdAt et updatedAt ajoutés tout seuls
  { timestamps: true }
);

// citiesOf : les villes de l'offre (les nouvelles offres ont targetCities, les anciennes avaient une seule targetCity)
// une « ville » qui veut dire « partout » (« toutes les villes », « all »...) n'est pas une vraie ville : elle veut dire « tout le pays »
// EVERYWHERE = une regex (un motif de texte) qui reconnaît ces mots
const EVERYWHERE = /^(tou(t|te|tes|s)|partout|all|every|everywhere|whole|any|todas?|todos?|cualquier|כל)(?=\s|$)/i;
// isEverywhere renvoie vrai si le texte veut dire « tout le pays »
export const isEverywhere = (city) => EVERYWHERE.test(String(city || "").trim());

// renvoie la liste des villes de l'offre
export function citiesOf(offer) {
  // ?. = « si ça existe » ; on prend targetCities, sinon l'ancienne targetCity, sinon une liste vide
  const cities = offer.targetCities?.length ? offer.targetCities : offer.targetCity ? [offer.targetCity] : [];
  return cities.filter((c) => !isEverywhere(c)); // vide = recherche dans tout le pays
}

// on crée le model "Offer" (collection « offers ») et on l'exporte
export default mongoose.model("Offer", offerSchema);
