// ==========================================================================
// FICHIER : controllers/pack.controller.js
//
// À QUOI IL SERT : Les packs de crédits : afficher les packs et en acheter un (paiement de démonstration pour l'instant).
//
// UTILISÉ PAR : routes/pack.routes.js.
// ==========================================================================

// les modèles : utilisateurs et achats
import User from "../models/user.model.js";
import Purchase from "../models/purchase.model.js";
// PACKS = la liste des packs ; findPack = trouver un pack par son nom
import { PACKS, findPack } from "../lib/packs.js";

// GET /api/packs  -> les packs à vendre + mes crédits
export async function getPacks(req, res) {
  // l'utilisateur connecté
  const user = await User.findById(req.userId);
  // ses achats, les plus récents d'abord
  const purchases = await Purchase.find({ userId: req.userId }).sort({ createdAt: -1 });
  // on renvoie les packs, sa formule et ses crédits
  res.status(200).json({ packs: PACKS, plan: user.plan, credits: user.credits, jobCredits: user.jobCredits || 0, purchases });
}

// POST /api/packs/:id/buy  -> achète un pack (paiement de DÉMONSTRATION : aucun vrai paiement)
// plus tard : cette route sera appelée par Stripe une fois le paiement validé
export async function buyPack(req, res) {
  // on cherche le pack demandé (:id dans l'adresse)
  const pack = findPack(req.params.id);
  if (!pack) return res.status(404).json({ message: "Pack not found" });

  // SÉCURITÉ : paiement de démonstration = crédits gratuits. Bloqué en ligne (production),
  // sauf si ALLOW_DEMO_PAYMENTS=true dans le .env. À remplacer par un vrai paiement (Stripe) avant le lancement.
  // NODE_ENV = l'environnement : "production" = en ligne
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_PAYMENTS !== "true") {
    // 503 = « service pas disponible »
    return res.status(503).json({ message: "Payments are not available yet. Please try again soon." });
  }

  // l'utilisateur connecté
  const user = await User.findById(req.userId);
  // la recharge est réservée à ceux qui ont déjà un pack
  // needsPack = ce pack (recharge) demande d'avoir déjà un pack
  if (pack.needsPack && !["paid", "premium"].includes(user.plan)) {
    return res.status(400).json({ message: "The recharge is for users who already bought a pack" });
  }

  // let plan = la formule après l'achat (on part de l'actuelle)
  let plan = user.plan;
  if (pack.plan === "premium") plan = "premium";
  else if (pack.plan === "paid" && ["free", "job"].includes(user.plan)) plan = "paid"; // un Premium ne redescend pas en Standard
  else if (pack.plan === "job" && user.plan === "free") plan = "job"; // seulement la recherche d'emploi
  // crédits ajoutés de façon atomique ($inc) : jamais de crédits perdus si 2 demandes arrivent en même temps
  const field = pack.creditType === "job" ? "jobCredits" : "credits"; // Pack Emploi : crédits à part
  // $inc = ajouter les crédits ; $set = changer la formule ; en une seule opération
  const updated = await User.findByIdAndUpdate(user._id, { $inc: { [field]: pack.credits }, $set: { plan } }, { returnDocument: "after" });
  // on met à jour l'objet en mémoire avec les nouvelles valeurs
  user.plan = updated.plan;
  user.credits = updated.credits;
  user.jobCredits = updated.jobCredits;

  // on enregistre l'achat dans l'historique
  const purchase = await Purchase.create({
    userId: user._id,
    packId: pack.id,
    credits: pack.credits,
    price: pack.price,
    currency: pack.currency,
    demo: true,
  });

  // 201 = créé ; on renvoie l'achat et les nouveaux crédits
  res.status(201).json({ purchase, plan: user.plan, credits: user.credits, jobCredits: user.jobCredits || 0 });
}
