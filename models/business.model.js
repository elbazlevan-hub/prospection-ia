// ==========================================================================
// FICHIER : models/business.model.js
//
// À QUOI IL SERT : La forme d'un commerce trouvé sur Google (collection « businesses »).
//
// COMMENT ÇA MARCHE :
//   Un commerce est enregistré UNE seule fois (googlePlaceId unique) et partagé entre toutes les offres.
//   analysis = le résultat de la visite de son site (a un site ? adapté au mobile ? réservation en ligne ?).
//
// UTILISÉ PAR : search.controller.js (création), analyze.controller.js (analyse), et les leads via populate.
//
// MOTS À CONNAÎTRE : unique = MongoDB refuse deux documents avec la même valeur
// ==========================================================================

import mongoose from "mongoose";

// un commerce trouvé sur Google Places (partagé entre toutes les offres)
const businessSchema = new mongoose.Schema(
  {
    googlePlaceId: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    category: { type: String, trim: true },
    country: { type: String, uppercase: true },
    city: { type: String, trim: true },
    address: { type: String, trim: true },
    phone: { type: String, trim: true },        // portable seulement (pas de fixe), format international : +33 6..., +44 7...
    landline: { type: String, trim: true },     // numéro fixe (seulement pour appeler, si l'offre l'autorise)
    // « numéro qui ne marche pas » : signalements des utilisateurs (1 par utilisateur)
    phoneReports: [{ userId: mongoose.Schema.Types.ObjectId, phone: String, at: Date, _id: false }],
    badPhones: [String],                        // numéros confirmés faux (2 signalements) : plus jamais proposés
    photoCount: { type: Number, min: 0 },       // photos sur la fiche Google (Google en renvoie 10 max)
    hasHours: Boolean,                          // horaires renseignés sur la fiche Google
    website: { type: String, trim: true },
    email: { type: String, trim: true, lowercase: true },
    instagram: { type: String, trim: true },
    rating: { type: Number, min: 0, max: 5 },
    reviewCount: { type: Number, min: 0 },     // nombre d'avis Google
    language: { type: String, lowercase: true },
    // résultat de l'analyse du site (rempli par POST /api/offers/:id/analyze)
    analysis: {
      hasWebsite: Boolean,      // a un vrai site (pas juste un réseau social)
      socialOnly: Boolean,      // seulement Facebook / Instagram / Linktree
      siteReachable: Boolean,   // le site répond
      blockedByBot: Boolean,    // le site bloque les robots : impossible de l'analyser
      https: Boolean,
      mobileFriendly: Boolean,
      copyrightYear: Number,
      outdatedSignals: [String], // noHttps, notMobile, oldCopyright, oldTech, siteDown
      isOutdated: Boolean,
      whatsappBooking: Boolean, // lien WhatsApp pour réserver / commander
      onlineBooking: Boolean,   // outil de réservation ou de commande en ligne détecté
      deliveryPlatforms: [String], // Wolt, Uber Eats, 10bis... (la commande en ligne existe déjà)
      hasSocialLinks: Boolean,
    },
    analyzedAt: Date,
    // avis Google (5 max), gardés 30 jours pour ne pas les redemander
    reviews: [{ rating: Number, text: String, _id: false }],
    reviewsFetchedAt: Date,
  },
  { timestamps: true }
);

export default mongoose.model("Business", businessSchema);
