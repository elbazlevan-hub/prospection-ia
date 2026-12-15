// ==========================================================================
// FICHIER : controllers/lead.controller.js
//
// À QUOI IL SERT : La logique d'un prospect : le voir, changer son statut, noter un envoi, débloquer, bloquer, réponse IA, recherche.
//
// COMMENT ÇA MARCHE :
//   findMyLead : récupère un prospect SEULEMENT s'il appartient à l'utilisateur connecté.
//   unlockLeads : dépense des crédits et fait écrire les messages par l'IA.
//   contactLead : « J'ai envoyé le message » -> statut contacté + date de la prochaine relance.
//   replyToLead (Premium) : l'IA comprend la réponse du commerce et écrit la réponse à envoyer.
//   searchLeads : la barre de recherche (un seul résultat si le même commerce a 2 fiches Google).
//
// UTILISÉ PAR : routes/lead.routes.js.
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";
// les modèles : prospects, commerces, offres
import Lead from "../models/lead.model.js";
import Business from "../models/business.model.js";
import Offer from "../models/offer.model.js";
// le modèle User et des fonctions sur les crédits et le Premium
import User, { senderNameOf, isPremium, creditsFor, takeCredits, giveBackCredits } from "../models/user.model.js";
// analyzeReply = l'IA qui comprend la réponse d'un commerce (Premium)
import { analyzeReply } from "../lib/replyAssistant.js";
// la liste « ne plus contacter »
import Blocklist, { blockedSetOf, isBlocked } from "../models/blocklist.model.js";
// outils d'envoi : liens WhatsApp/email, texte de relance, date de la prochaine relance
import { sendLinks, followUpMessage, nextFollowUp, startOfToday, MAX_FOLLOW_UPS } from "../lib/outreach.js";
// outils pour les prospects verrouillés
import { isLocked, publicLead, canContact } from "../lib/locking.js";
// generateFor = fait écrire le message par l'IA ; runInParallel = plusieurs à la fois
import { generateFor, runInParallel } from "./message.controller.js";
import { DAILY_LIMIT } from "../models/offer.model.js"; // 60 messages par jour maximum

// vérifie que l'id a le bon format (24 caractères), sinon répond 400
function checkId(id, res) {
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ message: "Invalid lead id" });
    return false;
  }
  return true;
}

// « empreinte » d'un commerce : Google a parfois 2 fiches pour le même commerce (2 googlePlaceId différents).
// Même portable, même email, même Instagram, ou même nom + même adresse = le même commerce.
// renvoie une liste d'« empreintes » d'un commerce
function shopKeysOf(b) {
  // pas de commerce = liste vide
  if (!b) return [];
  const keys = [];
  // \D = tout ce qui n'est pas un chiffre : on garde seulement les chiffres du numéro
  const digits = String(b.phone || "").replace(/\D/g, "");
  // slice(-9) = les 9 derniers chiffres (le même numéro écrit avec ou sans +972 donne la même empreinte)
  if (digits.length >= 8) keys.push("tel:" + digits.slice(-9));
  if (b.email) keys.push("mail:" + b.email.toLowerCase());
  if (b.instagram) keys.push("ig:" + b.instagram.toLowerCase().replace(/\/+$/, ""));
  // \s+ = plusieurs espaces ; on les remplace par un seul
  if (b.name && b.address) keys.push("addr:" + `${b.name}|${b.address}`.toLowerCase().replace(/\s+/g, " ").trim());
  return keys;
}
// sameShop = vrai si deux commerces ont au moins une empreinte en commun
const sameShop = (a, b) => {
  const keys = new Set(shopKeysOf(a));
  // some = « est-ce qu'au moins une empreinte est dans l'autre liste ? »
  return shopKeysOf(b).some((k) => keys.has(k));
};

// retrouve un prospect SEULEMENT s'il appartient à l'utilisateur connecté
async function findMyLead(req, res) {
  // id au mauvais format : checkId a déjà répondu, on renvoie null
  if (!checkId(req.params.id, res)) return null;
  // populate("businessId") = on récupère aussi tout le commerce
  const lead = await Lead.findOne({ _id: req.params.id, userId: req.userId }).populate("businessId");
  // introuvable (ou pas à moi) : 404
  if (!lead) res.status(404).json({ message: "Lead not found" });
  return lead;
}

