// ==========================================================================
// FICHIER : controllers/i18n.controller.js
//
// À QUOI IL SERT : Renvoie l'app traduite dans une langue : depuis la base si elle existe, sinon l'IA traduit ce qui a changé.
//
// UTILISÉ PAR : routes/i18n.routes.js et scripts/pretranslate.js.
// ==========================================================================

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Translation from "../models/translation.model.js";
import { translateDict } from "../lib/translator.js";

const MAX_SOURCE = 80_000; // taille max des textes envoyés (en caractères)

export const hashOfSource = (source) => crypto.createHash("sha256").update(JSON.stringify(source)).digest("hex").slice(0, 16);

// nom anglais d'une langue, ou null si le code n'est pas une vraie langue
export function languageName(code) {
  try {
    const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code);
    return name && name.toLowerCase() !== code.toLowerCase() ? name : null;
  } catch {
    return null;
  }
}

// SÉCURITÉ : le serveur ne traduit JAMAIS des textes envoyés par le navigateur
// (sinon un utilisateur pourrait faire écrire de fausses traductions vues par tout le monde,
// ou faire exploser la facture de l'IA). Les vrais textes anglais sont lus sur le serveur :
// le fichier client/src/i18n/en.js (ou le chemin EN_SOURCE_FILE du .env).
let trustedSource; // gardé en mémoire après la 1re lecture
async function loadTrustedSource() {
  if (trustedSource !== undefined) return trustedSource;
  const file = path.resolve(process.env.EN_SOURCE_FILE || "../client/src/i18n/en.js");
  trustedSource = fs.existsSync(file) ? (await import(pathToFileURL(file).href)).default : null;
  return trustedSource;
}

// POST /api/i18n/:lang  { source: { ...textes anglais de l'app } }
// renvoie l'app traduite dans cette langue (traduite par l'IA la 1re fois, puis gardée en base)
export async function getTranslation(req, res) {
  const lang = String(req.params.lang);
  const name = /^[a-z]{2,3}(-[A-Z]{2})?$/.test(lang) ? languageName(lang) : null;
  if (!name || ["en", "fr"].includes(lang)) return res.status(400).json({ message: "Unknown language" });

  const source = req.body?.source;
  const raw = JSON.stringify(source || "");
  if (!source || typeof source !== "object" || raw.length > MAX_SOURCE) return res.status(400).json({ message: "Invalid source texts" });

  // 1) traduction déjà prête pour exactement ces textes : on la renvoie (lecture seule, sans IA)
  const cached = await Translation.findOne({ lang, hash: hashOfSource(source) });
  if (cached) return res.status(200).json({ lang, hash: cached.hash, dict: cached.dict });

  // 2) sinon, on traduit les VRAIS textes du serveur, jamais ceux envoyés par le navigateur
  const trusted = await loadTrustedSource();
  if (!trusted) {
    // serveur sans les textes anglais (ex. en ligne) : lancer scripts/pretranslate.js après chaque mise à jour
    return res.status(404).json({ message: "This language is not available yet" });
  }
  const { dict, created } = await translationFor(lang, name, trusted);
  res.status(created ? 201 : 200).json({ lang, hash: hashOfSource(trusted), dict });
}

// la traduction d'une langue pour ces textes anglais : en base si elle existe,
// sinon l'IA traduit seulement ce qui a changé depuis la dernière traduction de cette langue
export async function translationFor(lang, name, source) {
  const hash = hashOfSource(source);
  const cached = await Translation.findOne({ lang, hash });
  if (cached) return { dict: cached.dict, created: false, translated: 0 };

  const previous = await Translation.findOne({ lang, source: { $exists: true } }).sort({ updatedAt: -1 });
  const { dict, translated, reused } = await translateDict(source, name, previous);
  await Translation.updateOne({ lang, hash }, { $set: { dict, source } }, { upsert: true });
  await Translation.deleteMany({ lang, hash: { $ne: hash } }); // les anciennes versions ne servent plus
  return { dict, created: true, translated, reused };
}
