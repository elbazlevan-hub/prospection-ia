// ==========================================================================
// FICHIER : models/lead.model.js
//
// À QUOI IL SERT : La forme d'un prospect (collection « leads ») : le lien entre UNE offre et UN commerce.
//
// COMMENT ÇA MARCHE :
//   Le lead garde ce qui est propre à cette offre : score, message IA, statut, relances, réponses.
//   Index unique { offerId, businessId } : un commerce n'apparaît qu'une fois par offre (pas de doublon).
//
// UTILISÉ PAR : Presque tous les controllers.
//
// MOTS À CONNAÎTRE : index = accélère les recherches ; index unique = interdit les doublons
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";

// la liste des statuts possibles d'un prospect : à contacter, contacté, intéressé, client, refusé
export const LEAD_STATUS = ["toContact", "contacted", "interested", "client", "rejected"];
// la liste des façons de contacter un commerce
export const CHANNELS = ["whatsapp", "sms", "email", "instagram", "phone", "other"];

// le lien entre UNE offre et UN commerce : score, message IA et suivi
// new mongoose.Schema({...}) = on décrit la forme d'un prospect dans la base
const leadSchema = new mongoose.Schema(
  {
    // lien vers l'utilisateur ; index: true = la recherche par utilisateur est plus rapide
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    // lien vers l'offre
    offerId: { type: mongoose.Schema.Types.ObjectId, ref: "Offer", required: true },
    // lien vers le commerce
    businessId: { type: mongoose.Schema.Types.ObjectId, ref: "Business", required: true },
    // les raisons pour lesquelles ce commerce correspond à l'offre (ex. noWebsite)
    matchReasons: { type: [String], default: [] },
    // le score de 0 à 100 ; 0 par défaut
    score: { type: Number, min: 0, max: 100, default: 0 },
    message: { type: String, default: "" },       // généré par l'IA
    emailSubject: { type: String, default: "" },  // objet de l'email (IA)
    painPoints: { type: [String], default: [] },  // problèmes repérés par l'IA (avis, concurrents...)
    customFit: Boolean,                           // correspond au critère libre de l'offre (IA)
    customFitReason: String,
    messageGeneratedAt: Date,
    // enum = le statut doit faire partie de la liste LEAD_STATUS
    status: { type: String, enum: LEAD_STATUS, default: "toContact" },
    // false = verrouillé : nom, adresse, contacts et message cachés tant qu'il n'est pas débloqué
    // (pas de valeur par défaut : les anciens prospects, sans ce champ, restent visibles)
    unlocked: Boolean,
    unlockedAt: Date,
    contactedAt: Date,                                     // premier contact
    contactedVia: { type: String, enum: CHANNELS },        // canal du premier contact
    lastContactAt: Date,                                   // dernier contact (premier message ou relance)
    followUpAt: Date,                                      // date de la prochaine relance (J+3 puis J+7)
    followUpCount: { type: Number, min: 0, default: 0 },   // relances déjà envoyées (max 2)
    repliedAt: Date,                                       // le commerce a répondu
    clientAt: Date,                                        // devenu client
    dealValue: { type: Number, min: 0 },                   // montant payé par le client
    dealHistory: [{ value: Number, at: Date, _id: false }], // chaque changement de montant, avec sa date
    // assistant de réponse (Premium) : la conversation avec le prospect
    // replies = la liste des messages échangés avec le commerce
    replies: [
      {
        from: { type: String, enum: ["prospect", "me"] },
        text: String,
        label: String, // pour les réponses du prospect : interested, question, meeting, notInterested, stop
        at: Date,
        _id: false,
      },
    ],
    replyLabel: { type: String, enum: ["interested", "question", "meeting", "notInterested", "stop"] }, // dernière réponse
    suggestedReply: { type: String, default: "" }, // réponse écrite par AIDY, à envoyer
    lastReplyAt: Date,                             // dernière réponse du prospect
    waitingForMe: { type: Boolean, default: false }, // le prospect attend une réponse
    notes: { type: String, default: "" },
    badPhoneAt: Date,      // l'utilisateur a signalé que le numéro ne marche pas (numéro caché pour lui)
    refundedAt: Date,      // crédit rendu pour ce commerce
  },
  // timestamps: true = createdAt et updatedAt ajoutés tout seuls
  { timestamps: true }
);

// un commerce ne peut apparaître qu'une fois par offre
leadSchema.index({ offerId: 1, businessId: 1 }, { unique: true });
// pour le plan du jour : relances à faire et contacts du jour
// index pour trouver vite les relances à faire
leadSchema.index({ userId: 1, status: 1, followUpAt: 1 });
// index pour compter vite les messages envoyés aujourd'hui
leadSchema.index({ userId: 1, lastContactAt: 1 });

// on crée le model "Lead" (collection « leads ») et on l'exporte
export default mongoose.model("Lead", leadSchema);
