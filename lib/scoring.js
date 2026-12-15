// ==========================================================================
// FICHIER : lib/scoring.js
//
// À QUOI IL SERT : Calcule le score d'un commerce (0 à 100) : plus il a de problèmes que l'offre peut régler, plus le score est haut.
//
// COMMENT ÇA MARCHE :
//   CRITERIA_WEIGHTS : le poids de chaque problème (pas de site = 40, réservation WhatsApp = 35...).
//   detectReasons : la liste des problèmes du commerce.
//   scoreBusiness : additionne seulement les problèmes choisis dans l'offre (maximum 100).
//
// UTILISÉ PAR : analyze.controller.js.
//
// MOTS À CONNAÎTRE : reduce = additionner les éléments d'un tableau
// ==========================================================================

// Les critères possibles et leur poids dans le score (0 à 100)
// L'utilisateur choisit dans son offre les critères qui l'intéressent.
// un objet : nom du critère -> nombre de points
export const CRITERIA_WEIGHTS = {
  noWebsite: 40,       // aucun site web
  socialOnly: 35,      // seulement une page Facebook / Instagram / Linktree
  siteDown: 35,        // le site ne répond pas
  oldWebsite: 30,      // site vieillot (pas mobile, pas https, vieux copyright...)
  whatsappBooking: 35, // rendez-vous / commandes par WhatsApp
  noOnlineBooking: 25, // pas de réservation en ligne
  lowRating: 15,       // note Google < 4
  fewReviews: 15,      // moins de 20 avis Google
  noSocial: 10,        // aucun lien vers des réseaux sociaux sur le site
  fewPhotos: 30,       // moins de 5 photos sur la fiche Google (photographes, vidéastes)
  noInstagram: 25,     // aucun compte Instagram trouvé (community managers)
  noHours: 15,         // pas d'horaires sur la fiche Google (fiche incomplète : référencement local)
};

// Object.keys = la liste des noms des critères
export const CRITERIA = Object.keys(CRITERIA_WEIGHTS);

// à partir des infos du commerce, liste tous les "problèmes" trouvés
export function detectReasons(business) {
  // a = l'analyse du site (ou un objet vide)
  const a = business.analysis || {};
  // reasons = la liste des problèmes trouvés
  const reasons = [];

  // push = ajouter un problème à la liste
  if (!a.hasWebsite && !a.socialOnly) reasons.push("noWebsite");
  if (a.socialOnly) reasons.push("socialOnly");
  if (a.hasWebsite && a.siteReachable === false) reasons.push("siteDown");
  if (a.hasWebsite && a.siteReachable && a.isOutdated) reasons.push("oldWebsite");
  if (a.whatsappBooking) reasons.push("whatsappBooking");
  if (!a.onlineBooking) reasons.push("noOnlineBooking");
  // typeof ... === "number" = on vérifie que la note existe bien
  if (typeof business.rating === "number" && business.rating < 4) reasons.push("lowRating");
  if (typeof business.reviewCount === "number" && business.reviewCount < 20) reasons.push("fewReviews");
  if (a.hasWebsite && a.siteReachable && !a.hasSocialLinks) reasons.push("noSocial");
  if (typeof business.photoCount === "number" && business.photoCount < 5) reasons.push("fewPhotos");
  if (business.analyzedAt && !business.instagram) reasons.push("noInstagram"); // seulement après l'analyse du site
  if (business.hasHours === false) reasons.push("noHours");

  // on renvoie tous les problèmes trouvés
  return reasons;
}

// score d'un commerce pour une offre : on additionne seulement les critères choisis dans l'offre
// sans problème choisi (ex. un fournisseur d'eau) : tous les commerces du type comptent,
// les plus gros d'abord (beaucoup d'avis = beaucoup de clients), score entre 30 et 100
export function sizeScore(business) {
  // le nombre d'avis (0 s'il n'y en a pas)
  const reviews = Number(business.reviewCount) || 0;
  // log10 = plus il y a d'avis, plus de points, mais sans exploser (55 points max)
  const size = Math.min(55, Math.round(Math.log10(reviews + 1) * 20));
  // bonne note (4 ou plus) : +15 points
  const good = typeof business.rating === "number" && business.rating >= 4 ? 15 : 0;
  // 30 points de base ; jamais plus de 100
  return Math.min(100, 30 + size + good);
}

export function scoreBusiness(business, offerCriteria = []) {
  // aucun critère choisi : on classe selon la taille du commerce
  if (!offerCriteria.length) return { score: sizeScore(business), matchReasons: [] };
  // on garde seulement les problèmes que l'offre recherche
  const matchReasons = detectReasons(business).filter((r) => offerCriteria.includes(r));
  // reduce = on additionne les points de chaque problème
  const total = matchReasons.reduce((sum, r) => sum + CRITERIA_WEIGHTS[r], 0);
  // score maximum 100
  return { score: Math.min(100, total), matchReasons };
}
