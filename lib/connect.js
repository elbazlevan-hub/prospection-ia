// ==========================================================================
// FICHIER : lib/connect.js
//
// À QUOI IL SERT : La connexion à la base de données MongoDB Atlas (avec Mongoose).
//
// COMMENT ÇA MARCHE :
//   connectDB() se connecte avec DATABASE_URL du .env.
//   Si le réseau bloque les adresses « mongodb+srv », on construit une adresse classique (plan B).
//
// UTILISÉ PAR : app.js.
//
// MOTS À CONNAÎTRE : Mongoose = la librairie qui parle à MongoDB depuis Node.js
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";

// Fix réseau : si le DNS du réseau bloque "mongodb+srv" (erreur querySrv ENOTFOUND),
// on récupère les adresses du cluster via HTTPS (dns.google) et on construit une URL "mongodb://" classique.
async function buildStandardUrl(srvUrl) {
  // new URL = découpe l'adresse en morceaux (nom, mot de passe, serveur...)
  const u = new URL(srvUrl);
  // host = le nom du cluster (ex. cluster0.xxxxx.mongodb.net)
  const host = u.hostname;
  // ask = demande une info DNS à Google, sinon à Cloudflare
  const ask = async (name, type) => {
    for (const url of [
      `https://dns.google/resolve?name=${name}&type=${type}`,
      `https://cloudflare-dns.com/dns-query?name=${name}&type=${type}`,
    ]) {
      // try / catch : si un service ne répond pas, on essaie le suivant
      try {
        const r = await fetch(url, { headers: { accept: "application/dns-json" } });
        // Answer = les réponses du DNS
        const ans = (await r.json()).Answer;
        if (ans && ans.length) return ans;
      } catch {}
    }
    // aucune réponse : liste vide
    return [];
  };
  // SRV = la liste des serveurs du cluster
  const srv = await ask(`_mongodb._tcp.${host}`, "SRV");
  let hosts = srv
    // type 33 = une réponse SRV
    .filter((a) => a.type === 33)
    .map((a) => {
      // on découpe la réponse ; on garde le port et le nom du serveur
      const [, , port, target] = a.data.split(" ");
      return `${target.replace(/\.$/, "")}:${port}`;
    });
  // secours : noms standards des serveurs Atlas (cluster0.xxx -> cluster0-shard-00-0N.xxx)
  if (hosts.length === 0) {
    // split(".") = on découpe le nom aux points
    const [name, ...rest] = host.split(".");
    hosts = [0, 1, 2].map((i) => `${name}-shard-00-0${i}.${rest.join(".")}:27017`);
  }
  // TXT = les options de connexion du cluster (type 16)
  const txtAns = (await ask(host, "TXT")).filter((a) => a.type === 16);
  const txt = txtAns.length ? txtAns.map((a) => a.data.replace(/"/g, "")).join("&") : "authSource=admin";
  // URLSearchParams = les options de l'adresse (après le ?)
  const params = new URLSearchParams(u.search);
  for (const [k, v] of new URLSearchParams(txt)) if (!params.has(k)) params.set(k, v);
  // tls = connexion chiffrée
  params.set("tls", "true");
  // le nom et le mot de passe de l'adresse
  const auth = u.username ? `${u.username}:${u.password}@` : "";
  // on renvoie la nouvelle adresse « mongodb:// »
  return `mongodb://${auth}${hosts.join(",")}${u.pathname || "/"}?${params.toString()}`;
}

// connectDB = se connecter à la base de données (appelée au démarrage dans app.js)
export async function connectDB() {
  // la connexion de mongoose
  const database = mongoose.connection;

  // on = à chaque erreur de connexion, on l'affiche
  database.on("error", (error) => {
    console.log("database connection error: ", error.message);
  });

  // once = une seule fois, quand la connexion est ouverte
  database.once("open", () => {
    console.log("connect to the database");
  });

  // try : on essaie de se connecter avec l'adresse du .env
  try {
    await mongoose.connect(process.env.DATABASE_URL);
  } catch (error) {
    // l'erreur vient du DNS : on essaie l'autre méthode
    if (error.code === "ENOTFOUND" || error.syscall === "querySrv" || error.code === "ECONNREFUSED") {
      console.log("DNS SRV bloqué -> connexion avec l'URL standard...");
      try {
        await mongoose.connect(await buildStandardUrl(process.env.DATABASE_URL));
      } catch (err) {
        console.log("database connection error: ", err.message);
      }
    } else {
      console.log("database connection error: ", error.message);
    }
  }
}
