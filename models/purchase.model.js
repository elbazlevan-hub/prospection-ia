// ==========================================================================
// FICHIER : models/purchase.model.js
//
// À QUOI IL SERT : La forme d'un achat de pack (collection « purchases ») : l'historique des paiements.
//
// COMMENT ÇA MARCHE :
//   demo: true = paiement de démonstration (pas encore de vrai paiement).
//
// UTILISÉ PAR : pack.controller.js.
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";

// un achat de pack (historique des paiements)
// new mongoose.Schema({...}) = on décrit la forme d'un achat dans la base
const purchaseSchema = new mongoose.Schema(
  {
    // lien vers l'utilisateur qui a acheté
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // le pack acheté doit être un de ces 4
    packId: { type: String, enum: ["standard", "premium", "recharge", "job"], required: true },
    credits: { type: Number, min: 0, required: true },
    price: { type: Number, min: 0, required: true },
    currency: { type: String, required: true },
    demo: { type: Boolean, default: true }, // true = paiement de démonstration (pas encore de vrai paiement)
  },
  // timestamps: true = createdAt (date de l'achat) ajouté tout seul
  { timestamps: true }
);

// on crée le model "Purchase" (collection « purchases ») et on l'exporte
export default mongoose.model("Purchase", purchaseSchema);
