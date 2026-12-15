// ==========================================================================
// FICHIER : lib/connect.js
//
// À QUOI IL SERT : connecter le serveur à la base de données.
//   Ma base de données = MongoDB Atlas. Elle n'est pas sur mon ordinateur :
//   elle est dans le cloud (sur les serveurs de MongoDB, sur Internet).
//
// COMMENT ÇA MARCHE (en 2 plans) :
//   PLAN A (normal) : on se connecte avec l'adresse écrite dans le fichier .env (DATABASE_URL).
//   PLAN B (secours) : si le réseau (par exemple un wifi d'école ou d'entreprise) bloque le plan A,
//                      on fabrique une autre adresse qui marche, et on réessaie.
//
// UTILISÉ PAR : app.js, qui appelle connectDB() quand le serveur démarre.
//
// MOTS À CONNAÎTRE :
//   Mongoose = la librairie qui permet à Node.js de parler à MongoDB.
//   DNS = l'« annuaire » d'Internet : on lui donne un nom (cluster0.mongodb.net)
//         et il répond l'adresse exacte des serveurs (comme chercher un numéro dans un annuaire).
// ==========================================================================

// on importe Mongoose, la librairie qui parle à MongoDB
import mongoose from "mongoose";

// --------------------------------------------------------------------------
// PLAN B : buildStandardUrl = « fabrique une autre adresse pour la base de données »
//
// LE PROBLÈME : l'adresse du .env commence par « mongodb+srv:// ».
//   Avec ce type d'adresse, l'ordinateur doit d'abord demander à l'annuaire (le DNS)
//   la liste des serveurs de la base. Certains réseaux (wifi d'école, d'entreprise)
//   bloquent cette question : la connexion échoue avec l'erreur « querySrv ».
//
// LA SOLUTION : on pose la même question à un autre annuaire, sur Internet
//   (celui de Google, sinon celui de Cloudflare), qui n'est pas bloqué.
//   Avec sa réponse, on écrit une adresse classique « mongodb:// »
//   qui contient directement les noms des serveurs : plus besoin de l'annuaire bloqué.
// --------------------------------------------------------------------------
async function buildStandardUrl(srvUrl) {
  // on découpe l'adresse du .env en morceaux : nom d'utilisateur, mot de passe, nom du serveur...
  const u = new URL(srvUrl);
  // host = le nom de ma base sur Internet (ex. cluster0.xxxxx.mongodb.net)
  const host = u.hostname;

  // ask = une petite fonction qui pose une question à l'annuaire (DNS) de Google,
  // et si Google ne répond pas, à celui de Cloudflare
  const ask = async (name, type) => {
    for (const url of [
      `https://dns.google/resolve?name=${name}&type=${type}`,
      `https://cloudflare-dns.com/dns-query?name=${name}&type=${type}`,
    ]) {
      // try / catch : si cet annuaire ne répond pas, on ne plante pas, on essaie le suivant
      try {
        const r = await fetch(url, { headers: { accept: "application/dns-json" } });
        // Answer = la réponse de l'annuaire
        const ans = (await r.json()).Answer;
        // on a une réponse : on la renvoie
        if (ans && ans.length) return ans;
      } catch {}
    }
    // aucun annuaire n'a répondu : on renvoie une liste vide
    return [];
  };

  // QUESTION 1 à l'annuaire : « quels sont les serveurs de ma base ? »
  // (SRV = le type de question qui donne la liste des serveurs)
  const srv = await ask(`_mongodb._tcp.${host}`, "SRV");
  // on transforme chaque réponse en « nom-du-serveur:port » (ex. cluster0-shard-00-00.xxx.mongodb.net:27017)
  let hosts = srv
    // 33 = le code des réponses de type SRV (on ignore les autres)
    .filter((a) => a.type === 33)
    .map((a) => {
      // la réponse ressemble à « 0 0 27017 nom-du-serveur. » : on garde le port et le nom
      const [, , port, target] = a.data.split(" ");
      return `${target.replace(/\.$/, "")}:${port}`;
    });

  // si l'annuaire n'a rien répondu : on devine les noms des serveurs
  // (chez MongoDB Atlas, ils s'appellent toujours cluster0-shard-00-00, -01 et -02)
  if (hosts.length === 0) {
    const [name, ...rest] = host.split(".");
    hosts = [0, 1, 2].map((i) => `${name}-shard-00-0${i}.${rest.join(".")}:27017`);
  }

  // QUESTION 2 à l'annuaire : « quelles sont les options de connexion ? »
  // (TXT = le type de question qui donne les options ; 16 = son code)
  const txtAns = (await ask(host, "TXT")).filter((a) => a.type === 16);
  // pas de réponse : on met l'option par défaut d'Atlas (authSource=admin)
  const txt = txtAns.length ? txtAns.map((a) => a.data.replace(/"/g, "")).join("&") : "authSource=admin";
  // on garde les options déjà écrites dans l'adresse du .env, et on ajoute celles de l'annuaire
  const params = new URLSearchParams(u.search);
  for (const [k, v] of new URLSearchParams(txt)) if (!params.has(k)) params.set(k, v);
  // tls = la connexion est chiffrée (personne ne peut lire les données qui passent)
  params.set("tls", "true");

  // on remet le nom d'utilisateur et le mot de passe de la base
  const auth = u.username ? `${u.username}:${u.password}@` : "";
  // on renvoie la nouvelle adresse complète, qui commence par « mongodb:// » (sans +srv)
  return `mongodb://${auth}${hosts.join(",")}${u.pathname || "/"}?${params.toString()}`;
}

// --------------------------------------------------------------------------
// connectDB = « se connecter à la base de données »
// Elle est appelée une seule fois, dans app.js, quand le serveur démarre.
// --------------------------------------------------------------------------
export async function connectDB() {
  // database = la connexion de Mongoose (on va écouter ce qui s'y passe)
  const database = mongoose.connection;

  // .on("error") = À CHAQUE FOIS qu'il y a une erreur avec la base, on l'écrit dans le terminal
  database.on("error", (error) => {
    console.log("database connection error: ", error.message);
  });

  // .once("open") = UNE SEULE FOIS, quand la connexion réussit, on écrit « connect to the database »
  database.once("open", () => {
    console.log("connect to the database");
  });

  // try = on ESSAIE ; si une erreur arrive, on va dans le catch (le serveur ne plante pas)
  try {
    // PLAN A : on se connecte avec l'adresse du fichier .env
    // process.env.DATABASE_URL = l'adresse de la base, cachée dans .env parce qu'il y a le mot de passe dedans
    // await = on attend que la connexion réussisse (ça prend un peu de temps)
    await mongoose.connect(process.env.DATABASE_URL);
  } catch (error) {
    // le plan A a échoué. Est-ce que c'est l'annuaire (DNS) du réseau qui bloque ?
    // ENOTFOUND / querySrv = « l'annuaire n'a pas trouvé l'adresse » ; ECONNREFUSED = « connexion refusée »
    if (error.code === "ENOTFOUND" || error.syscall === "querySrv" || error.code === "ECONNREFUSED") {
      // oui, c'est le réseau qui bloque : on passe au PLAN B
      console.log("DNS SRV bloqué -> connexion avec l'URL standard...");
      try {
        // PLAN B : on fabrique l'autre adresse (fonction buildStandardUrl plus haut) et on se reconnecte avec
        await mongoose.connect(await buildStandardUrl(process.env.DATABASE_URL));
      } catch (err) {
        // même le plan B a échoué : on écrit l'erreur dans le terminal (le serveur continue de tourner)
        console.log("database connection error: ", err.message);
      }
    } else {
      // une autre erreur (par exemple un mauvais mot de passe dans .env) : on l'écrit dans le terminal
      console.log("database connection error: ", error.message);
    }
  }
}
