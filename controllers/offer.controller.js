// ==========================================================================
// FICHIER : controllers/offer.controller.js
//
// À QUOI IL SERT : La logique des offres : créer, lister, voir, modifier, supprimer + modèles + suggestion par l'IA + déblocage.
//
// COMMENT ÇA MARCHE :
//   Toujours filtrer avec userId: req.userId : chacun ne voit que SES offres.
//   createOffer : le userId vient du TOKEN, jamais du body (personne ne peut créer au nom d'un autre).
//
// UTILISÉ PAR : routes/offer.routes.js.
//
// MOTS À CONNAÎTRE : req.params = les morceaux de l'adresse (:id) ; req.query = ce qui est après le ? ; req.body = les données envoyées
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";
// les modèles qu'on utilise : offres, prospects, utilisateurs
import Offer from "../models/offer.model.js";
import Lead from "../models/lead.model.js";
import User, { senderNameOf, isJobOffer, creditsFor } from "../models/user.model.js";
// templatesIn = les modèles d'offres prêts à l'emploi
import { templatesIn } from "../lib/templates.js";
// suggestOffer = l'IA qui remplit une offre à partir d'une phrase
import { suggestOffer } from "../lib/offerSuggester.js";
// des fonctions qu'on réutilise depuis le controller des prospects
import { unlockLeads, withLinks } from "./lead.controller.js";
// canContact = vérifie qu'un commerce a au moins un moyen de contact
import { canContact } from "../lib/locking.js";

// checkId = vérifie qu'un id a le bon format MongoDB (24 caractères) AVANT de chercher : sinon Mongoose plante avec une CastError ; ici on répond 400 proprement
function checkId(id, res) {
  // isValidObjectId = vérifie que l'id a le bon format
  if (!mongoose.isValidObjectId(id)) {
    // 400 = « demande incorrecte »
    res.status(400).json({ message: "Invalid offer id" });
    // false = l'id n'est pas bon, la fonction qui appelle doit s'arrêter
    return false;
  }
  return true;
}

// POST /api/offers
export async function createOffer(req, res) {
  // un compte qui a seulement le Pack Emploi ne peut créer que des recherches d'emploi (ses crédits ne servent pas à vendre)
  // on cherche l'utilisateur connecté (req.userId a été mis par le middleware auth)
  const user = await User.findById(req.userId);
  if (user.plan === "job" && user.role !== "admin" && !isJobOffer(req.body)) {
    // 403 = « interdit »
    return res.status(403).json({ message: "The Job pack is only for job searches: choose the “I'm looking for a job” template" });
  }
  // SÉCURITÉ : userId vient du TOKEN (req.userId), jamais du body : personne ne peut créer une offre au nom d'un autre
  // ...req.body = on copie tous les champs envoyés (déjà vérifiés par Zod), puis on ajoute userId à la fin (il écrase un éventuel faux userId)
  // Offer.create = enregistrer un nouveau document dans la collection offers
  const offer = await Offer.create({ ...req.body, userId: req.userId });
  // 201 = « créé avec succès »
  res.status(201).json(offer);
}

// GET /api/offers?country=GB&sort=-createdAt
export async function getOffers(req, res) {
  // req.query = ce qui est après le ? dans l'adresse (ex. ?country=GB)
  const { country, sort } = req.query;
  const filter = { userId: req.userId }; // seulement MES offres
  // si un pays est demandé, on filtre aussi par pays
  if (country) filter.targetCountry = String(country).toUpperCase();

  // les tris autorisés (le - veut dire du plus grand au plus petit)
  const allowedSort = ["createdAt", "-createdAt", "title", "-title"];
  // si le tri demandé n'est pas autorisé, on trie par date, les plus récentes d'abord
  const sortBy = allowedSort.includes(sort) ? sort : "-createdAt";

  // find = chercher tous les documents qui correspondent au filtre ; sort = trier
  const offers = await Offer.find(filter).sort(sortBy);
  // 200 = OK ; on renvoie la liste en JSON
  res.status(200).json(offers);
}

