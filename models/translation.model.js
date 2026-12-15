// ==========================================================================
// FICHIER : models/translation.model.js
//
// À QUOI IL SERT : Les traductions de l'app faites par l'IA (collection « translations »), gardées pour ne pas retraduire.
//
// UTILISÉ PAR : i18n.controller.js.
//
// MOTS À CONNAÎTRE : hash = empreinte des textes : si les textes changent, l'empreinte change
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";

// traduction de l'interface dans une langue (faite une fois par l'IA, puis gardée)
// new mongoose.Schema({...}) = on décrit la forme d'une traduction dans la base
const translationSchema = new mongoose.Schema(
  {
    lang: { type: String, required: true },   // code de langue : de, he, ar, pt-BR...
    hash: { type: String, required: true },   // empreinte des textes anglais traduits (nouvelle traduction s'ils changent)
    // dict = tous les textes traduits ; Mixed = un objet libre, de n'importe quelle forme
    dict: { type: mongoose.Schema.Types.Mixed, required: true },
    source: { type: mongoose.Schema.Types.Mixed }, // les textes anglais traduits : pour ne retraduire que ce qui a changé
  },
  // timestamps: true = createdAt et updatedAt ajoutés tout seuls
  { timestamps: true }
);

// une seule traduction par langue et par version des textes
translationSchema.index({ lang: 1, hash: 1 }, { unique: true });

// on crée le model "Translation" (collection « translations ») et on l'exporte
export default mongoose.model("Translation", translationSchema);
