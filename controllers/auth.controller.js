// ==========================================================================
// FICHIER : controllers/auth.controller.js
//
// À QUOI IL SERT : La logique de connexion : inscription, connexion, déconnexion, « qui suis-je », mot de passe oublié.
//
// COMMENT ÇA MARCHE :
//   register : vérifie que l'email n'existe pas, chiffre le mot de passe (bcrypt.hash), crée l'utilisateur, le connecte.
//   login : cherche l'email, compare le mot de passe (bcrypt.compare), puis crée le token.
//   sendToken : crée le JWT (valable 1 jour) et le met dans un cookie httpOnly.
//   me : renvoie l'utilisateur connecté (React l'appelle au démarrage).
//
// UTILISÉ PAR : routes/auth.routes.js.
//
// MOTS À CONNAÎTRE : bcrypt = transforme le mot de passe en empreinte impossible à inverser ; httpOnly = le JavaScript du navigateur ne peut pas lire le cookie
// ==========================================================================

// crypto = outil de Node.js pour créer des codes aléatoires et des empreintes
import crypto from "node:crypto";
// bcrypt = la librairie qui chiffre (hache) les mots de passe
import bcrypt from "bcrypt";
// sendMail = notre fonction qui envoie des emails
import { sendMail } from "../lib/mailer.js";
// jwt = la librairie qui crée les tokens (badges de connexion)
import jwt from "jsonwebtoken";
// User = le modèle des utilisateurs dans MongoDB
import User from "../models/user.model.js";
// les outils anti-abus (essai gratuit)
import { emailKeyOf, ipHashOf, FREE_TRIALS_PER_IP, TRIAL_WINDOW_DAYS } from "../lib/antiAbuse.js";

// un jour en millisecondes : 24 h × 60 min × 60 s × 1000 ms
const ONE_DAY = 24 * 60 * 60 * 1000;

// les options du cookie qui contient le token de connexion
// isProd = vrai si le site est en ligne (production), faux si on travaille sur l'ordinateur
const isProd = process.env.NODE_ENV === "production";
// httpOnly: true = le JavaScript du navigateur ne peut PAS lire ce cookie (un script pirate ne peut pas voler le token) ; sameSite "lax" = le cookie n'est pas envoyé quand un AUTRE site fait une demande à notre place (protection CSRF)
// secure = le cookie part seulement en HTTPS (connexion chiffrée) quand le site est en ligne ; COOKIE_SAMESITE=none sert si le site et l'API sont sur 2 domaines différents
const cookieOptions = {
  httpOnly: true,
  sameSite: process.env.COOKIE_SAMESITE || "lax",
  secure: isProd || process.env.COOKIE_SAMESITE === "none", // https seulement en production
  // maxAge = le cookie dure 1 jour
  maxAge: ONE_DAY,
};

// sendToken : crée le token, le met dans un cookie, puis répond avec l'utilisateur
function sendToken(res, user, status, extra = {}) {
  // jwt.sign crée le token : il contient seulement l'id de l'utilisateur, signé avec le secret du .env
  const token = jwt.sign({ userId: user._id, tv: user.tokenVersion ?? 0 }, process.env.JWT_SECRET, { expiresIn: "1d", algorithm: "HS256" });
  // le token est rangé dans un cookie : le navigateur le renverra tout seul à chaque requête
  res.cookie("token", token, cookieOptions);
  // ...extra = on ajoute les infos en plus (ex. trialGiven) dans la réponse
  res.status(status).json({ user, ...extra }); // toJSON enlève passwordHash
}

// canGetFreeTrial = a-t-il droit aux 5 crédits offerts ? On refuse si la même boîte mail ou la même connexion internet a déjà eu l'essai (pour empêcher de créer plein de comptes gratuits)
async function canGetFreeTrial(emailKey, trialIpHash) {
  // exists = « est-ce qu'il y a déjà un compte avec cette boîte mail ? »
  const sameMailbox = await User.exists({ emailKey });
  if (sameMailbox) return false; // jean+2@gmail.com = même boîte que jean@gmail.com
  if (!trialIpHash) return true;  // en local : pas de limite par IP
  // la date d'il y a 30 jours
  const since = new Date(Date.now() - TRIAL_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  // on compte les essais gratuits donnés depuis cette connexion internet ($gte = depuis cette date)
  const trialsFromIp = await User.countDocuments({ trialIpHash, trialGiven: true, createdAt: { $gte: since } });
  // vrai si on n'a pas dépassé la limite (2 par connexion internet)
  return trialsFromIp < FREE_TRIALS_PER_IP;
}

// POST /api/auth/register  (body déjà validé par Zod)
export async function register(req, res) {
  // on récupère les champs envoyés par le formulaire (déjà vérifiés par Zod)
  const { name, email, password, language, country } = req.body;

  // await = on attend la réponse de MongoDB avant de continuer
  // on cherche si un compte utilise déjà cet email
  const exists = await User.findOne({ email: email.toLowerCase() });
  if (exists) {
    // 409 = « existe déjà » ; return arrête la fonction ici
    return res.status(409).json({ message: "Email already exists" });
  }

  // la vraie boîte mail (sans les +alias)
  const emailKey = emailKeyOf(email);
  // l'empreinte de l'adresse internet du visiteur
  const trialIpHash = ipHashOf(req);
  // a-t-il droit aux 5 crédits offerts ?
  const trialGiven = await canGetFreeTrial(emailKey, trialIpHash);

  // on ne garde JAMAIS le vrai mot de passe : seulement son empreinte (hash)
  const passwordHash = await bcrypt.hash(password, 10); // 10 = le « coût » du hachage : bcrypt fait 2^10 tours de calcul, assez lent pour gêner un pirate qui essaie des millions de mots de passe
  // User.create = enregistrer le nouvel utilisateur dans MongoDB
  const user = await User.create({
    name, email, passwordHash, language, country,
    emailKey, trialIpHash, trialGiven,
    // s'il n'a pas droit à l'essai gratuit : 0 crédit et pas de recherche gratuite (il peut quand même acheter un pack)
    ...(trialGiven ? {} : { credits: 0, freeSearchUsed: true }),
  });

  // 201 = « créé avec succès »
  sendToken(res, user, 201, { trialGiven }); // connecté directement après l'inscription
}

// POST /api/auth/login
export async function login(req, res) {
  // on récupère l'email et le mot de passe tapés
  const { email, password } = req.body;

  // on cherche l'utilisateur avec cet email
  const user = await User.findOne({ email: email.toLowerCase() });
  // même message si email ou mot de passe faux (on ne dit pas lequel)
  // bcrypt.compare : compare le mot de passe tapé avec l'empreinte enregistrée (vrai ou faux)
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    // 401 = « pas connecté » (identifiants faux)
    return res.status(401).json({ message: "Invalid email or password" });
  }

  // tout est bon : on crée le token et on connecte la personne (200 = OK)
  sendToken(res, user, 200);
}

