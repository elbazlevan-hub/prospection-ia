// ==========================================================================
// FICHIER : middlewares/validate.middleware.js
//
// À QUOI IL SERT : Vérifie les données envoyées (req.body) avec un schéma Zod avant d'arriver au controller.
//
// COMMENT ÇA MARCHE :
//   validate(schema) renvoie un middleware. schema.parse(...) vérifie et garde seulement les champs connus.
//   Si les données sont fausses, Zod lance une erreur -> error.middleware.js répond 400.
//
// UTILISÉ PAR : Les fichiers de routes, ex. validate(loginSchema).
//
// MOTS À CONNAÎTRE : fonction qui renvoie une fonction = « factory » ; parse = vérifier + nettoyer
// ==========================================================================

// vérifie req.body avec un schéma Zod ; si erreur -> le error middleware renvoie 400
// validate(schema) fabrique un middleware pour ce schéma précis
// si schema.parse trouve une erreur, il la lance : Express l'envoie à error.middleware.js (réponse 400)
// une fonction qui renvoie une fonction : validate(schema) renvoie le vrai middleware (req, res, next)
export const validate = (schema) => (req, res, next) => {
  // ?? {} = si le body est vide, on prend un objet vide
  req.body = schema.parse(req.body ?? {}); // garde seulement les champs connus du schéma
  // les données sont bonnes : on passe au suivant
  next();
};
