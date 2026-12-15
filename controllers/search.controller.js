// ==========================================================================
// FICHIER : controllers/search.controller.js
//
// À QUOI IL SERT : La recherche Google : trouve les commerces d'une offre, les enregistre, et crée un prospect pour chacun.
//
// COMMENT ÇA MARCHE :
//   1. Pour chaque ville et chaque catégorie : une recherche Google Places.
//   2. Business.bulkWrite + upsert : crée le commerce s'il n'existe pas, sinon le met à jour.
//   3. Lead.bulkWrite : un prospect verrouillé par commerce (sauf ceux de la liste « ne plus contacter »).
//   getOfferLeads : renvoie les prospects d'une offre, triés par score, verrouillés masqués.
//
// UTILISÉ PAR : routes/offer.routes.js (/:id/search et /:id/leads).
//
// MOTS À CONNAÎTRE : bulkWrite = plein d'écritures en une seule demande ; upsert = update ou insert ; Map = tableau clé -> valeur
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";
// Offer = le modèle des offres ; citiesOf = la liste des villes d'une offre
import Offer, { citiesOf } from "../models/offer.model.js";
// la liste « ne plus contacter »
import { blockedSetOf, isBlocked } from "../models/blocklist.model.js";
// User = le modèle des utilisateurs
import User from "../models/user.model.js";
// publicLead = cache les infos d'un prospect verrouillé ; canContact = a-t-il un moyen de contact ?
import { publicLead, canContact } from "../lib/locking.js";
// les modèles des commerces et des prospects
import Business from "../models/business.model.js";
import Lead from "../models/lead.model.js";
// searchPlaces = notre fonction qui cherche sur Google Places
import { searchPlaces } from "../lib/googlePlaces.js";

const WAIT_BETWEEN_SEARCHES = 60 * 1000; // 1 minute (protège le quota Google)

// nom du pays en anglais pour la recherche Google (ex. "FR" -> "France")
function countryName(code) {
  // Intl.DisplayNames = outil du navigateur / de Node pour avoir le nom d'un pays à partir de son code
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) || code;
  // si ça plante, on garde juste le code
  } catch {
    return code;
  }
}

