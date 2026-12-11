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

import mongoose from "mongoose";
import Offer from "../models/offer.model.js";
import Business from "../models/business.model.js";
import Lead from "../models/lead.model.js";
import { analyzeWebsite } from "../lib/analyzeWebsite.js";
import { scoreBusiness } from "../lib/scoring.js";
import { isMobile, landlineOf } from "../lib/phone.js";
import { canContact, isLocked } from "../lib/locking.js";

const CACHE_DAYS = 7;       // un commerce analysé il y a moins de 7 jours n'est pas ré-analysé
// date de la dernière amélioration de l'analyse : les commerces analysés avant sont ré-analysés
// (ex. 24/11 : Ontopo, Tabit et d'autres outils de réservation de table sont maintenant reconnus)
const ANALYZER_UPDATED = new Date("2026-11-24T00:00:00Z").getTime();
const PARALLEL = 6;         // nombre de sites visités en même temps

// exécute fn sur chaque élément, PARALLEL à la fois
async function runInParallel(items, fn) {
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const item = items[index++];
      await fn(item);
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, items.length) }, worker));
}

// POST /api/offers/:id/analyze   (?force=true pour ré-analyser même les sites récents)
// analyse le site de chaque prospect de l'offre, puis calcule son score et ses raisons
export async function analyzeLeads(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid offer id" });
  }

  const offer = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  let leads = await Lead.find({ offerId: offer._id, userId: req.userId }).populate("businessId");
  if (leads.length === 0) {
    return res.status(200).json({ message: "No leads yet: run the search first", leads: 0 });
  }

  // 1) analyser les sites (sauf ceux déjà analysés récemment)
  const limit = Date.now() - CACHE_DAYS * 24 * 60 * 60 * 1000;
  const toAnalyze = leads
    .map((l) => l.businessId)
    .filter((b) => b && (req.query.force === "true" || !b.analyzedAt || b.analyzedAt.getTime() < Math.max(limit, ANALYZER_UPDATED)));

  await runInParallel(toAnalyze, async (business) => {
    const { contacts = {}, ...analysis } = await analyzeWebsite(business.website, business.country);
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
    business.analyzedAt = new Date();
    await business.save();
  });

  // 2) les commerces encore verrouillés sans AUCUN contact (ni portable, ni email, ni Instagram, même après la visite de leur site)
  //    sont supprimés : AIDY ne propose que des commerces qu'on peut vraiment contacter
  const unreachable = leads.filter((l) => l.businessId && isLocked(l) && !canContact(l.businessId, offer));
  if (unreachable.length) await Lead.deleteMany({ _id: { $in: unreachable.map((l) => l._id) } });
  const removed = new Set(unreachable.map((l) => String(l._id)));
  leads = leads.filter((l) => !removed.has(String(l._id)));
  if (leads.length === 0) {
    return res.status(200).json({ leads: 0, removedNoPhone: removed.size, hot: 0, warm: 0, cold: 0, reasons: {} });
  }

  // 3) calculer le score de chaque prospect selon les critères de l'offre
  const stats = { hot: 0, warm: 0, cold: 0 };
  const reasonsCount = {};

  await Lead.bulkWrite(
    leads
      .filter((l) => l.businessId)
      .map((lead) => {
        const { score, matchReasons } = scoreBusiness(lead.businessId, offer.criteria);
        if (score >= 60) stats.hot++;
        else if (score >= 30) stats.warm++;
        else stats.cold++;
        for (const r of matchReasons) reasonsCount[r] = (reasonsCount[r] || 0) + 1;
        return { updateOne: { filter: { _id: lead._id }, update: { $set: { score, matchReasons } } } };
      })
  );

  const withEmail = leads.filter((l) => l.businessId?.email).length;
  const withInstagram = leads.filter((l) => l.businessId?.instagram).length;
  const withMobile = leads.filter((l) => l.businessId && isMobile(l.businessId.phone, l.businessId.country)).length;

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
