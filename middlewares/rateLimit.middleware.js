// ==========================================================================
// FICHIER : middlewares/rateLimit.middleware.js
//
// À QUOI IL SERT : La protection contre le brute force : 10 essais maximum en 15 minutes sur la connexion et l'inscription.
//
// COMMENT ÇA MARCHE :
//   Après 10 essais, le serveur répond 429 « Too many attempts ».
//
// UTILISÉ PAR : routes/auth.routes.js.
//
// MOTS À CONNAÎTRE : brute force = essayer des milliers de mots de passe ; 429 = trop de requêtes
// ==========================================================================

import { rateLimit } from "express-rate-limit";

// connexion / inscription / mot de passe oublié : 10 essais max par quart d'heure et par connexion internet
// (empêche un robot d'essayer des milliers de mots de passe)
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many attempts. Try again in 15 minutes." },
});

// connexion : 5 mots de passe faux maximum par quart d'heure POUR UN MÊME EMAIL
// (même si le pirate change de connexion internet). Les connexions réussies ne comptent pas.
export const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => "login:" + String(req.body?.email || "").trim().toLowerCase(),
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many attempts. Try again in 15 minutes." },
});

// IA : 60 appels par heure et par utilisateur (protège la facture de l'API Claude)
// à placer APRÈS le middleware auth (il a besoin de req.userId)
export const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => "ai:" + req.userId,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many AI requests. Try again in a few minutes." },
});

// recherches Google et analyses de sites : 20 par heure et par utilisateur (protège le quota Google)
export const searchLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => "search:" + req.userId,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many searches. Try again later." },
});
