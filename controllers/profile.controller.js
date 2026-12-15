// ==========================================================================
// FICHIER : controllers/profile.controller.js
//
// À QUOI IL SERT : Lire et enregistrer la fiche infos du vendeur (signature, prix, délais, liens).
//
// UTILISÉ PAR : routes/profile.routes.js.
// ==========================================================================

// User = le modèle des utilisateurs
import User from "../models/user.model.js";

// GET /api/profile  -> ma fiche infos (prix, délais, liens...)
export async function getProfile(req, res) {
  // l'utilisateur connecté
  const user = await User.findById(req.userId);
  // toObject() = un objet simple ; || {} = un objet vide si la fiche n'existe pas
  res.status(200).json({ plan: user.plan, credits: user.credits, sellerProfile: user.toObject().sellerProfile || {} });
}

// PUT /api/profile  -> remplacer ma fiche infos (body validé par Zod)
export async function updateProfile(req, res) {
  // l'utilisateur connecté
  const user = await User.findById(req.userId);
  // on remplace sa fiche par les données envoyées (déjà vérifiées par Zod)
  user.sellerProfile = req.body;
  // on enregistre dans MongoDB
  await user.save();
  res.status(200).json({ plan: user.plan, credits: user.credits, sellerProfile: user.toObject().sellerProfile });
}
