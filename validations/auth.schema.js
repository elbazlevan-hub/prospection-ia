// ==========================================================================
// FICHIER : validations/auth.schema.js
//
// À QUOI IL SERT : Les règles (schémas Zod) des formulaires de connexion : email valide, mot de passe solide, etc.
//
// COMMENT ÇA MARCHE :
//   Mot de passe : 8 caractères minimum, au moins un chiffre et un caractère spécial.
//   Les emails jetables (boîtes temporaires) sont refusés à l'inscription.
//
// UTILISÉ PAR : routes/auth.routes.js via validate(...).
//
// MOTS À CONNAÎTRE : Zod = librairie qui vérifie la forme des données ; z.object({...}) = un objet avec ces champs
// ==========================================================================

// z = la librairie Zod, qui vérifie la forme des données
import { z } from "zod";
// isDisposableEmail = notre fonction qui reconnaît les emails jetables (temporaires)
import { isDisposableEmail } from "../lib/antiAbuse.js";

// règles du formulaire d'inscription : z.object = un objet avec ces champs
export const registerSchema = z.object({
  // le nom : du texte, sans espaces au début et à la fin (trim), 2 lettres minimum
  name: z.string().trim().min(2, "name must be at least 2 characters"),
  // l'email : du texte, au format email, et pas un email jetable
  email: z
    .string()
    .trim()
    .email("invalid email")
    // refine = une règle en plus, écrite par nous
    .refine((email) => !isDisposableEmail(email), "disposable email addresses are not accepted"),
  // le mot de passe : 8 caractères minimum, au moins 1 chiffre et 1 caractère spécial
  password: z
    .string()
    .min(8, "password must be at least 8 characters")
    // regex = un motif : [0-9] veut dire « un chiffre »
    .regex(/[0-9]/, "password must contain a number")
    // [^A-Za-z0-9] veut dire « un caractère qui n'est ni une lettre ni un chiffre »
    .regex(/[^A-Za-z0-9]/, "password must contain a special character"),
  // optional() = ce champ n'est pas obligatoire
  language: z.string().trim().length(2, "language = 2 letters (en, fr, es...)").optional(),
  country: z.string().trim().length(2, "country = ISO code (US, FR, GB...)").optional(),
});

// règles du formulaire de connexion
export const loginSchema = z.object({
  email: z.string().trim().email("invalid email"),
  password: z.string().min(1, "password is required"),
});

// mot de passe oublié : on demande un lien par email
export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("invalid email"),
});

// nouveau mot de passe avec le lien reçu par email
export const resetPasswordSchema = z.object({
  // le token du lien reçu par email (au moins 20 caractères)
  token: z.string().trim().min(20, "invalid link"),
  password: z
    .string()
    .min(8, "password must be at least 8 characters")
    .regex(/[0-9]/, "password must contain a number")
    .regex(/[^A-Za-z0-9]/, "password must contain a special character"),
});
