// ==========================================================================
// FICHIER : controllers/blocklist.controller.js
//
// À QUOI IL SERT : Lire la liste « ne plus contacter » et en retirer un commerce.
//
// UTILISÉ PAR : routes/blocklist.routes.js.
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";
// Blocklist = le modèle de la liste « ne plus contacter »
import Blocklist from "../models/blocklist.model.js";

// GET /api/blocklist  -> mes commerces bloqués (les plus récents d'abord)
export async function getBlocklist(req, res) {
  // mes commerces bloqués ; -1 = les plus récents d'abord
  const list = await Blocklist.find({ userId: req.userId }).sort({ createdAt: -1 });
  // 200 = OK ; on renvoie la liste
  res.status(200).json(list);
}

// DELETE /api/blocklist/:id  -> débloquer un commerce (s'il a bloqué par erreur)
export async function removeFromBlocklist(req, res) {
  // l'id doit avoir le bon format
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid id" });
  }
  // on supprime seulement si c'est MON entrée
  const entry = await Blocklist.findOneAndDelete({ _id: req.params.id, userId: req.userId });
  // 404 = pas trouvé dans ma liste
  if (!entry) return res.status(404).json({ message: "Not found in your blocklist" });
  // 204 = fait, rien à renvoyer
  res.status(204).send();
}