// le texte à envoyer maintenant : premier message, ou relance si déjà contacté
export function nextMessageOf(lead, offer, senderName) {
  // déjà contacté = c'est une relance
  if (lead.status === "contacted") {
    return {
      kind: "followUp",
      // le texte de relance dans la langue de l'offre
      text: followUpMessage(offer?.messageLanguage, senderName, offer?.serviceType === "job"),
      // Re: = l'objet de l'email de relance reprend celui du premier email
      subject: lead.emailSubject ? `Re: ${lead.emailSubject}` : "",
    };
  }
  // sinon c'est le premier message écrit par l'IA
  return { kind: "first", text: lead.message, subject: lead.emailSubject };
}

// ajoute au prospect les liens d'envoi (WhatsApp, email, Instagram, téléphone)
// un prospect verrouillé est renvoyé masqué (sans nom, contacts ni message)
export function withLinks(lead, offer, senderName) {
  // publicLead masque le prospect s'il est verrouillé ; sinon on ajoute les liens
  return publicLead(lead, offer, (obj) => {
    // le texte à envoyer maintenant
    const next = nextMessageOf(lead, offer, senderName);
    // on peut envoyer seulement si le prospect est « à contacter » ou « contacté », et s'il y a un texte
    const canSend = ["toContact", "contacted"].includes(lead.status) && Boolean(next.text);
    return {
      // condition ? A : B = « si vrai A, sinon B »
      nextMessage: canSend ? next : null,
      links:
        canSend && lead.businessId
          ? sendLinks(obj.businessId, next.text, next.subject, { includeLandlines: offer?.includeLandlines })
          : {},
      // la réponse proposée par AIDY : boutons WhatsApp / SMS / email prêts, même après avoir rechargé la page
      replyLinks:
        lead.suggestedReply && obj.businessId
          ? sendLinks(obj.businessId, lead.suggestedReply, lead.emailSubject ? `Re: ${lead.emailSubject}` : "", { includeLandlines: offer?.includeLandlines })
          : {},
    };
  });
}

// débloque des prospects (1 crédit chacun) puis AIDY écrit leur message
// renvoie { unlocked, credits, messageErrors }
export async function unlockLeads(leads, offer, user, writeMessages = true) {
  // on garde les prospects verrouillés ET joignables
  const toUnlock = leads.filter((l) => isLocked(l) && canContact(l.businessId, offer)); // jamais de crédit pour un commerce injoignable
  // un admin débloque gratuitement
  const free = user.role === "admin";
  // Math.min = le plus petit des deux : on ne débloque pas plus que les crédits disponibles
  const wanted = free ? toUnlock.length : Math.min(toUnlock.length, creditsFor(user, offer));
  // rien à débloquer : on s'arrête
  if (wanted === 0) return { unlocked: [], credits: user.credits, messageErrors: 0 };

  // 1) on retire les crédits d'un coup, de façon atomique (impossible de les dépenser 2 fois)
  const taken = free ? wanted : await takeCredits(user, offer, wanted);
  if (taken === 0) return { unlocked: [], credits: user.credits, messageErrors: 0 };

  // 2) chaque prospect n'est débloqué que s'il est encore verrouillé (pas déjà débloqué par une autre demande)
  const now = new Date();
  const chosen = [];
  // pour chaque prospect à débloquer
  for (const lead of toUnlock) {
    // break = on sort de la boucle quand on a débloqué autant que de crédits pris
    if (chosen.length >= taken) break;
    // on débloque SEULEMENT s'il est encore verrouillé (unlocked: false)
    const result = await Lead.updateOne({ _id: lead._id, unlocked: false }, { $set: { unlocked: true, unlockedAt: now } });
    // modifiedCount === 1 = c'est bien nous qui l'avons débloqué
    if (result.modifiedCount === 1) {
      lead.unlocked = true;
      lead.unlockedAt = now;
      // push = on l'ajoute à la liste des prospects débloqués
      chosen.push(lead);
    }
  }
  // 3) crédits retirés en trop (prospects déjà débloqués entre-temps) : on les rend
  if (!free && taken > chosen.length) await giveBackCredits(user, offer, taken - chosen.length);
  if (chosen.length === 0) return { unlocked: [], credits: user.credits, messageErrors: 0 };

  // le message AIDY est inclus dans le déblocage
  // compteur des messages que l'IA n'a pas réussi à écrire
  let messageErrors = 0;
  if (writeMessages) {
    // tous les prospects de l'offre (l'IA s'en sert pour comparer avec les concurrents)
    const allLeads = await Lead.find({ offerId: offer._id, userId: user._id }).populate("businessId");
    // on écrit un message seulement pour ceux qui n'en ont pas et qui ont un problème (score > 0)
    const toWrite = chosen.filter((lead) => !lead.message && lead.score > 0);
    // plusieurs messages écrits en même temps (plus rapide quand on débloque tout)
    const { errors } = await runInParallel(toWrite, (lead) =>
      // || {} = un objet vide si le vendeur n'a pas rempli sa fiche
      generateFor(lead, offer, allLeads, senderNameOf(user), user.sellerProfile || {})
    );
    messageErrors = errors.length;
  }
  // on renvoie les prospects débloqués, les crédits restants et le nombre d'erreurs
  return { unlocked: chosen, credits: user.credits, messageErrors };
}

