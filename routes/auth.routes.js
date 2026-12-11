// ==========================================================================
// FICHIER : routes/auth.routes.js
//
// À QUOI IL SERT : Les adresses de connexion : inscription, connexion, déconnexion, « qui suis-je ? », mot de passe oublié.
//
// COMMENT ÇA MARCHE :
//   Chaque ligne = méthode HTTP + adresse + middlewares + controller.
//   Ex. router.post("/login", authLimiter, validate(loginSchema), login) :
//      1) authLimiter compte les essais (anti brute force), 2) validate vérifie les données avec Zod,
//      3) login (dans auth.controller.js) fait le vrai travail.
//
// UTILISÉ PAR : routes/index.js (/api/auth).
//
// MOTS À CONNAÎTRE : POST = envoyer des données ; GET = lire ; le middleware « auth » protège /me (il faut être connecté)
// ==========================================================================

import { Router } from "express";
import { register, login, logout, me, forgotPassword, resetPassword } from "../controllers/auth.controller.js";
import { validate } from "../middlewares/validate.middleware.js";
import { auth } from "../middlewares/auth.middleware.js";
import { authLimiter, loginEmailLimiter } from "../middlewares/rateLimit.middleware.js";
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from "../validations/auth.schema.js";

const router = Router();

router.post("/register", authLimiter, validate(registerSchema), register);
router.post("/login", authLimiter, loginEmailLimiter, validate(loginSchema), login);
router.post("/logout", logout);
router.get("/me", auth, me); // protégée
router.post("/forgot-password", authLimiter, validate(forgotPasswordSchema), forgotPassword); // lien par email
router.post("/reset-password", authLimiter, validate(resetPasswordSchema), resetPassword);     // nouveau mot de passe

export default router;
