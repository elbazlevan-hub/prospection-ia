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

import { ZodError } from "zod";

export function notFound(req, res) {
  res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl}` });
}

// middleware d'erreurs = 4 paramètres (err, req, res, next)
export function errorHandler(err, req, res, next) {
  // Zod -> 400 avec des erreurs lisibles
  if (err instanceof ZodError) {
    return res.status(400).json({
      message: "Validation error",
      errors: err.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    });
  }
  // JSON mal formé dans Postman
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ message: "Invalid JSON body" });
  }
  // validation Mongoose / ObjectId invalide
  if (err.name === "ValidationError" || err.name === "CastError") {
    return res.status(400).json({ message: err.message });
  }
  // valeur déjà existante (index unique : email, googlePlaceId...)
  if (err.code === 11000) {
    return res.status(409).json({ message: "Already exists", fields: Object.keys(err.keyValue || {}) });
  }

  // erreur avec un code choisi par nous (ex. Google Places)
  if (err.status) {
    return res.status(err.status).json({ message: err.message });
  }

  console.error(err); // pas de stack trace envoyée au client
  res.status(500).json({ message: "Internal server error" });
}
