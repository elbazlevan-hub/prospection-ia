// ==========================================================================
// FICHIER : middlewares/error.middleware.js
//
// À QUOI IL SERT : La gestion centrale des erreurs : toutes les erreurs du serveur arrivent ici.
//
// COMMENT ÇA MARCHE :
//   notFound : aucune route ne correspond -> 404.
//   errorHandler a 4 paramètres (err, req, res, next) : c'est comme ça qu'Express sait que c'est le middleware d'erreurs.
//   Il choisit le bon code : 400 (données fausses), 409 (existe déjà), 500 (erreur serveur).
//   On n'envoie jamais le détail technique (stack trace) au client : seulement un message simple.
//
// UTILISÉ PAR : app.js (en dernier, après toutes les routes).
//
// MOTS À CONNAÎTRE : Express 5 envoie tout seul ici les erreurs des fonctions async
// ==========================================================================

// ZodError = le type d'erreur que lance Zod quand les données sont fausses
import { ZodError } from "zod";

// notFound : appelé quand aucune adresse ne correspond à la demande
export function notFound(req, res) {
  // 404 = « introuvable » ; on dit quelle adresse n'existe pas
  res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
}

// middleware d'erreurs = 4 paramètres (err, req, res, next)
// err = l'erreur arrivée n'importe où dans le serveur
export function errorHandler(err, req, res, next) {
  // Zod -> 400 avec des erreurs lisibles
  // instanceof = « est-ce que cette erreur vient de Zod ? »
  if (err instanceof ZodError) {
    return res.status(400).json({
      message: "Validation error",
      // pour chaque erreur : le nom du champ et le message (ex. email : email invalide)
      errors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    });
  }
  // le body envoyé n'est pas du JSON valide (par exemple une virgule en trop dans Postman) -> 400
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON body" });
  }
  // ValidationError = une règle du modèle Mongoose n'est pas respectée ; CastError = un id au mauvais format -> 400
  if (err.name === "ValidationError" || err.name === "CastError") {
    return res.status(400).json({ message: err.message });
  }
  // 11000 = le code d'erreur de MongoDB quand on crée quelque chose qui existe déjà (ex. un email déjà inscrit, car l'email est « unique »)
  if (err.code === 11000) {
    // 409 = « conflit, ça existe déjà »
    return res.status(409).json({ message: "Already exists", fields: Object.keys(err.keyValue || {}) });
  }

  // certaines de nos erreurs ont déjà un code choisi par nous (ex. 402 = il faut payer, 502 = Google ne répond pas) : on le garde
  if (err.status) {
    return res.status(err.status).json({ message: err.message });
  }

  // toute autre erreur = un bug imprévu : on l'affiche dans le terminal pour nous (pour pouvoir la corriger)
  console.error(err); // le détail technique reste dans le terminal, il n'est jamais envoyé au visiteur (sécurité)
  // 500 = « erreur du serveur » ; on ne donne aucun détail technique au visiteur
  res.status(500).json({ message: "Internal server error" });
}