// POST /api/leads/:id/unlock  -> débloque UN prospect (1 crédit) + message AIDY  (?message=false pour ne pas l'écrire)
export async function unlockLead(req, res) {
  // on récupère le prospect (s'il est à moi)
  const lead = await findMyLead(req, res);
  // null = findMyLead a déjà répondu (erreur) : on s'arrête
  if (!lead) return;
  const offer = await Offer.findById(lead.offerId);
  const user = await User.findById(req.userId);
  // déjà débloqué : on le renvoie directement
  if (!isLocked(lead)) return res.status(200).json({ credits: user.credits, lead: withLinks(lead, offer, senderNameOf(user)) });

  // pas assez de crédits : 402 = « paiement nécessaire »
  if (creditsFor(user, offer) < 1) {
    return res.status(402).json({ message: "No credits left: buy a pack to unlock more leads", credits: 0 });
  }
  // on débloque après l'analyse : sinon on ne sait pas encore quel est son problème
  if (!lead.businessId?.analyzedAt) {
    return res.status(400).json({ message: "Run the analysis first: AIDY needs to know this business's problems" });
  }
  if (!canContact(lead.businessId, offer)) {
    return res.status(400).json({ message: "This business has no phone, email or Instagram: it can't be contacted" });
  }
  // on débloque ce seul prospect ([lead] = une liste avec un seul élément)
  const result = await unlockLeads([lead], offer, user, req.query.message !== "false");
  res.status(200).json({
    credits: result.credits,
    messageError: result.messageErrors > 0 || undefined,
    lead: withLinks(lead, offer, senderNameOf(user)),
  });
}

// rend 1 crédit pour ce prospect, une seule fois (atomique : 2 demandes en même temps ne remboursent pas 2 fois)
async function refundOnce(lead, user, offer, now = new Date()) {
  // on marque le remboursement SEULEMENT s'il n'y en a pas encore eu ($exists: false = « le champ n'existe pas »)
  const claimed = await Lead.updateOne({ _id: lead._id, refundedAt: { $exists: false } }, { $set: { refundedAt: now } });
  // déjà remboursé : on ne rend rien
  if (claimed.modifiedCount !== 1) return false;
  lead.refundedAt = now;
  // on rend 1 crédit
  await giveBackCredits(user, offer, 1);
  return true;
}

// GET /api/leads/:id  -> un prospect avec son commerce, son message et les liens d'envoi
export async function getLead(req, res) {
  // on récupère le prospect (s'il est à moi)
  const lead = await findMyLead(req, res);
  if (!lead) return;
  // on récupère aussi l'offre et l'utilisateur
  const offer = await Offer.findById(lead.offerId);
  const user = await User.findById(req.userId);

  // ancien prospect débloqué sans aucun contact : il sort de la liste, et le crédit est rendu
  // !isLocked = débloqué ; !canContact = aucun moyen de le contacter
  if (!isLocked(lead) && lead.status === "toContact" && !canContact(lead.businessId, offer)) {
    // on le passe en « refusé » pour qu'il sorte de la liste
    lead.status = "rejected";
    if (lead.unlockedAt && !lead.refundedAt && user.role !== "admin") {
      await refundOnce(lead, user, offer);
    }
    // on enregistre le prospect
    await lead.save();
    // ...withLinks(...) = on copie tous les champs, et on ajoute unreachable: true
    return res.status(200).json({ ...withLinks(lead, offer, senderNameOf(user)), unreachable: true });
  }
  res.status(200).json(withLinks(lead, offer, senderNameOf(user)));
}

