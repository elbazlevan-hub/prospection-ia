// ==========================================================================
// FICHIER : controllers/message.controller.js
//
// À QUOI IL SERT : Fait écrire par l'IA le message de prospection de chaque prospect.
//
// COMMENT ÇA MARCHE :
//   generateFor : rassemble les infos (problèmes, avis Google, concurrents) puis appelle writeMessage (lib).
//   runInParallel : écrit plusieurs messages en même temps, sans dépasser la limite de l'API.
//
// UTILISÉ PAR : lead.controller.js (déblocage), routes/offer.routes.js et lead.routes.js (réécrire).
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";
// les modèles : offres, prospects, utilisateurs
import Offer from "../models/offer.model.js";
import Lead from "../models/lead.model.js";
import User, { senderNameOf } from "../models/user.model.js";
// writeMessage = l'IA qui écrit le message
import { writeMessage } from "../lib/messageWriter.js";
// getPlaceReviews = va chercher les avis Google d'un commerce
import { getPlaceReviews } from "../lib/googlePlaces.js";
// isLocked = le prospect est-il verrouillé ?
import { isLocked } from "../lib/locking.js";
// withLinks = ajoute les liens d'envoi au prospect
import { withLinks } from "./lead.controller.js";

// les avis Google sont gardés 30 jours
const REVIEWS_CACHE_DAYS = 30;
const PARALLEL = 2; // messages écrits en même temps (les nouveaux comptes Claude ont une limite par minute)
const MAX_PER_CALL = 30; // limite de coût par appel

// compare un commerce avec les autres commerces de la même catégorie dans l'offre
// renvoie combien de concurrents ont un site ou une réservation en ligne
function competitorsOf(business, allLeads) {
  // map = on prend le commerce de chaque prospect
  const others = allLeads
    .map((l) => l.businessId)
    .filter(
      (b) =>
        b &&
        // pas le commerce lui-même
        String(b._id) !== String(business._id) &&
        // même catégorie (ex. coiffeur)
        b.category === business.category &&
        b.city === business.city && // même ville (une offre peut avoir plusieurs villes)
        b.analyzedAt
    );
  return {
    // total = nombre de concurrents comparés
    total: others.length,
    // combien ont un site (analysis?. = « si l'analyse existe »)
    withWebsite: others.filter((b) => b.analysis?.hasWebsite).length,
    withOnlineBooking: others.filter((b) => b.analysis?.onlineBooking).length,
  };
}

// avis Google du commerce (depuis le cache si récents)
async function reviewsOf(business, language) {
  // la date d'il y a 30 jours
  const limit = Date.now() - REVIEWS_CACHE_DAYS * 24 * 60 * 60 * 1000;
  // avis déjà récupérés il y a moins de 30 jours : on les réutilise
  if (business.reviewsFetchedAt && business.reviewsFetchedAt.getTime() > limit) return business.reviews;
  // pas d'avis sur Google : liste vide
  if (!business.reviewCount) return [];
  // sinon on va les chercher chez Google
  business.reviews = await getPlaceReviews(business.googlePlaceId, language);
  business.reviewsFetchedAt = new Date();
  // on enregistre le commerce avec ses avis
  await business.save();
  return business.reviews;
}

// écrit et enregistre le message d'un lead
// seller = la fiche infos du vendeur (préférence message/appel, lien vers ses réalisations)
export async function generateFor(lead, offer, allLeads, senderName, seller = {}) {
  // le commerce du prospect
  const business = lead.businessId;
  // ses avis Google (dans la langue de l'offre)
  const reviews = await reviewsOf(business, offer.messageLanguage);
  // on donne toutes les infos réelles à l'IA, qui écrit le message
  const result = await writeMessage({
    offer,
    business,
    matchReasons: lead.matchReasons,
    // map = pour chaque avis, on garde seulement la note et le texte
    reviews: reviews.map((r) => ({ rating: r.rating, text: r.text })),
    competitors: competitorsOf(business, allLeads),
    senderName,
    contactPreference: seller.contactPreference,
    portfolioUrl: seller.portfolioUrl,
  });

  // on range le résultat de l'IA dans le prospect
  lead.message = result.message;
  lead.emailSubject = result.subject;
  lead.painPoints = result.painPoints;
  // seulement si l'offre a un critère libre (sinon undefined = rien)
  lead.customFit = offer.customCriterion ? result.fits : undefined;
  lead.customFitReason = offer.customCriterion ? result.fitReason : undefined;
  lead.messageGeneratedAt = new Date();
  // on enregistre le prospect avec son message
  await lead.save();
  return lead;
}

