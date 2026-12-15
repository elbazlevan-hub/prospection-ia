// ==========================================================================
// FICHIER : models/user.model.js
//
// À QUOI IL SERT : La forme d'un utilisateur dans MongoDB (collection « users ») + des petites fonctions sur les crédits.
//
// COMMENT ÇA MARCHE :
//   Champs importants : email (unique), passwordHash (jamais le vrai mot de passe), role (user/admin),
//   plan (free/job/paid/premium), credits, jobCredits, sellerProfile (fiche infos).
//   toJSON : avant d'envoyer un utilisateur au client, on supprime passwordHash et les champs secrets.
//   creditsFor = combien de crédits il peut utiliser pour une offre ; takeCredits / giveBackCredits = retirer / rendre des crédits sans bug, même si plusieurs demandes arrivent en même temps.
//
// UTILISÉ PAR : auth.controller.js, et presque tous les controllers (User.findById(req.userId)).
//
// MOTS À CONNAÎTRE : Schema = la forme des documents ; model = l'objet pour lire/écrire dans la collection ; timestamps = createdAt + updatedAt
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";

// un Schema décrit chaque champ : son type, s'il est obligatoire (required), sa valeur par défaut (default)...
const userSchema = new mongoose.Schema(
  {
    // le nom : texte obligatoire, sans espaces au début et à la fin
    name: { type: String, required: true, trim: true },
    // l'email : obligatoire, unique (jamais 2 comptes avec le même email), toujours en minuscules
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // l'empreinte du mot de passe (jamais le vrai mot de passe)
    passwordHash: { type: String, required: true },
    // enum = seulement "user" ou "admin" ; "user" par défaut
    role: { type: String, enum: ["user", "admin"], default: "user" },
    language: { type: String, default: "en", lowercase: true },  // langue de l'interface
    country: { type: String, uppercase: true },                  // code ISO : US, FR, GB...
    // essai gratuit puis packs payants (paiement unique)
    plan: { type: String, enum: ["free", "job", "paid", "premium"], default: "free" }, // job = seulement le Pack Emploi ; premium = assistant de réponse AIDY
    // crédits du Pack Emploi : utilisables SEULEMENT pour une recherche d'emploi (jamais pour vendre)
    jobCredits: { type: Number, min: 0, default: 0 },
    // min: 0 = jamais moins de 0 ; default: 5 = 5 crédits offerts à l'inscription
    credits: { type: Number, min: 0, default: 5 },              // prospects qu'il peut encore débloquer (5 offerts)
    tokenVersion: { type: Number, default: 0 }, // +1 à chaque nouveau mot de passe : déconnecte tous les appareils
    freeSearchUsed: { type: Boolean, default: false },           // essai gratuit : 1 seule recherche
    // anti-abus : un essai gratuit par boîte mail et 2 max par connexion internet (voir lib/antiAbuse.js)
    trialGiven: { type: Boolean, default: true },                // false = compte créé sans les 5 crédits offerts
    emailKey: { type: String, index: true },                     // la vraie boîte mail (sans les +alias)
    trialIpHash: { type: String, index: true },                  // IP hachée à l'inscription (jamais en clair)
    // mot de passe oublié : seulement l'empreinte du lien est gardée, valable 30 minutes
    resetTokenHash: { type: String, index: true },
    resetTokenExpires: Date,
    // fiche infos du vendeur : AIDY s'en sert pour répondre aux prospects (sans rien inventer)
    sellerProfile: {
      signature: { type: String, trim: true },     // nom affiché en bas des messages (ex. "Nyxela")
      // comment le vendeur préfère continuer avec le commerce : par message, par appel, ou les deux
      contactPreference: { type: String, enum: ["message", "call", "either"], default: "message" },
      priceInfo: { type: String, trim: true },     // ex. "Site vitrine 900 €, avec réservation 1 200 €"
      deliveryTime: { type: String, trim: true },  // ex. "7 jours"
      portfolioUrl: { type: String, trim: true },  // exemples de réalisations
      bookingUrl: { type: String, trim: true },    // lien pour prendre rendez-vous (Calendly...)
      guarantees: { type: String, trim: true },    // ex. "Satisfait ou remboursé 14 jours"
      faq: { type: String, trim: true },           // autres infos utiles (paiement, maintenance...)
    },
  },
  { timestamps: true } // createdAt + updatedAt
);

// ne jamais renvoyer passwordHash au client
// toJSON = ce qui se passe quand on transforme un utilisateur en JSON pour l'envoyer au navigateur
userSchema.set("toJSON", {
  // ret = l'objet qui va être envoyé ; delete = on enlève un champ secret
  transform: (doc, ret) => {
    delete ret.passwordHash;
    delete ret.__v;
    delete ret.trialIpHash;
    delete ret.emailKey;
    delete ret.resetTokenHash;
    delete ret.resetTokenExpires;
    delete ret.tokenVersion;
    return ret;
  },
});

