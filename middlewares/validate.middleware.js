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

// validate(schema) = une fonction qui FABRIQUE un middleware pour un schéma précis (ex. validate(loginSchema))
// schema.parse vérifie req.body : si une règle n'est pas respectée, Zod lance une erreur,
// et Express l'envoie automatiquement à error.middleware.js, qui répond 400 avec le détail des champs faux
export const validate = (schema) => (req, res, next) => {
  // ?? {} = si le body est vide, on prend un objet vide
  req.body = schema.parse(req.body ?? {}); // parse garde seulement les champs prévus dans le schéma (un champ en plus, comme "role: admin", est supprimé)
  // les données sont bonnes : on passe au suivant
  next();
};
