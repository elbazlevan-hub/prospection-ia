// ==========================================================================
// FICHIER : controllers/analyze.controller.js
//
// À QUOI IL SERT : L'analyse : visite le site de chaque commerce, trouve ses problèmes et calcule son score.
//
// COMMENT ÇA MARCHE :
//   1. analyzeWebsite (lib) visite les sites, 6 en même temps (runInParallel).
//   2. Les commerces impossibles à contacter et encore verrouillés sont supprimés.
//   3. scoreBusiness (lib/scoring.js) calcule le score selon les critères de l'offre.
//
// UTILISÉ PAR : routes/offer.routes.js (/:id/analyze).
//
// MOTS À CONNAÎTRE : Promise.all = lancer plusieurs tâches en même temps et attendre la fin de toutes
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";
// les modèles : offres, commerces, prospects
import Offer from "../models/offer.model.js";
import Business from "../models/business.model.js";
import Lead from "../models/lead.model.js";
// analyzeWebsite = notre fonction qui visite le site d'un commerce
import { analyzeWebsite } from "../lib/analyzeWebsite.js";
// scoreBusiness = notre fonction qui calcule le score
import { scoreBusiness } from "../lib/scoring.js";
// outils pour les numéros de téléphone
import { isMobile, landlineOf } from "../lib/phone.js";
// outils pour les prospects verrouillés
import { canContact, isLocked } from "../lib/locking.js";

const CACHE_DAYS = 7;       // un commerce analysé il y a moins de 7 jours n'est pas ré-analysé
// date de la dernière amélioration de l'analyse : un commerce analysé AVANT cette date est ré-analysé automatiquement, pour profiter des nouvelles détections
// (ex. le 24/11 : AIDY reconnaît maintenant Ontopo, Tabit et d'autres outils de réservation de table)
const ANALYZER_UPDATED = new Date("2026-11-24T00:00:00Z").getTime();
const PARALLEL = 6;         // nombre de sites visités en même temps

// runInParallel = traite une liste d'éléments, PARALLEL (6) à la fois au lieu d'un par un : visiter 60 sites prend ainsi 10 fois moins de temps
// items = la liste à traiter ; fn = ce qu'on fait sur chaque élément
async function runInParallel(items, fn) {
  // index = le numéro du prochain élément à traiter (partagé par tous les « ouvriers »)
  let index = 0;
  // un « ouvrier » prend le prochain élément, le traite, puis recommence
  async function worker() {
    // tant qu'il reste des éléments
    while (index < items.length) {
      // index++ = on prend l'élément puis on avance au suivant
      const item = items[index++];
      await fn(item);
    }
  }
  // Array.from({ length: 6 }, worker) = on lance 6 ouvriers en même temps ; Promise.all attend qu'ils aient tous fini
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
}

