// ==========================================================================
// FICHIER : lib/googlePlaces.js
//
// À QUOI IL SERT : Parle à l'API Google Places : chercher des commerces par texte (ex. « barber London ») et lire leurs avis.
//
// COMMENT ÇA MARCHE :
//   On demande seulement les champs utiles (FieldMask), sinon Google refuse.
//   Jusqu'à 3 pages de 20 résultats = 60 commerces par recherche.
//
// UTILISÉ PAR : search.controller.js, message.controller.js.
//
// MOTS À CONNAÎTRE : API = un service qu'on appelle avec fetch ; clé API = le mot de passe du service (dans .env)
// ==========================================================================

import { mobileOnly } from "./phone.js";
// Appel à Google Places API (New) - Text Search
// doc : https://developers.google.com/maps/documentation/places/web-service/text-search

const URL = "https://places.googleapis.com/v1/places:searchText";

// les champs qu'on demande à Google (obligatoire, sinon erreur)
const FIELDS = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.internationalPhoneNumber",
  "places.websiteUri",
  "places.rating",
  "places.userRatingCount",
  "places.primaryTypeDisplayName",
  "places.photos",              // pour compter les photos de la fiche (10 max renvoyées)
  "places.regularOpeningHours", // horaires renseignés ou pas
  "places.businessStatus",      // OPERATIONAL, CLOSED_TEMPORARILY, CLOSED_PERMANENTLY
  "nextPageToken", // pour récupérer la page suivante
].join(",");

const MAX_PAGES = 3; // Google donne au maximum 3 pages de 20 = 60 résultats

// erreur avec un code HTTP, gérée par le error middleware
function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// enlève les champs vides (ex. pas de site web -> pas de champ "website")
function removeEmpty(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null));
}

// une seule page de résultats Google (20 max)
async function fetchPage({ query, country, language, pageToken, key }) {
  const response = await fetch(URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": key,
      "X-Goog-FieldMask": FIELDS,
    },
    body: JSON.stringify({
      textQuery: query,
      regionCode: country,   // limite/oriente la recherche au pays
      languageCode: language,
      pageSize: 20,
      ...(pageToken && { pageToken }), // page suivante
    }),
  });

  const data = await response.json();
  if (!response.ok) {
    // ex. clé invalide, quota dépassé, API pas activée
    console.error("Google Places error:", data.error?.message);
    throw httpError(502, `Google Places error: ${data.error?.message || response.status}`);
  }
  return data;
}

// cherche des commerces : ex. query = "barber London", country = "GB", language = "en"
// renvoie jusqu'à 60 commerces (3 pages de 20)
export async function searchPlaces({ query, country, language }) {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) throw httpError(500, "GOOGLE_PLACES_API_KEY is missing in .env");

  const places = [];
  let pageToken;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await fetchPage({ query, country, language, pageToken, key });
    places.push(...(data.places || []));
    pageToken = data.nextPageToken;
    if (!pageToken) break; // plus de résultats
  }

  // on transforme la réponse Google en objets simples pour notre collection businesses
  // les commerces fermés (pour toujours ou pour un moment) ne sont jamais proposés
  return places.filter((p) => !p.businessStatus || p.businessStatus === "OPERATIONAL").map((p) =>
    removeEmpty({
      googlePlaceId: p.id,
      name: p.displayName?.text,
      category: p.primaryTypeDisplayName?.text,
      address: p.formattedAddress,
      phone: mobileOnly(p.internationalPhoneNumber, country), // portable (WhatsApp possible)
      // fixe gardé à part : montré seulement si l'offre l'autorise (includeLandlines)
      landline: mobileOnly(p.internationalPhoneNumber, country) ? undefined : p.internationalPhoneNumber,
      photoCount: p.photos ? p.photos.length : 0,
      hasHours: Boolean(p.regularOpeningHours),
      website: p.websiteUri,
      rating: p.rating,
      reviewCount: p.userRatingCount,
    })
  );
}

// les avis Google d'un commerce (5 max) - utilisés par l'IA pour personnaliser le message
export async function getPlaceReviews(placeId, language) {
  const key = process.env.GOOGLE_PLACES_API_KEY;
  if (!key) throw httpError(500, "GOOGLE_PLACES_API_KEY is missing in .env");

  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=${language || "en"}`;
  const response = await fetch(url, {
    headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": "reviews" },
  });
  const data = await response.json();
  if (!response.ok) {
    console.error("Google Places reviews error:", data.error?.message);
    return []; // pas grave : le message sera écrit sans les avis
  }
  return (data.reviews || []).slice(0, 5).map((r) => ({
    rating: r.rating,
    text: (r.text?.text || r.originalText?.text || "").slice(0, 500),
  }));
}