// PATCH /api/leads/:id  { status?, notes?, dealValue? }
// le statut met à jour les dates automatiquement (réponse, client, relances arrêtées...)
export async function updateLead(req, res) {
  const lead = await findMyLead(req, res);
  if (!lead) return;
  // 403 = interdit : il faut d'abord débloquer le prospect
  if (isLocked(lead)) return res.status(403).json({ message: "Unlock this lead first" });
  // on récupère l'offre (pour son prix)
  const offer = await Offer.findById(lead.offerId);
  // on récupère les champs envoyés (déjà vérifiés par Zod)
  const { status, notes, dealValue } = req.body;
  // la date et l'heure de maintenant
  const now = new Date();

  // !== undefined = « si ce champ a été envoyé »
  if (notes !== undefined) lead.notes = notes;
  // on garde l'ancien montant (pour l'historique)
  const oldValue = lead.dealValue;
  if (dealValue !== undefined) lead.dealValue = dealValue;

  // le statut a changé
  if (status && status !== lead.status) {
    // on change le statut
    lead.status = status;
    if (status === "toContact") {
      // retour au départ : on efface le suivi
      // Object.assign = on change plusieurs champs d'un coup (undefined = on les efface)
      Object.assign(lead, { contactedAt: undefined, contactedVia: undefined, lastContactAt: undefined, followUpAt: undefined, followUpCount: 0, repliedAt: undefined, clientAt: undefined });
    }
    // passé à « contacté » pour la 1re fois : on note la date et on prévoit la 1re relance
    if (status === "contacted" && !lead.contactedAt) {
      lead.contactedAt = now;
      lead.lastContactAt = now;
      lead.followUpCount = 0;
      // nextFollowUp = la date de la prochaine relance (J+3)
      lead.followUpAt = nextFollowUp(now, 0);
    }
    // le commerce est intéressé : on note qu'il a répondu
    if (status === "interested") {
      // || = « sinon » : on garde l'ancienne date s'il y en avait déjà une
      lead.repliedAt = lead.repliedAt || now;
      lead.followUpAt = undefined; // il a répondu : plus de relance automatique
    }
    // le commerce est devenu client : on note la date
    if (status === "client") {
      lead.repliedAt = lead.repliedAt || now;
      lead.clientAt = now;
      lead.followUpAt = undefined;
      if (lead.dealValue === undefined) lead.dealValue = offer?.price || 0; // par défaut : le prix de l'offre
    }
    // includes = « est-ce que le statut est dans cette liste ? »
    if (["interested", "client", "rejected"].includes(status)) lead.waitingForMe = false;
    // refusé : plus de relance
    if (status === "rejected") {
      lead.followUpAt = undefined;
    }
  }

  // historique des montants : chaque fois que le montant change, on garde l'ancien avec sa date (on peut voir comment il a évolué)
  if (lead.dealValue !== undefined && lead.dealValue !== oldValue) {
    // push = ajouter à la fin de la liste
    lead.dealHistory.push({ value: lead.dealValue, at: now });
  }

  // on enregistre le prospect modifié dans MongoDB
  await lead.save();

  // « pas intéressé » : ses doublons dans la même offre (2e fiche Google du même commerce) sont refusés aussi
  if (status === "rejected") {
    // on cherche mes autres prospects de la même offre ($ne = « différent de »)
    const others = await Lead.find({ userId: req.userId, offerId: lead.offerId, _id: { $ne: lead._id }, status: { $ne: "rejected" } }).populate("businessId");
    // on garde ceux qui sont le même commerce (2e fiche Google)
    const twins = others.filter((l) => sameShop(l.businessId, lead.businessId));
    if (twins.length) {
      // on les passe tous en « refusé » d'un coup
      await Lead.updateMany({ _id: { $in: twins.map((l) => l._id) } }, { $set: { status: "rejected", waitingForMe: false }, $unset: { followUpAt: "" } });
    }
  }

  // on récupère l'utilisateur pour la signature des messages
  const user = await User.findById(req.userId);
  // on renvoie le prospect à jour, avec ses liens d'envoi
  res.status(200).json(withLinks(lead, offer, senderNameOf(user)));
}

