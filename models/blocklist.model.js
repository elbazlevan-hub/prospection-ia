// ==========================================================================
// FICHIER : models/blocklist.model.js
//
// À QUOI IL SERT : La liste « ne plus contacter » (collection « blocklists ») : les commerces qui ont dit stop.
//
// COMMENT ÇA MARCHE :
//   blockedSetOf(userId) charge la liste dans un Set pour vérifier très vite si un commerce est bloqué.
//
// UTILISÉ PAR : search.controller.js, lead.controller.js, blocklist.controller.js.
//
// MOTS À CONNAÎTRE : Set = une liste sans doublon, très rapide pour demander « est-ce que X est dedans ? »
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";

// commerces à ne plus JAMAIS contacter (ils ont dit "stop" ou "non merci")
// propre à chaque utilisateur ; vérifié à chaque recherche et avant chaque envoi
// new mongoose.Schema({...}) = on décrit la forme d'un document de la collection
const blocklistSchema = new mongoose.Schema(
  {
    // ObjectId + ref: "User" = un lien vers un utilisateur ; required: true = obligatoire
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // un lien vers le commerce bloqué
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: "Business" },
    googlePlaceId: { type: String, required: true },
    name: { type: String, trim: true },
    phone: { type: String, trim: true },
    // lowercase: true = l'email est toujours rangé en minuscules
    email: { type: String, trim: true, lowercase: true },
    reason: { type: String, trim: true, default: "" },
  },
  // timestamps: true = Mongoose ajoute tout seul createdAt (date de création) et updatedAt (date de modification)
  { timestamps: true }
);

// un commerce n'est bloqué qu'une fois par utilisateur
// 1 = trié dans l'ordre croissant ; unique: true = interdit les doublons
blocklistSchema.index({ userId: 1, googlePlaceId: 1 }, { unique: true });

// on crée le model "Blocklist" (collection « blocklists ») et on l'exporte
export default mongoose.model("Blocklist", blocklistSchema);

// les commerces bloqués d'un utilisateur, pour filtrer vite
export async function blockedSetOf(userId) {
  // find({ userId }) = tous les commerces bloqués de cet utilisateur ; lean() = des objets simples, plus rapides
  const list = await mongoose.model("Blocklist").find({ userId }).lean();
  // Set = une liste sans doublons où on peut demander très vite « est-ce que X est dedans ? »
  const set = new Set();
  // pour chaque commerce bloqué, on range son id Google, son téléphone et son email
  for (const b of list) {
    set.add(b.googlePlaceId);
    if (b.phone) set.add(b.phone);
    if (b.email) set.add(b.email);
  }
  // on renvoie la liste pour pouvoir filtrer
  return set;
}

// renvoie vrai si le commerce est dans la liste bloquée (par son id, son téléphone ou son email)
export function isBlocked(business, blockedSet) {
  return (
    blockedSet.has(business.googlePlaceId) ||
    (business.phone && blockedSet.has(business.phone)) ||
    (business.email && blockedSet.has(business.email.toLowerCase()))
  );
}
