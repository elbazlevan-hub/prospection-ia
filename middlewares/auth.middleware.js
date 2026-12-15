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

// jwt = la librairie qui crée et vérifie les tokens (badges de connexion)
import jwt from "jsonwebtoken";
// User = le modèle des utilisateurs (pour lire la base de données)
import User from "../models/user.model.js";

// auth = le middleware qui protège les routes privées ; le token JWT est lu dans le cookie "token" (posé au moment du login)
// req = la requête reçue, res = la réponse à envoyer, next = « passe au suivant »
export async function auth(req, res, next) {
  // ?. = « si req.cookies existe » (évite une erreur s'il n'y a pas de cookies)
  const token = req.cookies?.token;
  // pas de token = la personne n'est pas connectée
  if (!token) {
    // 401 = « tu n'es pas connecté », et return arrête la fonction ici
    return res.status(401).json({ message: "Not logged in" });
  }

  // payload = ce qu'il y a dans le token (l'id de l'utilisateur)
  let payload;
  // try / catch = on essaie, et si ça plante on va dans catch au lieu de faire planter le serveur
  try {
    // jwt.verify vérifie que le token a bien été signé avec NOTRE secret (JWT_SECRET du .env)
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] }); // une seule façon de signer acceptée
  } catch {
    // token faux, modifié ou expiré
    return res.status(401).json({ message: "Invalid or expired token" });
  }

  // on vérifie dans MongoDB que le compte existe encore et que le token n'a pas été annulé
  // tokenVersion augmente à chaque changement de mot de passe : les anciens tokens (même volés) ne marchent plus
  // on cherche l'utilisateur dans MongoDB (seulement le champ tokenVersion, c'est plus rapide)
  const user = await User.findById(payload.userId).select("tokenVersion").lean();
  // !user = le compte n'existe plus ; tv différent = le mot de passe a changé depuis ce token
  if (!user || (payload.tv ?? 0) !== (user.tokenVersion ?? 0)) {
    return res.status(401).json({ message: "Session expired. Please log in again." });
  }

  // on garde l'id de l'utilisateur dans req : le controller pourra l'utiliser (req.userId)
  req.userId = payload.userId; // l'utilisateur connecté
  // tout est bon : on continue vers le controller
  next();
}