// POST /api/leads/:id/contact  { channel: "whatsapp" | "email" | "instagram" | "phone" | "other" }
// à appeler après avoir envoyé le message (ou la relance) : le prospect passe en "contacté"
// et la prochaine relance est programmée (J+3, puis J+7)
// limite fixe : 60 commerces contactés par jour, pour tout le monde (protège les numéros WhatsApp des utilisateurs)
export async function contactLead(req, res) {
  // on récupère le prospect (s'il est à moi)
  const lead = await findMyLead(req, res);
  if (!lead) return;
  // il faut d'abord le débloquer
  if (isLocked(lead)) return res.status(403).json({ message: "Unlock this lead first" });
  // on ne peut noter un envoi que pour un prospect « à contacter » ou « contacté »
  if (!["toContact", "contacted"].includes(lead.status)) {
    return res.status(400).json({ message: `This lead is already "${lead.status}": change its status instead` });
  }
  // MAX_FOLLOW_UPS = 2 relances maximum
  if (lead.status === "contacted" && lead.followUpCount >= MAX_FOLLOW_UPS) {
    return res.status(400).json({ message: "No more follow-ups for this lead (max reached)" });
  }

  // jamais de message à un commerce bloqué
  // on charge ma liste « ne plus contacter »
  const blocked = await blockedSetOf(req.userId);
  if (lead.businessId && isBlocked(lead.businessId, blocked)) {
    return res.status(403).json({ message: "This business is in your blocklist: it must not be contacted" });
  }

  // limite par jour : 60 messages maximum, impossible à dépasser (WhatsApp bloque les numéros qui envoient trop)
  const offer = await Offer.findById(lead.offerId);
  const dailyLimit = DAILY_LIMIT;
  // on compte mes prospects contactés depuis minuit ($gte = « depuis »)
  const sentToday = await Lead.countDocuments({ userId: req.userId, lastContactAt: { $gte: startOfToday() } });
  // 60 atteint : on bloque (429 = trop de demandes)
  if (sentToday >= dailyLimit) {
    return res.status(429).json({ message: `Daily limit reached (${dailyLimit} contacts today). Try again tomorrow.` });
  }

  // maintenant
  const now = new Date();
  // premier message : le prospect passe en « contacté »
  if (lead.status === "toContact") {
    lead.status = "contacted";
    lead.contactedAt = now;
    // le canal utilisé (whatsapp, email...)
    lead.contactedVia = req.body.channel;
    lead.followUpCount = 0;
    // la 1re relance est prévue dans 3 jours
    lead.followUpAt = nextFollowUp(now, 0);
  } else {
    // c'est une relance
    // += 1 = on ajoute 1 au nombre de relances
    lead.followUpCount += 1;
    // la prochaine relance (J+7), ou plus aucune
    lead.followUpAt = nextFollowUp(now, lead.followUpCount) || undefined;
  }
  // la date du dernier contact
  lead.lastContactAt = now;
  // on enregistre
  await lead.save();

  const user = await User.findById(req.userId);
  // on renvoie combien de messages ont été envoyés aujourd'hui
  res.status(200).json({
    sentToday: sentToday + 1,
    dailyLimit,
    lead: withLinks(lead, offer, senderNameOf(user)),
  });
}

// POST /api/leads/:id/block  { reason? }
// le commerce ne sera plus jamais contacté (ni proposé dans les prochaines recherches)
export async function blockLead(req, res) {
  // on récupère le prospect (s'il est à moi)
  const lead = await findMyLead(req, res);
  if (!lead) return;
  if (isLocked(lead)) return res.status(403).json({ message: "Unlock this lead first" });
  // b = le commerce
  const b = lead.businessId;
  if (!b) return res.status(404).json({ message: "Business not found" });

  // on ajoute le commerce à la liste « ne plus contacter » (upsert = on le crée s'il n'y est pas encore)
  const entry = await Blocklist.findOneAndUpdate(
    { userId: req.userId, googlePlaceId: b.googlePlaceId },
    { userId: req.userId, businessId: b._id, googlePlaceId: b.googlePlaceId, name: b.name, phone: b.phone, email: b.email, reason: req.body.reason || "" },
    { upsert: true, returnDocument: "after", runValidators: true }
  );

  // tous les prospects de ce commerce (dans toutes mes offres) passent en "refusé"
  // updateMany = modifier tous ces prospects en une fois
  const updated = await Lead.updateMany(
    { userId: req.userId, businessId: b._id },
    { $set: { status: "rejected" }, $unset: { followUpAt: "" } }
  );

  // 201 = créé ; on renvoie l'entrée de la liste et le nombre de prospects modifiés
  res.status(201).json({ blocked: entry, leadsUpdated: updated.modifiedCount });
}

// ce que devient le prospect selon sa réponse
// un tableau de correspondance : la réponse du commerce -> le nouveau statut du prospect
const STATUS_BY_LABEL = { interested: "interested", question: "interested", meeting: "interested", notInterested: "rejected", stop: "rejected" };

