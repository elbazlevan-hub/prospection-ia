// ==========================================================================
// FICHIER : lib/translator.js
//
// À QUOI IL SERT : Traduit les textes de l'app avec l'IA, par paquets, en gardant les traductions qui n'ont pas changé.
//
// UTILISÉ PAR : i18n.controller.js.
// ==========================================================================

import { askClaudeJson } from "./claude.js";

const CHUNK = 60; // textes par appel à l'IA (les appels partent en parallèle)

// { a: { b: "x" } } -> [["a.b", "x"]]
// clés interdites : elles permettraient de modifier tous les objets du serveur (« pollution de prototype »)
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function flatten(obj, prefix = "", out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(k)) continue; // on ignore les clés dangereuses
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.push([path, v]);
    else if (v && typeof v === "object") flatten(v, path, out);
  }
  return out;
}

function setPath(obj, path, value) {
  const keys = path.split(".");
  if (keys.some((k) => FORBIDDEN_KEYS.has(k))) return; // double sécurité
  let cur = obj;
  for (const k of keys.slice(0, -1)) {
    // seulement nos propres objets (jamais une propriété héritée comme toString)
    if (!Object.hasOwn(cur, k) || typeof cur[k] !== "object" || cur[k] === null) cur[k] = {};
    cur = cur[k];
  }
  cur[keys.at(-1)] = value;
}

const SYSTEM = `You translate the texts of a web app (AIDY, an AI that finds clients for freelancers and small companies) from English into the requested language.
Rules:
- Natural, short, friendly wording, like a modern app. Use the formal "you" where the language has one.
- Keep EXACTLY as they are: words in {curly braces} (they are variables), emojis, "AIDY", "WhatsApp", "Instagram", "Google", "Excel", "Wolt", "Uber Eats", URLs, and "|" separators.
- Keep the same punctuation style (quotes, colons) adapted to the language.
Give your answer with the save_translation tool: one property per text, same ids.`;

const getPath = (obj, path) => path.split(".").reduce((o, k) => o?.[k], obj);

// traduit le dictionnaire anglais dans une langue ; un texte non traduit reste en anglais.
// previous = { source, dict } d'une ancienne traduction : les textes qui n'ont pas changé sont repris tels quels,
// donc seuls les textes nouveaux ou modifiés sont envoyés à l'IA (quelques secondes au lieu de 30)
export async function translateDict(source, languageName, previous) {
  const reused = [];
  const entries = [];
  for (const [path, text] of flatten(source)) {
    const old = previous?.source && getPath(previous.source, path) === text ? getPath(previous.dict, path) : undefined;
    if (typeof old === "string") reused.push([path, old]);
    else entries.push([path, text]);
  }
  const chunks = [];
  for (let i = 0; i < entries.length; i += CHUNK) chunks.push(entries.slice(i, i + CHUNK));

  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const texts = Object.fromEntries(chunk.map(([, text], i) => [`t${i}`, text]));
      const schema = {
        type: "object",
        properties: Object.fromEntries(Object.keys(texts).map((id) => [id, { type: "string" }])),
        required: Object.keys(texts),
      };
      try {
        const out = await askClaudeJson({
          system: SYSTEM,
          prompt: `Language: ${languageName}\nTexts (JSON):\n${JSON.stringify(texts)}`,
          maxTokens: 4000,
          name: "save_translation",
          description: "Save the translated texts",
          schema,
        });
        return chunk.map(([path, text], i) => [path, typeof out[`t${i}`] === "string" && out[`t${i}`].trim() ? out[`t${i}`] : text]);
      } catch (err) {
        console.error("translation chunk failed:", err.message);
        return chunk; // on garde l'anglais pour ce morceau
      }
    })
  );

  const dict = {};
  for (const [path, text] of [...reused, ...results.flat()]) setPath(dict, path, text);
  return { dict, translated: entries.length, reused: reused.length };
}
