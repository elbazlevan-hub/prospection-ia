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
// on importe les fonctions qui font le vrai travail (dans le controller)
import { register, login, logout, me, forgotPassword, resetPassword } from "../controllers/auth.controller.js";
// validate = le middleware qui vérifie les données avec Zod
import { validate } from "../middlewares/validate.middleware.js";
// auth = le middleware qui vérifie qu'on est connecté
import { auth } from "../middlewares/auth.middleware.js";
// les limiteurs = protection contre ceux qui essaient beaucoup de mots de passe
import { authLimiter, loginEmailLimiter } from "../middlewares/rateLimit.middleware.js";
// les règles (schémas Zod) de chaque formulaire
import { registerSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema } from "../validations/auth.schema.js";

// on crée le groupe d'adresses /api/auth
const router = Router();

// inscription : 1) limite d'essais 2) on vérifie les données 3) register crée le compte
router.post("/register", authLimiter, validate(registerSchema), register);
// connexion : limite par connexion internet + limite par email, puis on vérifie les données, puis login
router.post("/login", authLimiter, loginEmailLimiter, validate(loginSchema), login);
// déconnexion : supprime le cookie
router.post("/logout", logout);
// « qui suis-je ? » : il faut être connecté (auth), puis me renvoie l'utilisateur
router.get("/me", auth, me); // protégée
// mot de passe oublié : envoie un lien par email
router.post("/forgot-password", authLimiter, validate(forgotPasswordSchema), forgotPassword); // lien par email
// choisir un nouveau mot de passe avec le lien reçu
router.post("/reset-password", authLimiter, validate(resetPasswordSchema), resetPassword);     // nouveau mot de passe

// on exporte pour que routes/index.js puisse l'utiliser
export default router;