// POST /api/leads/:id/reply  { text }  (Premium)
// on colle la réponse du prospect : AIDY la classe, met à jour le statut et écrit la réponse à envoyer
export async function replyToLead(req, res) {
  // on récupère le prospect (s'il est à moi)
  const lead = await findMyLead(req, res);
  if (!lead) return;
  if (isLocked(lead)) return res.status(403).json({ message: "Unlock this lead first" });

  const user = await User.findById(req.userId);
  // cette fonction est réservée au Premium
  if (!isPremium(user)) {
    // 402 = il faut payer (passer au Premium)
    return res.status(402).json({ message: "The AIDY reply assistant is a Premium feature" });
  }
  const offer = await Offer.findById(lead.offerId);

  // on demande à l'IA d'analyser la réponse et d'écrire une réponse
  const result = await analyzeReply({
    offer,
    business: lead.businessId,
    lead,
    // toObject() = transforme le document Mongoose en objet simple
    sellerProfile: user.toObject().sellerProfile || {},
    signature: senderNameOf(user),
    // le texte collé par l'utilisateur
    prospectText: req.body.text,
    sellerLanguage: req.body.lang || user.language,
  });

  const now = new Date();
  // on ajoute la réponse du commerce à la conversation
  lead.replies.push({ from: "prospect", text: req.body.text, label: result.label, at: now });
  // le type de réponse trouvé par l'IA
  lead.replyLabel = result.label;
  lead.lastReplyAt = now;
  lead.repliedAt = lead.repliedAt || now;
  // la réponse écrite par l'IA, prête à envoyer
  lead.suggestedReply = result.reply;
  lead.followUpAt = undefined; // il a répondu : plus de relance automatique
  if (!lead.contactedAt) lead.contactedAt = now;
  // le nouveau statut selon la réponse (sauf s'il est déjà client)
  if (lead.status !== "client") lead.status = STATUS_BY_LABEL[result.label];
  // on attend une réponse de notre part, sauf s'il n'est pas intéressé
  lead.waitingForMe = !["notInterested", "stop"].includes(result.label);
  // on enregistre
  await lead.save();

  // le commerce a répondu STOP : il va dans la liste « ne plus contacter » (on n'a plus le droit de lui écrire)
  // blocked = vrai si on l'a bloqué (let = la valeur peut changer)
  let blocked = false;
  // le commerce a demandé d'arrêter
  if (result.label === "stop" && lead.businessId) {
    const b = lead.businessId;
    await Blocklist.findOneAndUpdate(
      { userId: req.userId, googlePlaceId: b.googlePlaceId },
      { userId: req.userId, businessId: b._id, googlePlaceId: b.googlePlaceId, name: b.name, phone: b.phone, email: b.email, reason: "Asked to stop (AIDY)" },
      { upsert: true }
    );
    // tous ses prospects passent en « refusé »
    await Lead.updateMany({ userId: req.userId, businessId: b._id }, { $set: { status: "rejected" }, $unset: { followUpAt: "" } });
    blocked = true;
  }

  // l'objet de l'email de réponse
  const subject = lead.emailSubject ? `Re: ${lead.emailSubject}` : "";
  // on renvoie l'analyse de l'IA, la réponse proposée et les liens d'envoi
  res.status(200).json({
    label: result.label,
    summary: result.summary,
    questions: result.questions,
    missingInfo: result.missingInfo, // infos à ajouter à la fiche pour mieux répondre
    reply: result.reply,
    blocked,
    links: lead.businessId ? sendLinks(lead.businessId, result.reply, subject, { includeLandlines: offer?.includeLandlines }) : {},
    lead: withLinks(lead, offer, senderNameOf(user)),
  });
}

// POST /api/leads/:id/reply/sent  { text? }
// la réponse a été envoyée (le texte d'AIDY, ou la version modifiée) : on l'ajoute à la conversation
export async function replySent(req, res) {
  // on récupère le prospect (s'il est à moi)
  const lead = await findMyLead(req, res);
  if (!lead) return;
  if (isLocked(lead)) return res.status(403).json({ message: "Unlock this lead first" });
  // le texte envoyé : celui modifié par l'utilisateur, sinon celui de l'IA
  const text = req.body.text || lead.suggestedReply;
  // aucun texte : rien à enregistrer
  if (!text) return res.status(400).json({ message: "No reply to save" });

  // on ajoute notre réponse à la conversation
  lead.replies.push({ from: "me", text, at: new Date() });
  // "" = on vide la réponse proposée
  lead.suggestedReply = "";
  // on n'attend plus de réponse de notre part
  lead.waitingForMe = false;
  lead.lastContactAt = new Date();
  // on enregistre
  await lead.save();

  const offer = await Offer.findById(lead.offerId);
  const user = await User.findById(req.userId);
  res.status(200).json(withLinks(lead, offer, senderNameOf(user)));
}