// POST /api/offers/:id/search
// cherche sur Google les commerces qui correspondent à l'offre,
// les enregistre dans businesses et crée un lead (prospect) pour chacun
export async function searchBusinesses(req, res) {
  // l'id de l'offre doit avoir le bon format
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid offer id" });
  }

  // on cherche l'offre (qui m'appartient)
  const offer = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  // anti-spam : une recherche par minute et par offre
  // Date.now() = maintenant en millisecondes ; on vérifie qu'une minute est passée depuis la dernière recherche
  if (offer.lastSearchAt && Date.now() - offer.lastSearchAt.getTime() < WAIT_BETWEEN_SEARCHES) {
    // 429 = « trop de demandes »
    return res.status(429).json({ message: "Please wait 1 minute between two searches" });
  }

  // on récupère l'utilisateur pour connaître sa formule (gratuite, emploi, payante)
  const user = await User.findById(req.userId);
  // Pack Emploi seul : recherches illimitées, mais seulement pour une offre « Je cherche un emploi »
  if (user.plan === "job" && user.role !== "admin" && offer.serviceType !== "job") {
    return res.status(403).json({ message: "The Job pack is only for job searches" });
  }
  // trial = vrai si c'est un compte gratuit (essai)
  const trial = user.plan === "free" && user.role !== "admin";
  if (trial) {
    // on « réserve » la recherche gratuite en UNE opération MongoDB : si 2 demandes arrivent en même temps, une seule réussit (pas 2 recherches gratuites)
    // updateOne avec condition : on met freeSearchUsed à vrai SEULEMENT s'il était encore faux
    const claimed = await User.updateOne({ _id: user._id, freeSearchUsed: { $ne: true } }, { $set: { freeSearchUsed: true } });
    // modifiedCount = combien de documents ont été modifiés ; 0 = l'essai gratuit était déjà utilisé
    if (claimed.modifiedCount !== 1) {
      return res.status(402).json({ message: "Free trial: you already used your free search. Buy a pack to search again." });
    }
  }
  // releaseTrial = rend la recherche gratuite (on l'appelle si Google plante ou ne trouve rien : l'utilisateur ne perd pas son essai pour rien)
  const releaseTrial = () => (trial ? User.updateOne({ _id: user._id }, { $set: { freeSearchUsed: false } }) : null);

  // 1) une recherche Google par ville et par catégorie (ex. "barber London", "nail salon Manchester")
  // essai gratuit : seulement la 1re ville (slice(0, 1) = garder le 1er élément)
  const cities = trial ? citiesOf(offer).slice(0, 1) : citiesOf(offer);
  // essai gratuit : seulement la 1re catégorie
  const categories = trial ? offer.targetCategories.slice(0, 1) : offer.targetCategories;
  // Map = un tableau « clé -> valeur » : ici id Google -> commerce
  const places = new Map(); // googlePlaceId -> commerce (évite les doublons)
  // try : si Google plante pendant la recherche, on va dans catch
  try {
  // for ... of = une boucle sur chaque ville (null = tout le pays)
  for (const city of cities.length ? cities : [null]) {
    // et pour chaque ville, une boucle sur chaque catégorie
    for (const category of categories) {
      // sans ville : on cherche dans tout le pays (ex. "restaurant Israel")
      // `${...}` = on construit un texte avec des variables dedans (ex. "barber London")
      const query = city ? `${category} ${city}` : `${category} ${countryName(offer.targetCountry)}`;
      // await = on attend la réponse de Google
      const results = await searchPlaces({
        query,
        country: offer.targetCountry,
        language: offer.messageLanguage,
      });
      // pour chaque commerce trouvé
      for (const place of results) {
        // continue = on passe au suivant (déjà dans la liste = doublon)
        if (places.has(place.googlePlaceId)) continue;
        // set = on range le commerce dans la Map, avec la ville, le pays et la langue
        places.set(place.googlePlaceId, {
          ...place,
          category: place.category || category,
          country: offer.targetCountry,
          city: city || undefined,
          language: offer.messageLanguage,
        });
      }
    }
  }

  } catch (err) {
    // Google a planté : on rend la recherche gratuite, puis throw relance l'erreur pour que error.middleware.js réponde au navigateur
    await releaseTrial(); // rend la recherche gratuite
    throw err;
  }

  // [...places.values()] = on transforme la Map en une liste simple
  const list = [...places.values()];
  // on note l'heure de la recherche (pour la limite d'une par minute)
  offer.lastSearchAt = new Date();
  // save = on enregistre l'offre modifiée dans MongoDB
  await offer.save();
  // aucun commerce trouvé : on rend la recherche gratuite (elle ne compte que si elle a trouvé quelque chose)
  if (list.length === 0) await releaseTrial();

  if (list.length === 0) {
    return res.status(200).json({ found: 0, newBusinesses: 0, newLeads: 0 });
  }

  // 2) enregistrer les commerces (créer s'ils n'existent pas, sinon mettre à jour)
  // bulkWrite = plein d'écritures dans MongoDB en une seule fois (beaucoup plus rapide)
  const businessResult = await Business.bulkWrite(
    // map = pour chaque commerce, on prépare une opération
    list.map((b) => ({
      updateOne: {
        // filter = on cherche le commerce par son id Google
        filter: { googlePlaceId: b.googlePlaceId },
        // pas de portable : on efface l'ancien "phone" (parfois un fixe des anciennes données)
        // $set = mettre ces valeurs ; $unset = effacer ce champ
        update: b.phone ? { $set: b } : { $set: b, $unset: { phone: "" } },
        // upsert: true = s'il n'existe pas, on le crée
        upsert: true,
      },
    }))
  );
  // on relit les commerces enregistrés ($in = « dont l'id est dans cette liste »)
  const businesses = await Business.find({ googlePlaceId: { $in: list.map((b) => b.googlePlaceId) } });
  // Google peut redonner un numéro que les utilisateurs ont signalé faux : on l'enlève
  // on garde ceux dont le numéro est dans la liste des numéros faux
  const withBadPhone = businesses.filter((b) => b.phone && b.badPhones?.includes(b.phone));
  if (withBadPhone.length) {
    // updateMany = modifier plusieurs commerces en une fois : on efface leur numéro faux
    await Business.updateMany({ _id: { $in: withBadPhone.map((b) => b._id) } }, { $unset: { phone: "" } });
    withBadPhone.forEach((b) => (b.phone = undefined));
  }

  // 3) créer un lead par commerce pour cette offre (sans doublon grâce à l'index unique)
  //    sauf pour les commerces de ma liste "ne plus contacter"
  // on charge ma liste « ne plus contacter »
  const blocked = await blockedSetOf(req.userId);
  // on enlève les commerces bloqués
  const allowed = businesses.filter((b) => !isBlocked(b, blocked));
  if (allowed.length === 0) {
    return res.status(200).json({ found: list.length, newBusinesses: businessResult.upsertedCount, newLeads: 0, blocked: businesses.length });
  }
  // bulkWrite sur les prospects : un prospect par commerce
  const leadResult = await Lead.bulkWrite(
    allowed.map((b) => ({
      updateOne: {
        filter: { offerId: offer._id, businessId: b._id },
        // nouveau prospect = verrouillé (à débloquer avec un crédit)
        // $setOnInsert = ces valeurs sont mises SEULEMENT quand le prospect est créé (pas s'il existait déjà)
        update: { $setOnInsert: { userId: req.userId, offerId: offer._id, businessId: b._id, unlocked: false } },
        upsert: true,
      },
    }))
  );

  // on renvoie un petit résumé de la recherche
  res.status(200).json({
    found: list.length,
    newBusinesses: businessResult.upsertedCount,
    // upsertedCount = combien ont été créés
    newLeads: leadResult.upsertedCount,
    blocked: businesses.length - allowed.length, // ignorés : dans la liste "ne plus contacter"
    cities: cities.length,
    trial: trial || undefined, // essai gratuit : seulement la 1re ville et la 1re catégorie
    credits: user.credits,     // prospects que l'utilisateur peut encore débloquer
  });
}

