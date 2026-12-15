// ==========================================================================
// FICHIER : controllers/dashboard.controller.js
//
// À QUOI IL SERT : Les tableaux de bord : le plan du jour, les statistiques (argent gagné), « À répondre », « Bien démarrer ».
//
// COMMENT ÇA MARCHE :
//   getToday : relances à faire aujourd'hui + nouveaux prospects, sans dépasser la limite par jour.
//   getStats : compte les statuts, l'argent gagné et le taux de réponse par canal.
//
// UTILISÉ PAR : routes/dashboard.routes.js.
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";
// les modèles : prospects, offres, utilisateurs
import Lead from "../models/lead.model.js";
import Offer from "../models/offer.model.js";
import User, { senderNameOf } from "../models/user.model.js";
// la liste « ne plus contacter »
import { blockedSetOf, isBlocked } from "../models/blocklist.model.js";
// outils : début et fin de la journée, liens d'envoi
import { startOfToday, endOfToday, sendLinks } from "../lib/outreach.js";
import { withLinks } from "./lead.controller.js";
import { canContact } from "../lib/locking.js";
// DAILY_LIMIT = 60 messages par jour maximum
import { DAILY_LIMIT } from "../models/offer.model.js";

// ?offerId=... (optionnel) -> filtre sur une offre ; sinon toutes mes offres
// prépare le filtre : tous mes prospects, ou seulement ceux d'une offre
async function scopeOf(req, res) {
  // filter = toujours seulement MES données
  const filter = { userId: req.userId };
  let offer = null;
  // si une offre est demandée dans l'adresse (?offerId=...)
  if (req.query.offerId) {
    // l'id doit avoir le bon format
    if (!mongoose.isValidObjectId(req.query.offerId)) {
      res.status(400).json({ message: "Invalid offerId" });
      return null;
    }
    // on vérifie que l'offre m'appartient
    offer = await Offer.findOne({ _id: req.query.offerId, userId: req.userId });
    if (!offer) {
      res.status(404).json({ message: "Offer not found" });
      return null;
    }
    // on ajoute l'offre au filtre
    filter.offerId = offer._id;
  }
  // on renvoie le filtre et l'offre
  return { filter, offer };
}

// GET /api/dashboard/today?offerId=
// le plan du jour : les relances à faire + les nouveaux prospects à contacter,
// sans dépasser la limite de contacts par jour
export async function getToday(req, res) {
  // on prépare le filtre
  const scope = await scopeOf(req, res);
  // null = scopeOf a déjà répondu une erreur
  if (!scope) return;
  // on récupère filter et offer dans scope (déstructuration)
  const { filter, offer } = scope;

  // toutes mes offres
  const offers = await Offer.find({ userId: req.userId });
  // Map = pour retrouver vite une offre à partir de son id
  const offersById = new Map(offers.map((o) => [String(o._id), o]));
  const dailyLimit = DAILY_LIMIT; // 60 par jour, pour tout le monde

  // combien de messages envoyés depuis minuit
  const sentToday = await Lead.countDocuments({ userId: req.userId, lastContactAt: { $gte: startOfToday() } });
  // combien on peut encore en envoyer aujourd'hui (jamais moins de 0)
  let remaining = Math.max(dailyLimit - sentToday, 0);

  // ma liste « ne plus contacter »
  const blocked = await blockedSetOf(req.userId);
  // l'utilisateur (pour la signature)
  const user = await User.findById(req.userId);
  // toCard = transforme un prospect en carte avec ses liens d'envoi
  const toCard = (lead) => withLinks(lead, offersById.get(String(lead.offerId)), senderNameOf(user));
  // notBlocked = vrai si le commerce n'est pas dans la liste bloquée
  const notBlocked = (lead) => lead.businessId && !isBlocked(lead.businessId, blocked);
  // reachable = vrai si on peut le contacter
  const reachable = (lead) => canContact(lead.businessId, offersById.get(String(lead.offerId)));

  // 1) les relances prévues aujourd'hui (ou en retard), les plus anciennes d'abord
  const dueFollowUps = (
    // $lte = « avant ou égal » : les relances prévues jusqu'à ce soir
    await Lead.find({ ...filter, status: "contacted", followUpAt: { $lte: endOfToday() } })
      .populate("businessId")
      // 1 = la plus ancienne d'abord
      .sort({ followUpAt: 1 })
  ).filter(notBlocked);
  // on garde seulement ce qui rentre dans la limite du jour
  const followUps = dueFollowUps.slice(0, remaining);
  // -= = on retire ces relances du nombre restant
  remaining -= followUps.length;

  // 2) les meilleurs prospects pas encore contactés (avec un message IA prêt)
  const ready = (
    // $ne: "" = qui ont un message (pas vide)
    await Lead.find({ ...filter, status: "toContact", message: { $ne: "" } })
      .populate("businessId")
      .sort({ score: -1, createdAt: -1 })
      // on en prend un peu plus, au cas où certains sont filtrés
      .limit(remaining + 50)
  ).filter((l) => notBlocked(l) && reachable(l));
  // on garde ce qui rentre dans la limite
  const toContact = ready.slice(0, remaining);

  // prospects intéressants mais sans message : il faut lancer la génération IA
  // on compte ceux qui ont un problème mais pas encore de message
  const withoutMessage = await Lead.countDocuments({ ...filter, status: "toContact", message: "", score: { $gt: 0 } });

  // on renvoie le plan du jour
  res.status(200).json({
    dailyLimit,
    sentToday,
    remainingToday: Math.max(dailyLimit - sentToday, 0),
    followUps: followUps.map(toCard),
    toContact: toContact.map(toCard),
    lateFollowUps: dueFollowUps.length - followUps.length, // relances qui ne rentrent pas dans la limite du jour
    withoutMessage,
  });
}