// POST /api/leads/:id/bad-phone  -> « le numéro ne marche pas »
// le numéro est caché, signalé pour tout le monde, et le crédit est rendu SI :
//  - le commerce n'a aucun autre contact (email, Instagram), sinon il reste contactable
//  - il n'a jamais répondu (ni à moi, ni à un autre utilisateur) : une réponse prouve que le numéro marche
//  - maximum 3 crédits rendus par mois et par compte (anti-triche)
export const MAX_REFUNDS_PER_MONTH = 3;
const PHONE_REPORTS_TO_CONFIRM = 3; // 3 utilisateurs PAYANTS différents = numéro faux pour tout le monde (anti-sabotage avec de faux comptes)

export async function reportBadPhone(req, res) {
  // on récupère le prospect (s'il est à moi)
  const lead = await findMyLead(req, res);
  if (!lead) return;
  if (isLocked(lead)) return res.status(403).json({ message: "Unlock this lead first" });
  // le commerce de ce prospect
  const business = lead.businessId;
  // le numéro signalé : le portable, sinon le fixe
  const phone = business?.phone || business?.landline;
  if (!phone || lead.badPhoneAt) return res.status(400).json({ message: "No phone number to report" });

  // Promise.all = on lance les 2 recherches en même temps et on attend les deux
  const [offer, user] = await Promise.all([Offer.findById(lead.offerId), User.findById(req.userId)]);
  const now = new Date();
  // un seul signalement par prospect, même si on clique plusieurs fois en même temps (atomique)
  const claimed = await Lead.updateOne({ _id: lead._id, badPhoneAt: { $exists: false } }, { $set: { badPhoneAt: now } });
  if (claimed.modifiedCount !== 1) return res.status(400).json({ message: "Already reported" });

  // signalement partagé : au 3e utilisateur payant, le numéro n'est plus proposé à personne
  // si je n'ai pas déjà signalé ce commerce, on ajoute mon signalement
  if (!business.phoneReports.some((r) => String(r.userId) === String(req.userId))) {
    business.phoneReports.push({ userId: req.userId, phone, at: now });
  }
  // seuls les comptes payants comptent : impossible de saboter un numéro avec des comptes gratuits
  // la liste des utilisateurs (sans doublons) qui ont signalé ce numéro
  const reporterIds = [...new Set(business.phoneReports.filter((r) => r.phone === phone).map((r) => String(r.userId)))];
  // on compte combien d'entre eux ont payé ($or = « ou »)
  const paidReporters = await User.countDocuments({
    _id: { $in: reporterIds },
    $or: [{ plan: { $in: ["paid", "premium", "job"] } }, { role: "admin" }],
  });
  // assez de signalements : le numéro est faux pour tout le monde
  if (paidReporters >= PHONE_REPORTS_TO_CONFIRM) {
    // on l'ajoute à la liste des numéros faux
    if (!business.badPhones.includes(phone)) business.badPhones.push(phone);
    // on l'efface du commerce
    if (business.phone === phone) business.phone = undefined;
    if (business.landline === phone) business.landline = undefined;
  }
  // on enregistre le commerce
  await business.save();

  // remboursement : seulement si toutes les règles sont respectées
  // Boolean(...) = vrai ou faux ; le commerce a-t-il un email ou un Instagram ?
  const hasOtherContact = Boolean(business.email || business.instagram);
  // a-t-il déjà répondu ? (alors le numéro marchait)
  const answered =
    Boolean(lead.repliedAt) || lead.replies?.some((r) => r.from === "prospect") || ["interested", "client"].includes(lead.status);
  // a-t-il répondu à un autre utilisateur ?
  const answeredOthers = await Lead.exists({
    businessId: business._id,
    userId: { $ne: req.userId },
    $or: [{ repliedAt: { $exists: true } }, { status: { $in: ["interested", "client"] } }],
  });
  // la date d'il y a 30 jours
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  // combien de crédits ont déjà été rendus ce mois-ci
  const refundsThisMonth = await Lead.countDocuments({ userId: req.userId, refundedAt: { $gte: monthAgo } });

  // reason = la raison de ne PAS rembourser (null = on rembourse)
  let reason = null;
  if (user.role === "admin") reason = "unlimited";
  else if (lead.refundedAt) reason = "alreadyRefunded";
  else if (hasOtherContact) reason = "otherContact";
  else if (answered || answeredOthers) reason = "answered";
  else if (refundsThisMonth >= MAX_REFUNDS_PER_MONTH) reason = "limit";

  lead.badPhoneAt = now;
  // aucune raison de refuser : on rembourse (une seule fois)
  if (!reason && !(await refundOnce(lead, user, offer, now))) reason = "alreadyRefunded";
  // plus aucun moyen de le contacter : il sort de la liste « à contacter »
  if (!hasOtherContact && ["toContact", "contacted"].includes(lead.status)) lead.status = "rejected";
  // on enregistre le prospect
  await lead.save();

  // refunded = vrai si on a remboursé ; reason = pourquoi pas sinon
  res.status(200).json({
    refunded: !reason,
    reason,
    credits: user.credits,
    lead: withLinks(lead, offer, senderNameOf(user)),
  });
}