// exécute fn sur chaque élément, 2 à la fois ; renvoie les erreurs et ce qui a réussi
export async function runInParallel(items, fn) {
  let index = 0;
  const errors = [];
  const done = [];
  // un « ouvrier » qui traite les éléments un par un
  async function worker() {
    while (index < items.length) {
      const item = items[index++];
      // try / catch : si un message échoue, on continue avec les autres
      try {
        await fn(item);
        done.push(item);
      } catch (err) {
        // on affiche l'erreur dans le terminal
        console.error("Message generation failed:", err.message);
        errors.push(err);
      }
    }
  }
  // on lance 2 ouvriers en même temps et on attend qu'ils aient fini
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
  return { errors, done };
}

// POST /api/offers/:id/messages?limit=10&force=true
// écrit les messages IA pour les meilleurs prospects de l'offre (par score)
export async function generateOfferMessages(req, res) {
  // l'id de l'offre doit avoir le bon format
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid offer id" });
  }
  // on cherche l'offre (qui m'appartient)
  const offer = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  // parseInt = transforme le texte en nombre ; on garde entre 1 et 30
  const limit = Math.min(Math.max(parseInt(req.query.limit) || 10, 1), MAX_PER_CALL);
  // ?force=true = réécrire aussi les messages déjà écrits
  const force = req.query.force === "true";

  // tous les prospects de l'offre, triés par score
  const allLeads = await Lead.find({ offerId: offer._id, userId: req.userId })
    .populate("businessId")
    .sort({ score: -1, createdAt: -1 });

  // on garde les débloqués, avec un problème, et sans message (sauf force)
  const toWrite = allLeads
    .filter((l) => l.businessId && !isLocked(l) && l.score > 0 && (force || !l.message)) // seulement les débloqués
    // slice(0, limit) = on garde seulement les premiers
    .slice(0, limit);

  if (toWrite.length === 0) {
    return res.status(200).json({ written: 0, message: "No lead to write: run the analysis, unlock leads, or use ?force=true" });
  }

  const user = await User.findById(req.userId);
  // on écrit les messages, 2 à la fois
  const { errors, done } = await runInParallel(toWrite, (lead) => generateFor(lead, offer, allLeads, senderNameOf(user), user.sellerProfile || {}));

  // si toutes les écritures ont échoué (ex. clé IA invalide), on renvoie l'erreur
  // throw = on envoie l'erreur à error.middleware.js
  if (errors.length === toWrite.length) throw errors[0];

  // on renvoie un résumé : écrits, ratés, et les messages
  res.status(200).json({
    written: toWrite.length - errors.length,
    failed: errors.length,
    errors: errors.length ? [...new Set(errors.map((e) => e.message))].slice(0, 3) : undefined, // raisons des échecs
    notMatchingCustomCriterion: offer.customCriterion ? done.filter((l) => l.customFit === false).length : undefined,
    // seulement les messages écrits pendant CET appel
    leads: done
      .map((l) => ({ _id: l._id, name: l.businessId.name, score: l.score, subject: l.emailSubject, message: l.message })),
  });
}

// POST /api/leads/:id/message  -> (ré)écrire le message d'un seul prospect
export async function regenerateLeadMessage(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid lead id" });
  }
  // on cherche le prospect (qui m'appartient), avec son commerce
  const lead = await Lead.findOne({ _id: req.params.id, userId: req.userId }).populate("businessId");
  if (!lead) return res.status(404).json({ message: "Lead not found" });
  // il faut d'abord le débloquer
  if (isLocked(lead)) return res.status(403).json({ message: "Unlock this lead first" });

  // l'offre du prospect
  const offer = await Offer.findById(lead.offerId);
  // tous les prospects de l'offre (pour comparer avec les concurrents)
  const allLeads = await Lead.find({ offerId: lead.offerId, userId: req.userId }).populate("businessId");
  const user = await User.findById(req.userId);

  // l'IA réécrit le message
  await generateFor(lead, offer, allLeads, senderNameOf(user), user.sellerProfile || {});
  // on renvoie le prospect avec son nouveau message et ses liens
  res.status(200).json(withLinks(lead, offer, senderNameOf(user)));
}