// pct = pourcentage avec une décimale (0 si total vaut 0)
const pct = (part, total) => (total ? Math.round((part / total) * 1000) / 10 : 0);
// les statuts qui veulent dire « il a répondu »
const REPLIED = ["interested", "client"];

// GET /api/dashboard/stats?offerId=
// statuts, argent gagné / possible, taux de réponse par canal, ce qui marche le mieux
export async function getStats(req, res) {
  // on prépare le filtre
  const scope = await scopeOf(req, res);
  if (!scope) return;
  const { filter } = scope;

  // lean() = des objets simples, plus rapides (on ne les modifie pas)
  const leads = await Lead.find(filter).lean();
  const offers = await Offer.find({ userId: req.userId }).lean();
  // Map pour retrouver une offre à partir de son id
  const offersById = new Map(offers.map((o) => [String(o._id), o]));

  // 1) combien de prospects par statut
  const byStatus = { toContact: 0, contacted: 0, interested: 0, client: 0, rejected: 0 };
  // pour chaque prospect, on ajoute 1 au compteur de son statut
  for (const l of leads) byStatus[l.status] = (byStatus[l.status] || 0) + 1;

  // 2) argent : gagné (clients) et possible (intéressés), par devise
  // un objet par monnaie (ex. USD, EUR)
  const money = {};
  for (const l of leads) {
    // l'offre du prospect (pour la monnaie et le prix)
    const offer = offersById.get(String(l.offerId));
    const currency = offer?.currency || "USD";
    // ??= = « si ça n'existe pas encore, on crée » le compteur de cette monnaie
    money[currency] ??= { earned: 0, potential: 0, clients: 0, interested: 0 };
    if (l.status === "client") {
      // ?? = « si c'est vide » : le montant réel, sinon le prix de l'offre, sinon 0
      money[currency].earned += l.dealValue ?? offer?.price ?? 0;
      money[currency].clients += 1;
    }
    if (l.status === "interested") {
      money[currency].potential += l.dealValue ?? offer?.price ?? 0;
      money[currency].interested += 1;
    }
  }

  // 3) résultats : seulement les prospects déjà contactés
  // on garde seulement les prospects déjà contactés
  const contacted = leads.filter((l) => l.contactedAt);
  // ceux qui ont répondu
  const replied = contacted.filter((l) => REPLIED.includes(l.status) || l.repliedAt);
  // ceux devenus clients
  const clients = contacted.filter((l) => l.status === "client");

  // 4) par canal (WhatsApp, email, Instagram...)
  const byChannel = {};
  // pour chaque prospect contacté
  for (const l of contacted) {
    // le canal utilisé (ou "other")
    const c = l.contactedVia || "other";
    byChannel[c] ??= { contacted: 0, replied: 0, clients: 0 };
    byChannel[c].contacted += 1;
    if (REPLIED.includes(l.status) || l.repliedAt) byChannel[c].replied += 1;
    if (l.status === "client") byChannel[c].clients += 1;
  }
  // Object.values = la liste des valeurs de l'objet ; on calcule les pourcentages
  for (const c of Object.values(byChannel)) {
    c.replyRate = pct(c.replied, c.contacted);
    c.clientRate = pct(c.clients, c.contacted);
  }

  // 5) par problème repéré (sans site, vieux site...) : lesquels deviennent clients ?
  const byReason = {};
  for (const l of contacted) {
    // pour chaque raison (problème) de ce prospect
    for (const r of l.matchReasons || []) {
      byReason[r] ??= { contacted: 0, replied: 0, clients: 0 };
      byReason[r].contacted += 1;
      if (REPLIED.includes(l.status) || l.repliedAt) byReason[r].replied += 1;
      if (l.status === "client") byReason[r].clients += 1;
    }
  }
  for (const r of Object.values(byReason)) {
    r.replyRate = pct(r.replied, r.contacted);
    r.clientRate = pct(r.clients, r.contacted);
  }
  // Object.entries = la liste des [clé, valeur]
  const bestReason = Object.entries(byReason)
    .filter(([, r]) => r.contacted >= 5) // assez de données pour comparer
    // tri : le meilleur taux de clients d'abord ; [0] = on garde le premier
    .sort((a, b) => b[1].clientRate - a[1].clientRate || b[1].replyRate - a[1].replyRate)[0];

  res.status(200).json({
    leads: leads.length,
    byStatus,
    money,
    contacted: contacted.length,
    replied: replied.length,
    clients: clients.length,
    replyRate: pct(replied.length, contacted.length),
    clientRate: pct(clients.length, contacted.length),
    // reduce = additionner : le total des relances envoyées
    followUpsSent: contacted.reduce((sum, l) => sum + (l.followUpCount || 0), 0),
    byChannel,
    byReason,
    bestReason: bestReason ? { reason: bestReason[0], ...bestReason[1] } : null,
  });
}