// POST /api/offers/:id/analyze   (?force=true pour ré-analyser même les sites récents)
// analyse le site de chaque prospect de l'offre, puis calcule son score et ses raisons
export async function analyzeLeads(req, res) {
  // l'id de l'offre doit avoir le bon format
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid offer id" });
  }

  // on cherche l'offre (qui m'appartient)
  const offer = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  // let = une variable qu'on pourra changer plus tard ; populate remplace l'id du commerce par le commerce
  let leads = await Lead.find({ offerId: offer._id, userId: req.userId }).populate("businessId");
  if (leads.length === 0) {
    return res.status(200).json({ message: "No leads yet: run the search first", leads: 0 });
  }

  // 1) analyser les sites (sauf ceux déjà analysés récemment)
  // la date d'il y a 7 jours (en millisecondes)
  const limit = Date.now() - CACHE_DAYS * 24 * 60 * 60 * 1000;
  const toAnalyze = leads
    // map = pour chaque prospect, on prend son commerce
    .map((l) => l.businessId)
    // filter = on garde ceux à analyser : ?force=true, jamais analysés, ou analysés trop anciennement
    .filter((b) => b && (req.query.force === "true" || !b.analyzedAt || b.analyzedAt.getTime() < Math.max(limit, ANALYZER_UPDATED)));

  // on visite les sites, 6 à la fois
  await runInParallel(toAnalyze, async (business) => {
    // on récupère les contacts trouvés sur le site, et le reste dans analysis
    const { contacts = {}, ...analysis } = await analyzeWebsite(business.website, business.country);
    // on range le résultat de l'analyse dans le commerce
    business.analysis = analysis;
    // les contacts viennent du site : on les met à jour à chaque analyse
    if (contacts.email) business.email = contacts.email;
    if (contacts.instagram) business.instagram = contacts.instagram;
    // on ne garde que des portables : un fixe (ancienne donnée) est remplacé ou effacé
    if (business.phone && !isMobile(business.phone, business.country)) {
      business.landline = business.landline || landlineOf(business); // le fixe est gardé à part
      business.phone = undefined;
    }
    if (!business.phone && contacts.phone && !business.badPhones?.includes(contacts.phone)) business.phone = contacts.phone;
    // on note la date de l'analyse
    business.analyzedAt = new Date();
    // on enregistre le commerce dans MongoDB
    await business.save();
  });

  // 2) les commerces encore verrouillés sans AUCUN contact (ni portable, ni email, ni Instagram, même après la visite de leur site)
  //    sont supprimés : AIDY ne propose que des commerces qu'on peut vraiment contacter
  // on garde les prospects verrouillés qu'on ne peut pas contacter
  const unreachable = leads.filter((l) => l.businessId && isLocked(l) && !canContact(l.businessId, offer));
  // on les supprime de la base
  if (unreachable.length) await Lead.deleteMany({ _id: { $in: unreachable.map((l) => l._id) } });
  // Set des id supprimés (String = on transforme l'id en texte pour pouvoir comparer)
  const removed = new Set(unreachable.map((l) => String(l._id)));
  // on enlève aussi ces prospects de notre liste
  leads = leads.filter((l) => !removed.has(String(l._id)));
  if (leads.length === 0) {
    return res.status(200).json({ leads: 0, removedNoPhone: removed.size, hot: 0, warm: 0, cold: 0, reasons: {} });
  }

  // 3) calculer le score de chaque prospect selon les critères de l'offre
  // compteurs : chaud (score ≥ 60), tiède (30-59), froid (< 30)
  const stats = { hot: 0, warm: 0, cold: 0 };
  // on va compter combien de fois chaque raison apparaît
  const reasonsCount = {};

  // bulkWrite = on enregistre tous les scores en une seule fois
  await Lead.bulkWrite(
    leads
      // on garde les prospects qui ont bien un commerce
      .filter((l) => l.businessId)
      .map((lead) => {
        // on calcule le score de ce commerce selon les critères de l'offre
        const { score, matchReasons } = scoreBusiness(lead.businessId, offer.criteria);
        // ++ = on ajoute 1 au compteur
        if (score >= 60) stats.hot++;
        else if (score >= 30) stats.warm++;
        else stats.cold++;
        // pour chaque raison, on ajoute 1 à son compteur (0 si elle n'existait pas encore)
        for (const r of matchReasons) reasonsCount[r] = (reasonsCount[r] || 0) + 1;
        // l'opération : mettre à jour le score et les raisons de ce prospect
        return { updateOne: { filter: { _id: lead._id }, update: { $set: { score, matchReasons } } } };
      })
  );

  // on compte combien de prospects ont un email
  const withEmail = leads.filter((l) => l.businessId?.email).length;
  const withInstagram = leads.filter((l) => l.businessId?.instagram).length;
  const withMobile = leads.filter((l) => l.businessId && isMobile(l.businessId.phone, l.businessId.country)).length;

  // on renvoie le résumé de l'analyse
  res.status(200).json({
    leads: leads.length,
    removedNoPhone: removed.size, // commerces retirés car sans aucun contact
    withEmail,      // prospects dont on a trouvé l'email
    withInstagram,  // prospects dont on a trouvé l'Instagram
    withMobile,     // prospects dont on a un numéro de portable
    analyzedNow: toAnalyze.length,
    fromCache: leads.length - toAnalyze.length,
    hot: stats.hot,     // score >= 60
    warm: stats.warm,   // score 30-59
    cold: stats.cold,   // score < 30
    reasons: reasonsCount, // ex. { noWebsite: 12, whatsappBooking: 5 }
  });
}