// le nom qui signe les messages : la signature de la fiche infos, sinon le nom du compte
// ?. = « si ça existe » ; || = « sinon »
export function senderNameOf(user) {
  return user?.sellerProfile?.signature || user?.name || "";
}

// une offre de recherche d'emploi (modèle « Je cherche un emploi »)
// => = fonction fléchée (une petite fonction écrite en une ligne)
export const isJobOffer = (offer) => offer?.serviceType === "job";

// crédits utilisables pour cette offre : emploi = crédits emploi + crédits normaux ; vente = crédits normaux seulement
export function creditsFor(user, offer) {
  // un admin a des crédits illimités (Infinity = l'infini)
  if (user.role === "admin") return Infinity;
  // condition ? A : B = « si la condition est vraie, A, sinon B »
  return isJobOffer(offer) ? (user.jobCredits || 0) + user.credits : user.credits;
}

// spendCredits = ANCIENNE façon de dépenser des crédits, qui n'est plus utilisée (remplacée par takeCredits plus bas, qui est sûre)
export function spendCredits(user, offer, n) {
  if (user.role === "admin") return;
  let left = n;
  if (isJobOffer(offer)) {
    const fromJob = Math.min(left, user.jobCredits || 0);
    user.jobCredits = (user.jobCredits || 0) - fromJob;
    left -= fromJob;
  }
  user.credits -= left;
}

// SÉCURITÉ : retirer et rendre des crédits se fait en UNE seule opération MongoDB ($inc avec condition).
// Comme ça, 20 demandes envoyées en même temps ne peuvent pas dépenser 20 fois le même crédit.

// retire jusqu'à n crédits pour cette offre (emploi : les crédits emploi d'abord) ; renvoie le nombre vraiment retiré
export async function takeCredits(user, offer, n) {
  // un admin ne paie pas
  if (user.role === "admin") return n;
  // on récupère le model User (pour lire et écrire dans la base)
  const UserModel = mongoose.model("User");
  // on essaie jusqu'à 5 fois : si un autre clic a dépensé des crédits au même moment, la condition échoue et on recommence avec les bons chiffres
  for (let tries = 0; tries < 5; tries++) {
    // on relit les crédits actuels dans la base
    const fresh = await UserModel.findById(user._id).select("credits jobCredits").lean();
    // job = les crédits emploi utilisables (seulement pour une offre emploi) ; Math.max(..., 0) = jamais négatif
    const job = isJobOffer(offer) ? Math.max(fresh?.jobCredits || 0, 0) : 0;
    // normal = les crédits normaux
    const normal = Math.max(fresh?.credits || 0, 0);
    // on ne peut pas prendre plus que ce qu'il a
    const take = Math.min(n, job + normal);
    if (take <= 0) return 0;
    // on prend d'abord dans les crédits emploi, puis le reste dans les crédits normaux
    const fromJob = Math.min(take, job);
    const fromNormal = take - fromJob;
    // findOneAndUpdate = chercher ET modifier en UNE seule opération. La condition $gte (« plus grand ou égal ») fait que MongoDB ne retire les crédits QUE s'il en reste assez : impossible de passer sous 0
    const updated = await UserModel.findOneAndUpdate(
      { _id: user._id, credits: { $gte: fromNormal }, ...(fromJob > 0 && { jobCredits: { $gte: fromJob } }) },
      // $inc = ajouter un nombre ; ici on ajoute un nombre négatif, donc on retire
      { $inc: { credits: -fromNormal, jobCredits: -fromJob } },
      // returnDocument: "after" = renvoie l'utilisateur APRÈS la modification
      { returnDocument: "after" }
    );
    if (updated) {
      user.credits = updated.credits; // on met à jour l'objet en mémoire (sans le réenregistrer)
      user.jobCredits = updated.jobCredits;
      return take;
    }
    // quelqu'un a dépensé des crédits juste avant : on relit et on réessaie
  }
  return 0;
}

// rend n crédits là d'où ils viennent (crédits emploi pour une offre emploi, sinon crédits normaux)
export async function giveBackCredits(user, offer, n = 1) {
  // rien à rendre pour un admin ou si n vaut 0
  if (user.role === "admin" || n <= 0) return;
  // on choisit le bon champ : crédits emploi ou crédits normaux
  const field = isJobOffer(offer) ? "jobCredits" : "credits";
  // [field] = on utilise le texte de la variable comme nom du champ
  const updated = await mongoose.model("User").findByIdAndUpdate(user._id, { $inc: { [field]: n } }, { returnDocument: "after" });
  if (updated) {
    user.credits = updated.credits;
    user.jobCredits = updated.jobCredits;
  }
}

// vrai si l'utilisateur a le pack Premium (ou est admin)
export const isPremium = (user) => user?.plan === "premium" || user?.role === "admin";

// le model "User" lit et écrit dans la collection « users » (Mongoose met au pluriel et en minuscules)
export default mongoose.model("User", userSchema);