// les réponses les plus urgentes d'abord
// ordre de priorité : rendez-vous d'abord, puis questions...
const PRIORITY = { meeting: 0, question: 1, interested: 2, notInterested: 3, stop: 4 };

// GET /api/dashboard/inbox?offerId=
// "À répondre" : les prospects qui ont répondu et attendent une réponse, classés par priorité
export async function getInbox(req, res) {
  const scope = await scopeOf(req, res);
  // on prépare le filtre
  if (!scope) return;
  const { filter } = scope;

  // les prospects qui attendent une réponse de ma part
  const leads = await Lead.find({ ...filter, waitingForMe: true }).populate("businessId").sort({ lastReplyAt: 1 });
  const offers = await Offer.find({ userId: req.userId });
  const offersById = new Map(offers.map((o) => [String(o._id), o]));
  const user = await User.findById(req.userId);

  // on trie par priorité, puis par date
  leads.sort((a, b) => (PRIORITY[a.replyLabel] ?? 9) - (PRIORITY[b.replyLabel] ?? 9) || a.lastReplyAt - b.lastReplyAt);

  const counts = { meeting: 0, question: 0, interested: 0 };
  // on compte chaque type de réponse
  for (const l of leads) if (counts[l.replyLabel] !== undefined) counts[l.replyLabel] += 1;

  res.status(200).json({
    toAnswer: leads.length,
    counts,
    leads: leads.map((l) => ({
      ...withLinks(l, offersById.get(String(l.offerId)), senderNameOf(user)),
      // at(-1) = le dernier élément de la liste : la dernière réponse du commerce
      lastReply: l.replies.filter((r) => r.from === "prospect").at(-1) || null,
      // liens pour envoyer la réponse écrite par AIDY (WhatsApp / email déjà remplis)
      replyLinks:
        l.businessId && l.suggestedReply
          ? sendLinks(l.businessId, l.suggestedReply, l.emailSubject ? `Re: ${l.emailSubject}` : "", {
              includeLandlines: offersById.get(String(l.offerId))?.includeLandlines,
            })
          : {},
    })),
  });
}

// GET /api/dashboard/onboarding  -> les 5 étapes « Bien démarrer » (faites ou pas)
export async function getOnboarding(req, res) {
  // l'utilisateur connecté
  const user = await User.findById(req.userId);
  // mine = « à moi » (filtre)
  const mine = { userId: req.userId };
  // Promise.all = on fait les 4 recherches en même temps
  const [offer, unlocked, contacted, replied] = await Promise.all([
    // exists = « est-ce qu'il y en a au moins un ? »
    Offer.exists(mine),
    Lead.exists({ ...mine, unlocked: { $ne: false } }),
    Lead.exists({ ...mine, contactedAt: { $exists: true } }),
    // "replies.0" = le premier élément de la liste replies existe = il y a eu au moins une réponse
    Lead.exists({ ...mine, "replies.0": { $exists: true } }),
  ]);
  // Boolean = vrai ou faux pour chaque étape
  res.status(200).json({
    profile: Boolean(user.sellerProfile?.signature),
    offer: Boolean(offer),
    unlocked: Boolean(unlocked),
    contacted: Boolean(contacted),
    replied: Boolean(replied),
  });
}