// GET /api/leads/search?q=bayside&offerId=...  -> retrouver vite un commerce débloqué (nom, téléphone, email, Instagram)
// dans toutes mes offres, par exemple pour le passer en « Refusé » quand il répond qu'il n'est pas intéressé
export async function searchLeads(req, res) {
  // q = le texte tapé dans la recherche (60 caractères max)
  const q = String(req.query.q || "").trim().slice(0, 60);
  // moins de 2 lettres : on renvoie une liste vide
  if (q.length < 2) return res.status(200).json([]);

  // on « échappe » les caractères spéciaux (. * + ? etc.) : le texte tapé est cherché tel quel, il ne peut pas être utilisé comme une regex piégée
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); // le texte tapé est cherché tel quel (pas une regex)
  // or = la liste des champs où chercher (nom, email, Instagram)
  const or = [
    // $regex = chercher un morceau de texte ; $options: "i" = sans faire attention aux majuscules
    { name: { $regex: escaped, $options: "i" } },
    { email: { $regex: escaped, $options: "i" } },
    { instagram: { $regex: escaped, $options: "i" } },
  ];
  // un numéro tapé avec ou sans espaces / tirets : "050 123" trouve "+972 50-123-4567"
  // on garde seulement les chiffres tapés
  const digits = q.replace(/\D/g, "");
  if (digits.length >= 4) {
    // on accepte n'importe quel caractère entre les chiffres (espaces, tirets...)
    const loose = digits.replace(/^0/, "").split("").join("\\D*");
    // on cherche aussi dans les numéros
    or.push({ phone: { $regex: loose } }, { landline: { $regex: loose } });
  }

  // on cherche les commerces qui correspondent (seulement leurs id, 500 max)
  const businesses = await Business.find({ $or: or }).select("_id").limit(500);
  // puis MES prospects de ces commerces
  const leads = await Lead.find({
    userId: req.userId, // seulement MES prospects
    // si un id d'offre est donné, on cherche seulement dans cette offre
    ...(mongoose.isValidObjectId(req.query.offerId) && { offerId: req.query.offerId }), // dans cette offre seulement
    businessId: { $in: businesses.map((b) => b._id) },
    unlocked: { $ne: false }, // jamais les commerces verrouillés (pas payés)
  })
    // on récupère quelques infos du commerce
    .populate("businessId", "name category city phone email instagram address")
    // et le titre de l'offre
    .populate("offerId", "title")
    .sort({ lastContactAt: -1, updatedAt: -1 }) // le plus récemment contacté / modifié d'abord
    // 50 résultats maximum
    .limit(50);

  // même commerce en double (2 fiches Google) : on garde seulement le plus récent, dans chaque offre
  // la liste des résultats gardés
  const kept = [];
  // pour chaque prospect trouvé
  for (const l of leads) {
    // est-ce le même commerce qu'un résultat déjà gardé, dans la même offre ?
    const twin = kept.some((k) => String(k.offerId?._id) === String(l.offerId?._id) && sameShop(k.businessId, l.businessId));
    // sinon on le garde
    if (!twin) kept.push(l);
  }

  // on renvoie les 20 premiers, avec seulement les infos utiles
  res.status(200).json(
    kept.slice(0, 20).map((l) => ({
      _id: l._id,
      name: l.businessId?.name,
      category: l.businessId?.category,
      city: l.businessId?.city,
      status: l.status,
      offerTitle: l.offerId?.title,
    }))
  );
}
