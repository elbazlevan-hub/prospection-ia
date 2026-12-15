// ==========================================================================
// FICHIER : lib/offerSuggester.js
//
// À QUOI IL SERT : AIDY remplit une offre tout seul à partir d'une phrase de l'utilisateur (ex. « je fais des sites pour les coiffeurs »).
//
// UTILISÉ PAR : offer.controller.js (suggest).
// ==========================================================================

// AIDY remplit une offre à partir d'une description libre de l'utilisateur
// askClaudeJson = demander à l'IA une réponse rangée (un objet)
import { askClaudeJson } from "./claude.js";
// CRITERIA = la liste des noms des critères
import { CRITERIA } from "./scoring.js";

// pour chaque critère, une explication en anglais pour l'IA
const CRITERIA_HELP = {
  noWebsite: "no website at all",
  socialOnly: "only a Facebook / Instagram / Linktree page instead of a website",
  siteDown: "website does not work",
  oldWebsite: "website looks outdated or not mobile friendly",
  whatsappBooking: "customers book or order through WhatsApp",
  noOnlineBooking: "no online booking or ordering",
  lowRating: "Google rating below 4 stars",
  fewReviews: "fewer than 20 Google reviews",
  noSocial: "website has no links to social media",
  fewPhotos: "fewer than 5 photos on the Google listing",
  noInstagram: "no Instagram account found",
  noHours: "no opening hours on the Google listing",
};

// SYSTEM = les consignes données à l'IA pour remplir une offre
const SYSTEM = `You help a seller set up a B2B prospecting campaign. From the seller's own description of what they sell, fill the campaign with the save_offer tool.
- title and description: in the seller's language.
- serviceType: 1-3 words in English (e.g. "website", "photography").
  If the person is LOOKING FOR A JOB (not selling), serviceType = "job": title = the job they want, description = their experience,
  sellingPoint = their availability, criteria = EMPTY, targetCategories = the businesses that hire for this job.
- targetCategories: 2 to 5 types of local businesses to search on Google Maps, in English, plain words (e.g. "restaurant", "hair salon").
  If the seller names the businesses they want (e.g. "for restaurants", "for barbers"), use exactly those and nothing else.
  Otherwise pick the types that MOST need this service and that are close to each other (e.g. a booking tool: hair salon, barber, nail salon),
  never a mix of unrelated trades.
- criteria: the signals that show a business NEEDS this service (1 to 5 keys from the allowed list).
  These signals are about online presence (website, booking, Google listing, social media). If the seller sells a product or a
  service that has nothing to do with online presence (e.g. water bottles, coffee, office supplies, cleaning), return an EMPTY list.
- sellingPoint: the seller's main advantage in a few words, in the seller's language (e.g. "cheaper, in bulk, delivered everywhere"), or empty.
- customCriterion: one extra condition the AI can check from reviews or data, in English, or empty if the criteria are enough.
- messageLanguage: 2-letter code of the language the messages should be written in.
// on donne à l'IA la liste des critères autorisés avec leur explication
Allowed criteria: ${CRITERIA.map((c) => `${c} (${CRITERIA_HELP[c]})`).join("; ")}.`;

// le « formulaire » que l'IA doit remplir
const OFFER_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    description: { type: "string" },
    serviceType: { type: "string" },
    targetCategories: { type: "array", items: { type: "string" } },
    // enum = l'IA ne peut choisir QUE des critères de la liste
    criteria: { type: "array", items: { type: "string", enum: CRITERIA } },
    customCriterion: { type: "string" },
    sellingPoint: { type: "string" },
    messageLanguage: { type: "string" },
  },
  required: ["title", "description", "serviceType", "targetCategories", "criteria", "messageLanguage"],
};

// text = la description écrite par l'utilisateur
export async function suggestOffer({ text, country, city, language }) {
  // prompt = le texte envoyé à l'IA (description + pays + ville + langue)
  const prompt = `Seller description: ${text}\nTarget country: ${country || "unknown"}\nTarget city: ${city || "unknown"}\nPreferred message language: ${language || "same as the description"}`;
  // on demande à l'IA de remplir le formulaire
  const raw = await askClaudeJson({
    system: SYSTEM,
    prompt,
    maxTokens: 600,
    name: "save_offer",
    description: "Save the prospecting campaign",
    schema: OFFER_SCHEMA,
  });

  // on ne garde que des valeurs valides (l'IA peut se tromper)
  // new Set = enlève les doublons ; on garde seulement les critères qui existent
  const criteria = [...new Set((raw.criteria || []).filter((c) => CRITERIA.includes(c)))];
  // catégories : du texte d'au moins 2 lettres, 5 maximum
  const categories = (raw.targetCategories || []).filter((c) => typeof c === "string" && c.trim().length >= 2).slice(0, 5);
  // on renvoie une offre propre (slice = on coupe les textes trop longs)
  return {
    title: String(raw.title || "").slice(0, 100),
    description: String(raw.description || "").slice(0, 1000),
    serviceType: String(raw.serviceType || "service").slice(0, 50),
    targetCategories: categories,
    criteria,
    // ?.trim() = s'il y a un vrai texte (pas seulement des espaces)
    sellingPoint: raw.sellingPoint?.trim() ? String(raw.sellingPoint).trim().slice(0, 300) : undefined,
    customCriterion: raw.customCriterion?.trim() ? String(raw.customCriterion).slice(0, 300) : undefined,
    // regex : exactement 2 lettres minuscules (ex. fr), sinon la langue choisie, sinon l'anglais
    messageLanguage: /^[a-z]{2}$/.test(raw.messageLanguage || "") ? raw.messageLanguage : language || "en",
    targetCountry: country,
    // une liste avec la ville, ou une liste vide
    targetCities: city ? [city] : [],
  };
}
