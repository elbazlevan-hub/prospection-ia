// ==========================================================================
// FICHIER : lib/translator.js
//
// À QUOI IL SERT : Traduit les textes de l'app avec l'IA, par paquets, en gardant les traductions qui n'ont pas changé.
//
// UTILISÉ PAR : i18n.controller.js.
// ==========================================================================

// askClaudeJson = demander à l'IA une réponse rangée (un objet)
import { askClaudeJson } from "./claude.js";

const CHUNK = 60; // textes par appel à l'IA (les appels partent en parallèle)

// flatten transforme un objet imbriqué en liste de [chemin, texte] : { a: { b: "x" } } -> [["a.b", "x"]]
// SÉCURITÉ : ces 3 noms de clés sont interdits. En JavaScript, écrire dans "__proto__" modifie le modèle de TOUS les objets du serveur (« pollution de prototype ») : un pirate pourrait changer le comportement de tout le serveur
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// flatten = « aplatir » : transforme un objet imbriqué en liste [chemin, texte]
function flatten(obj, prefix = "", out = []) {
  // pour chaque clé k et valeur v de l'objet
  for (const [k, v] of Object.entries(obj)) {
    if (FORBIDDEN_KEYS.has(k)) continue; // on ignore les clés dangereuses
    // le chemin complet, ex. "nav.home"
    const path = prefix ? `${prefix}.${k}` : k;
    // c'est un texte : on l'ajoute à la liste
    if (typeof v === "string") out.push([path, v]);
    // c'est un objet : on descend dedans (la fonction s'appelle elle-même)
    else if (v && typeof v === "object") flatten(v, path, out);
  }
  return out;
}

// setPath = range un texte dans un objet à partir de son chemin ("nav.home" -> obj.nav.home)
function setPath(obj, path, value) {
  // split(".") = on découpe le chemin aux points
  const keys = path.split(".");
  if (keys.some((k) => FORBIDDEN_KEYS.has(k))) return; // double sécurité
  // cur = l'objet où on se trouve
  let cur = obj;
  // on descend jusqu'à l'avant-dernière clé
  for (const k of keys.slice(0, -1)) {
    // seulement nos propres objets (jamais une propriété héritée comme toString)
    if (!Object.hasOwn(cur, k) || typeof cur[k] !== "object" || cur[k] === null) cur[k] = {};
    // on descend d'un niveau
    cur = cur[k];
  }
  // at(-1) = la dernière clé : on y range le texte
  cur[keys.at(-1)] = value;
}

// SYSTEM = les consignes pour l'IA traductrice
const SYSTEM = `You translate the texts of a web app (AIDY, an AI that finds clients for freelancers and small companies) from English into the requested language.
Rules:
- Natural, short, friendly wording, like a modern app. Use the formal "you" where the language has one.
- Keep EXACTLY as they are: words in {curly braces} (they are variables), emojis, "AIDY", "WhatsApp", "Instagram", "Google", "Excel", "Wolt", "Uber Eats", URLs, and "|" separators.
- Keep the same punctuation style (quotes, colons) adapted to the language.
Give your answer with the save_translation tool: one property per text, same ids.`;

// getPath = lit un texte à partir de son chemin (l'inverse de setPath)
const getPath = (obj, path) => path.split(".").reduce((o, k) => o?.[k], obj);

// traduit le dictionnaire anglais dans une langue ; un texte non traduit reste en anglais.
// previous = { source, dict } d'une ancienne traduction : les textes qui n'ont pas changé sont repris tels quels,
// donc seuls les textes nouveaux ou modifiés sont envoyés à l'IA (quelques secondes au lieu de 30)
export async function translateDict(source, languageName, previous) {
  // reused = les traductions réutilisées
  const reused = [];
  // entries = les textes à traduire
  const entries = [];
  // pour chaque texte anglais
  for (const [path, text] of flatten(source)) {
    // si le texte anglais n'a pas changé depuis la dernière fois, on reprend l'ancienne traduction
    const old = previous?.source && getPath(previous.source, path) === text ? getPath(previous.dict, path) : undefined;
    if (typeof old === "string") reused.push([path, old]);
    else entries.push([path, text]);
  }
  // chunks = les paquets de 60 textes
  const chunks = [];
  // on découpe la liste en paquets de 60
  for (let i = 0; i < entries.length; i += CHUNK) chunks.push(entries.slice(i, i + CHUNK));

  // Promise.all = on envoie tous les paquets à l'IA en même temps
  const results = await Promise.all(
    chunks.map(async (chunk) => {
      // on donne à chaque texte un id simple : t0, t1, t2...
      const texts = Object.fromEntries(chunk.map(([, text], i) => [`t${i}`, text]));
      // le formulaire : un champ texte par id
      const schema = {
        type: "object",
        properties: Object.fromEntries(Object.keys(texts).map((id) => [id, { type: "string" }])),
        required: Object.keys(texts),
      };
      try {
        // try : si l'IA échoue, on passe au catch
        const out = await askClaudeJson({
          system: SYSTEM,
          prompt: `Language: ${languageName}\nTexts (JSON):\n${JSON.stringify(texts)}`,
          maxTokens: 4000,
          name: "save_translation",
          description: "Save the translated texts",
          schema,
        });
        // on reprend chaque traduction (ou l'anglais si elle est vide)
        return chunk.map(([path, text], i) => [path, typeof out[`t${i}`] === "string" && out[`t${i}`].trim() ? out[`t${i}`] : text]);
      } catch (err) {
        console.error("translation chunk failed:", err.message);
        return chunk; // on garde l'anglais pour ce morceau
      }
    })
  );

  // dict = l'objet final traduit
  const dict = {};
  // on range toutes les traductions dans dict ; flat() = on met tous les paquets dans une seule liste
  for (const [path, text] of [...reused, ...results.flat()]) setPath(dict, path, text);
  // on renvoie la traduction et des compteurs
  return { dict, translated: entries.length, reused: reused.length };
}
