// ==========================================================================
// FICHIER : lib/locking.js
//
// À QUOI IL SERT : Les prospects verrouillés : le serveur n'envoie jamais le nom ni les contacts tant qu'on n'a pas payé un crédit.
//
// COMMENT ÇA MARCHE :
//   canContact : le commerce a-t-il un portable, un email ou un Instagram ?
//   maskLead / publicLead : enlève les infos secrètes d'un prospect verrouillé avant de l'envoyer.
//
// UTILISÉ PAR : search.controller.js, lead.controller.js, analyze.controller.js.
// ==========================================================================

// Prospects verrouillés : le serveur n'envoie JAMAIS ce qui permet de retrouver le commerce
// (nom, adresse, téléphone, email, site, Instagram, avis, message IA) tant qu'il n'est pas débloqué.
import { mobileOnly, landlineOf } from "./phone.js";

// on peut joindre ce commerce : portable (WhatsApp), email, Instagram, ou fixe si l'offre l'autorise.
// un commerce sans AUCUN contact n'est jamais proposé ni débloqué (il ne servirait à rien)
// vrai si on a au moins un moyen de contacter ce commerce
export function canContact(business, offer) {
  // pas de commerce = impossible
  if (!business) return false;
  // Boolean(...) = transforme en vrai ou faux ; || = « ou »
  return Boolean(
    mobileOnly(business.phone, business.country) ||
      business.email ||
      business.instagram ||
      (offer?.includeLandlines && landlineOf(business))
  );
}

// vrai si le prospect est verrouillé (pas encore payé)
export function isLocked(lead) {
  return lead.unlocked === false; // undefined (anciens prospects) = visible
}

// ce qu'on montre d'un commerce verrouillé : de quoi donner envie, pas de quoi le retrouver
// renvoie une version « masquée » du prospect (sans nom ni contact)
export function maskLead(leadObj, offer) {
  // b = le commerce (ou un objet vide)
  const b = leadObj.businessId || {};
  return {
    _id: leadObj._id,
    offerId: leadObj.offerId,
    locked: true,
    score: leadObj.score,
    matchReasons: leadObj.matchReasons,
    status: leadObj.status,
    // preview = un aperçu : seulement la catégorie, la ville, la note... jamais le nom
    preview: {
      category: b.category,
      city: b.city,
      country: b.country,
      rating: b.rating,
      reviewCount: b.reviewCount,
      // hasMobile = « a-t-il un portable ? » (vrai/faux, sans montrer le numéro)
      hasMobile: Boolean(mobileOnly(b.phone, b.country)),
      hasEmail: Boolean(b.email),
      hasInstagram: Boolean(b.instagram),
      hasLandline: Boolean(offer?.includeLandlines && landlineOf(b)),
      aiMessageIncluded: true, // le message AIDY est écrit au déblocage
    },
  };
}

// prospect prêt à envoyer au client : masqué s'il est verrouillé
// extra = une fonction pour ajouter des champs (par défaut : rien)
export function publicLead(lead, offer, extra = () => ({})) {
  // toObject() = un objet simple qu'on peut modifier
  const obj = typeof lead.toObject === "function" ? lead.toObject() : lead;
  // verrouillé : on renvoie la version masquée
  if (isLocked(obj)) return maskLead(obj, offer);
  if (obj.businessId) {
    // ... = on fait une copie du commerce (pour ne pas modifier l'original)
    obj.businessId = { ...obj.businessId };
    // delete = supprimer un champ de l'objet
    delete obj.businessId.phoneReports; // signalements des autres utilisateurs : jamais envoyés
    delete obj.businessId.badPhones;
    // fixe caché si l'offre ne l'autorise pas
    if (!offer?.includeLandlines) {
      delete obj.businessId.landline;
      if (obj.businessId.phone && !mobileOnly(obj.businessId.phone, obj.businessId.country)) delete obj.businessId.phone;
    }
    // numéro signalé « ne marche pas » par cet utilisateur : caché pour lui
    if (obj.badPhoneAt) {
      delete obj.businessId.phone;
      delete obj.businessId.landline;
    }
  }
  // on renvoie le prospect complet + locked: false + les champs en plus
  return { ...obj, locked: false, ...extra(obj) };
}