// GET /api/offers/:id  -> l'offre + combien de prospects par statut
export async function getOfferById(req, res) {
  // si l'id n'a pas le bon format, on s'arrête (checkId a déjà répondu)
  if (!checkId(req.params.id, res)) return;

  // on cherche l'offre avec cet id ET qui m'appartient
  const offer = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  // 404 = « introuvable »
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  // aggregate = un calcul fait par MongoDB : ici, compter les prospects par statut ($group)
  const stats = await Lead.aggregate([
    // $match = on garde seulement les prospects de cette offre
    { $match: { offerId: offer._id } },
    // $group = on les regroupe par statut et on compte (+1 pour chaque prospect)
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  // on transforme le résultat en objet simple, ex. { toContact: 12, contacted: 3 }
  const leadsByStatus = Object.fromEntries(stats.map((s) => [s._id, s.count]));
  // countDocuments = compter ; ici les prospects encore verrouillés
  const lockedLeads = await Lead.countDocuments({ offerId: offer._id, unlocked: false });
  // les commerces analysés qui n'ont AUCUN problème recherché par l'offre (score 0) : ils sont cachés dans la liste, on dit juste combien il y en a
  // populate = remplace l'id du commerce par le commerce (seulement le champ analyzedAt)
  const zero = await Lead.find({ offerId: offer._id, score: 0 }).populate("businessId", "analyzedAt");
  // on compte ceux qui ont été analysés
  const noProblemLeads = zero.filter((l) => l.businessId?.analyzedAt).length;

  // on renvoie l'offre et les chiffres
  res.status(200).json({ offer, leadsByStatus, lockedLeads, noProblemLeads });
}

// PUT /api/offers/:id  (remplacement complet, body validé par le même schéma que POST)
export async function updateOffer(req, res) {
  if (!checkId(req.params.id, res)) return;

  // une recherche d'emploi doit rester une recherche d'emploi (et une vente une vente),
  // sinon quelqu'un pourrait créer une offre emploi, la changer en vente, et utiliser ses crédits emploi pour vendre
  const current = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  if (!current) return res.status(404).json({ message: "Offer not found" });
  // !== = « différent de »
  if (isJobOffer(current) !== isJobOffer(req.body)) {
    return res.status(400).json({ message: "A job search can't become a sales offer (or the opposite): create a new offer" });
  }

  // findOneAndUpdate = trouver ET modifier en une seule fois ; runValidators = revérifier les règles du modèle
  const offer = await Offer.findOneAndUpdate(
    { _id: req.params.id, userId: req.userId }, // l'id ET le propriétaire
    // req.body = les nouvelles valeurs (déjà vérifiées par Zod)
    req.body,
    // returnDocument: "after" = renvoie l'offre APRÈS la modification
    { returnDocument: "after", runValidators: true }
  );
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  res.status(200).json(offer);
}

// DELETE /api/offers/:id  -> supprime aussi les prospects liés à cette offre
export async function deleteOffer(req, res) {
  if (!checkId(req.params.id, res)) return;

  // on supprime seulement si l'offre appartient à l'utilisateur (filtre sur userId)
  const offer = await Offer.findOneAndDelete({ _id: req.params.id, userId: req.userId });
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  // deleteMany = supprimer tous les prospects de cette offre
  await Lead.deleteMany({ offerId: offer._id });
  // 204 = « fait, rien à renvoyer »
  res.status(204).send();
}

// GET /api/offers/templates?lang=fr  -> les modèles dans la langue de l'app
export function getTemplates(req, res) {
  // String(...) = on transforme en texte ; || "en" = anglais si aucune langue n'est donnée
  res.status(200).json(templatesIn(String(req.query.lang || "en")));
}

// POST /api/offers/suggest  { text, country?, city?, language? }
// AIDY propose une offre complète à partir d'une description libre (rien n'est enregistré :
// l'utilisateur vérifie, corrige, puis crée l'offre avec POST /api/offers)
export async function suggest(req, res) {
  // on donne le texte de l'utilisateur à l'IA, qui renvoie un brouillon d'offre
  const draft = await suggestOffer(req.body);
  res.status(200).json(draft);
}

// POST /api/offers/:id/unlock  { count: 5 }
// débloque les meilleurs prospects verrouillés (1 crédit chacun) et AIDY écrit leurs messages
export async function unlockBest(req, res) {
  if (!checkId(req.params.id, res)) return;
  // on cherche l'offre (qui m'appartient)
  const offer = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  // on cherche l'utilisateur pour connaître ses crédits
  const user = await User.findById(req.userId);
  // pas de crédit = on ne peut rien débloquer
  if (creditsFor(user, offer) < 1) {
    // 402 = « paiement nécessaire »
    return res.status(402).json({ message: "No credits left: buy a pack to unlock more leads", credits: 0 });
  }

  // les meilleurs prospects encore verrouillés (score > 0 : ils ont au moins un problème recherché)
  // $gt: 0 = score plus grand que 0
  const locked = await Lead.find({ offerId: offer._id, userId: req.userId, unlocked: false, score: { $gt: 0 } })
    .populate("businessId")
    // on trie : le plus gros score d'abord ; à score égal, le plus récent d'abord
    .sort({ score: -1, createdAt: -1 })
    // then = « ensuite » ; filter garde les joignables ; slice garde seulement le nombre demandé
    .then((leads) => leads.filter((l) => canContact(l.businessId, offer)).slice(0, req.body.count)); // seulement les commerces joignables
  if (locked.length === 0) {
    return res.status(200).json({ unlocked: 0, credits: user.credits, message: "No locked lead to unlock (run the analysis first?)" });
  }

  // unlockLeads (dans lead.controller.js) retire les crédits, débloque et fait écrire les messages
  const result = await unlockLeads(locked, offer, user, req.query.message !== "false");
  res.status(200).json({
    unlocked: result.unlocked.length,
    credits: result.credits,
    messageErrors: result.messageErrors,
    // map = pour chaque prospect débloqué, on ajoute les liens d'envoi (WhatsApp, email...)
    leads: result.unlocked.map((l) => withLinks(l, offer, senderNameOf(user))),
  });
}
