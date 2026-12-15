// ==========================================================================
// FICHIER : lib/claude.js
//
// À QUOI IL SERT : Parle à l'API Claude (l'IA d'Anthropic) avec fetch.
//
// COMMENT ÇA MARCHE :
//   askClaude : envoie un prompt et renvoie la réponse. Réessaie tout seul si l'API est surchargée (429, 5xx).
//   askClaudeJson : utilise le « tool use » : l'IA DOIT répondre avec un objet JSON qui suit un schéma.
//   Comme ça, le code peut toujours lire la réponse sans erreur.
//
// UTILISÉ PAR : messageWriter.js, replyAssistant.js, offerSuggester.js, translator.js.
//
// MOTS À CONNAÎTRE : prompt = la consigne envoyée à l'IA ; JSON = format de données { "clé": "valeur" }
// ==========================================================================

// Appel à l'API Claude (Anthropic) - https://docs.claude.com
// l'adresse de l'API de Claude (l'IA)
const URL = "https://api.anthropic.com/v1/messages";

// crée une erreur avec un code HTTP (ex. 502)
function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// wait = attendre ms millisecondes (Promise + setTimeout)
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// envoie un prompt à Claude et renvoie le texte de la réponse
// réessaie automatiquement si l'API est surchargée ou si on envoie trop de demandes (429, 529, 5xx)
export async function askClaude({ system, prompt, maxTokens = 1200, tool }) {
  // la clé secrète de l'IA, lue dans le .env
  const key = process.env.ANTHROPIC_API_KEY;
  // pas de clé : erreur
  if (!key) throw httpError(500, "ANTHROPIC_API_KEY is missing in .env");

  // boucle sans fin : on réessaie jusqu'à réussir ou abandonner (attempt = numéro de l'essai)
  for (let attempt = 1; ; attempt++) {
    // fetch = on envoie la demande à l'IA
    const response = await fetch(URL, {
      method: "POST",
      // headers = les infos qui accompagnent la demande (dont la clé)
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
      },
      // body = le contenu de la demande, transformé en texte JSON
      body: JSON.stringify({
        // le modèle d'IA (celui du .env, sinon claude-haiku-5-5)
        model: process.env.ANTHROPIC_MODEL || "claude-haiku-5-5",
        // max_tokens = la longueur maximum de la réponse
        max_tokens: maxTokens,
        // system = les consignes générales pour l'IA
        system,
        // messages = la question (prompt) envoyée à l'IA
        messages: [{ role: "user", content: prompt }],
        // avec un "outil", Claude doit répondre avec un objet qui respecte le schéma (JSON toujours valide)
        ...(tool && { tools: [tool], tool_choice: { type: "tool", name: tool.name } }),
      }),
    });

    // on lit la réponse ; si ce n'est pas du JSON, un objet vide
    const data = await response.json().catch(() => ({}));
    // ok = la demande a réussi
    if (response.ok) {
      if (tool) {
        // find = on cherche la partie « tool_use » de la réponse
        const call = data.content?.find((c) => c.type === "tool_use");
        if (!call) throw httpError(502, "AI did not return the expected data");
        return call.input; // objet déjà prêt (pas besoin de parser du texte)
      }
      // sans outil : on colle tous les morceaux de texte ensemble
      return data.content?.map((c) => c.text || "").join("") || "";
    }

    // 429 = trop de demandes ; 500+ = problème chez l'IA : on peut réessayer
    const retryable = response.status === 429 || response.status >= 500;
    // maximum 3 essais en plus
    if (retryable && attempt < 4) {
      // l'API dit combien de secondes attendre (sinon 2s, 4s, 8s)
      const seconds = Number(response.headers.get("retry-after")) || 2 ** attempt;
      // console.warn = un avertissement dans le terminal
      console.warn(`Claude API ${response.status}, nouvel essai dans ${seconds}s...`);
      await wait(seconds * 1000);
      // continue = on recommence la boucle
      continue;
    }

    // erreur définitive : on l'affiche et on l'envoie plus loin
    console.error("Claude API error:", response.status, data.error?.message);
    throw httpError(502, `Claude API error: ${data.error?.message || response.status}`);
  }
}

// répare les retours à la ligne écrits "en vrai" dans les textes (interdits en JSON)
function escapeNewlinesInStrings(json) {
  // out = le texte réparé
  let out = "";
  // inString = « sommes-nous dans un texte entre guillemets ? »
  let inString = false;
  let escaped = false;
  // on lit le texte caractère par caractère
  for (const ch of json) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      else if (ch === "\n") { out += "\\n"; continue; }
      else if (ch === "\r") continue;
      else if (ch === "\t") { out += "\\t"; continue; }
    } else if (ch === '"') inString = true;
    out += ch;
  }
  return out;
}

// trouve le premier objet JSON complet { ... } en respectant les textes entre guillemets
function extractFirstObject(text) {
  // indexOf = la position du premier {
  const start = text.indexOf("{");
  // -1 = pas trouvé
  if (start === -1) return null;
  // depth = combien d'accolades { sont ouvertes
  let depth = 0;
  let inString = false;
  let escaped = false;
  // on avance caractère par caractère
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    // { = on descend d'un niveau
    else if (ch === "{") depth++;
    // } qui ferme tout = on a l'objet complet : on le renvoie
    else if (ch === "}" && --depth === 0) return text.slice(start, i + 1);
  }
  return text.slice(start); // JSON coupé : on tente quand même
}

// récupère le premier objet JSON dans un texte (Claude renvoie du JSON)
export function parseJson(text) {
  // on récupère le texte de l'objet
  const raw = extractFirstObject(text);
  if (raw) {
    // on essaie le texte tel quel, puis la version réparée
    for (const candidate of [raw, escapeNewlinesInStrings(raw)]) {
      try {
        // JSON.parse = transforme le texte JSON en objet JavaScript
        return JSON.parse(candidate);
      } catch {
        // on essaie la version suivante
      }
    }
  }
  // pour comprendre le problème : on affiche le début de la réponse dans le terminal
  console.error("Invalid AI JSON (debut):", text.slice(0, 400).replace(/\n/g, " "));
  // rien n'a marché : erreur 502
  throw httpError(502, "AI answer is not valid JSON");
}

// demande à Claude une réponse structurée : renvoie directement un objet JavaScript
export function askClaudeJson({ system, prompt, maxTokens = 1200, name, description, schema }) {
  // on appelle askClaude avec un « outil » : l'IA est obligée de répondre dans ce format
  return askClaude({ system, prompt, maxTokens, tool: { name, description, input_schema: schema } });
}