// GET /api/offers/:id/leads?status=toContact   (?all=true pour voir aussi ceux sans problème)
// les prospects d'une offre, avec les infos du commerce.
// Les commerces analysés SANS aucun problème lié à l'offre (score 0) sont cachés : ils n'ont pas besoin du service.
export async function getOfferLeads(req, res) {
  // l'id de l'offre doit avoir le bon format
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid offer id" });
  }

  const filter = { offerId: req.params.id, userId: req.userId }; // seulement MES prospects
  if (req.query.status) filter.status = String(req.query.status); // toujours du texte (jamais un objet MongoDB)

  // on vérifie que l'offre m'appartient
  const offer = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  // on cherche les prospects
  const leads = await Lead.find(filter)
    .populate("businessId") // remplace l'id par le document du commerce
    // tri : le plus gros score d'abord
    .sort({ score: -1, createdAt: -1 });

  // cachés : les commerces sans problème lié à l'offre, et ceux sans aucun contact (ni portable, ni email, ni Instagram)
  const useful =
    // ?all=true dans l'adresse = on garde tout
    req.query.all === "true"
      ? leads
      // sinon on filtre
      : leads.filter(
          (l) =>
            // on enlève ceux analysés avec un score de 0 (aucun problème)
            !(l.businessId?.analyzedAt && l.score === 0) &&
            // et ceux à contacter qui n'ont aucun moyen de contact
            (l.status !== "toContact" || canContact(l.businessId, offer))
        );

  // les prospects verrouillés sont masqués (pas de nom, d'adresse ni de contact)
  res.status(200).json(useful.map((l) => publicLead(l, offer)));
}