// POST /api/auth/logout
export function logout(req, res) {
  // clearCookie = on supprime le cookie du token : la personne est déconnectée
  res.clearCookie("token", { ...cookieOptions, maxAge: undefined });
  res.status(200).json({ message: "Logged out" });
}

// GET /api/auth/me  (protégée) -> le React l'appelle au démarrage pour savoir qui est connecté
export async function me(req, res) {
  // on cherche l'utilisateur grâce à l'id mis par le middleware auth
  const user = await User.findById(req.userId);
  // 404 = introuvable (le compte a été supprimé)
  if (!user) return res.status(404).json({ message: "User not found" });
  res.status(200).json({ user });
}

// ---------- mot de passe oublié ----------
// le lien de mot de passe oublié marche 30 minutes
const RESET_MINUTES = 30;
// hashToken = transforme un code en empreinte (sha256) : on ne garde jamais le vrai code
const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
// appUrl = l'adresse du site React, pour écrire le lien dans l'email. CLIENT_URL peut contenir plusieurs adresses : pop() prend la dernière (celle du site en ligne)
const appUrl = () => (process.env.CLIENT_URL || "http://localhost:5173").split(",").pop().trim().replace(/\/$/, "");

// le texte de l'email, en 3 langues
const RESET_MAIL = {
  en: (link) => ({ subject: "Reset your AIDY password", text: `Hello,\n\nClick this link to choose a new password (valid ${RESET_MINUTES} minutes):\n${link}\n\nIf you didn't ask for it, just ignore this email.` }),
  fr: (link) => ({ subject: "Réinitialiser votre mot de passe AIDY", text: `Bonjour,\n\nCliquez sur ce lien pour choisir un nouveau mot de passe (valable ${RESET_MINUTES} minutes) :\n${link}\n\nSi vous n'avez rien demandé, ignorez simplement cet email.` }),
  es: (link) => ({ subject: "Restablece tu contraseña de AIDY", text: `Hola,\n\nHaz clic en este enlace para elegir una nueva contraseña (válido ${RESET_MINUTES} minutos):\n${link}\n\nSi no lo pediste, ignora este email.` }),
};

// POST /api/auth/forgot-password  { email }
// répond toujours la même chose : on ne dit jamais si l'email existe (sécurité)
export async function forgotPassword(req, res) {
  // on cherche le compte avec cet email
  const user = await User.findOne({ email: req.body.email.toLowerCase() });
  // on n'envoie pas plus d'un lien par minute pour le même compte (contre le spam d'emails)
  // recentlySent = vrai si un lien a été envoyé il y a moins d'une minute
  const recentlySent = user?.resetTokenExpires && user.resetTokenExpires.getTime() - RESET_MINUTES * 60_000 > Date.now() - 60_000;
  if (user && !recentlySent) {
    // un code aléatoire très long (impossible à deviner)
    const token = crypto.randomBytes(32).toString("hex"); // envoyé par email, jamais stocké en clair
    // on garde seulement l'empreinte du code
    user.resetTokenHash = hashToken(token);
    // le lien expire dans 30 minutes
    user.resetTokenExpires = new Date(Date.now() + RESET_MINUTES * 60_000);
    await user.save();
    // le lien envoyé par email
    const link = `${appUrl()}/reset-password?token=${token}`;
    // l'email dans la langue de l'utilisateur (anglais si on ne la connaît pas)
    const mail = (RESET_MAIL[user.language] || RESET_MAIL.en)(link);
    await sendMail({ to: user.email, subject: mail.subject, text: mail.text });
  }
  res.status(200).json({ message: "If an account exists for this email, a reset link has been sent" });
}

// POST /api/auth/reset-password  { token, password }
export async function resetPassword(req, res) {
  // on cherche le compte qui a ce code ET dont le lien n'a pas expiré ($gt = « plus grand que maintenant »)
  const user = await User.findOne({ resetTokenHash: hashToken(req.body.token), resetTokenExpires: { $gt: new Date() } });
  // 400 = le lien n'est pas valable
  if (!user) return res.status(400).json({ message: "This link is invalid or expired. Ask for a new one." });
  // on enregistre l'empreinte du nouveau mot de passe
  user.passwordHash = await bcrypt.hash(req.body.password, 10);
  // undefined = on efface le code : le lien ne marchera plus une 2e fois
  user.resetTokenHash = undefined;
  user.resetTokenExpires = undefined;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1; // tous les anciens tokens (autres appareils, token volé) ne marchent plus
  await user.save();
  sendToken(res, user, 200); // connecté directement avec le nouveau mot de passe
}
