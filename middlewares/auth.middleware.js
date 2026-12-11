// ==========================================================================
// FICHIER : middlewares/auth.middleware.js
//
// À QUOI IL SERT : Le gardien des routes privées : il vérifie que la personne est connectée.
//
// COMMENT ÇA MARCHE :
//   1. Lit le token dans le cookie (req.cookies.token).
//   2. Pas de token -> 401 « Not logged in ».
//   3. jwt.verify vérifie la signature avec JWT_SECRET (et seulement l'algorithme HS256).
//   4. Vérifie dans MongoDB que le compte existe et que le token n'a pas été annulé
//      (tokenVersion : un nouveau mot de passe déconnecte tous les appareils).
//   5. Si c'est bon : req.userId = l'id de l'utilisateur, puis next() pour passer au controller.
//   6. Token faux, expiré ou annulé -> 401.
//
// UTILISÉ PAR : Les fichiers de routes (router.use(auth) ou auth directement dans une route).
//
// MOTS À CONNAÎTRE : JWT = badge signé qui prouve qui est connecté ; next() = passer au suivant ; 401 = pas connecté
// ==========================================================================

import jwt from "jsonwebtoken";
import User from "../models/user.model.js";

// le token JWT est lu dans le cookie "token" (posé au login)
// req = la requête reçue, res = la réponse à envoyer, next = « passe au suivant »
export async function auth(req, res, next) {
  // ?. = « si req.cookies existe » (évite une erreur s'il n'y a pas de cookies)
  const token = req.cookies?.token;
  if (!token) {
    return res.status(401).json({ message: "Not logged in" });
  }

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] }); // une seule façon de signer acceptée
  } catch {
    // token faux, modifié ou expiré
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  // le compte existe encore, et le token n'a pas été annulé par un changement de mot de passe
  // (tokenVersion augmente à chaque nouveau mot de passe : les anciens tokens, même volés, ne marchent plus)
  const user = await User.findById(payload.userId).select("tokenVersion").lean();
  if (!user || (payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
    return res.status(401).json({ message: "Session expired. Please log in again." });
  }

  req.userId = payload.userId; // l'utilisateur connecté
  // tout est bon : on continue vers le controller
  next();
}
