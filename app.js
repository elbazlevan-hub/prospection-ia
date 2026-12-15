// ==========================================================================
// FICHIER : app.js
//
// À QUOI IL SERT : Le point de départ du serveur. C'est ce fichier que lance « npm start ».
//
// COMMENT ÇA MARCHE :
//   1. Crée l'application Express (app).
//   2. Ajoute les middlewares globaux, dans l'ordre : helmet (sécurité), cors (qui a le droit d'appeler l'API),
//      express.json (lire le JSON du body), cookieParser (lire le cookie du token).
//   3. Envoie toutes les adresses qui commencent par /api vers routes/index.js.
//   4. Si aucune route ne correspond : notFound (404). Si une erreur arrive : errorHandler.
//   5. Démarre le serveur sur le port 3000 et se connecte à MongoDB (connectDB).
//
// UTILISÉ PAR : Rien : c'est le premier fichier exécuté.
//
// MOTS À CONNAÎTRE : middleware = une fonction qui s'exécute sur chaque requête AVANT d'arriver au controller ; app.use() = ajouter un middleware ou un groupe de routes au serveur ; process.env = les variables écrites dans le fichier .env
// ==========================================================================

// les « import » chargent des librairies installées avec npm, ou nos propres fichiers
import express from "express";
// cookie-parser : lit les cookies envoyés par le navigateur et les met dans req.cookies (on en a besoin parce que le token de connexion est dans un cookie)
import cookieParser from "cookie-parser";
// cors : décide quels sites web ont le droit d'appeler notre serveur (sinon n'importe quel site pourrait utiliser notre API)
import cors from "cors";
// helmet : ajoute automatiquement des en-têtes de sécurité à chaque réponse (ex. interdit d'afficher notre site dans une iframe d'un autre site)
import helmet from "helmet";
// connectDB : notre fonction qui se connecte à la base de données MongoDB
import { connectDB } from "./lib/connect.js";
// router : toutes nos routes /api/... regroupées dans routes/index.js
import router from "./routes/index.js";
// notFound = répond 404 quand l'adresse n'existe pas ; errorHandler = attrape toutes les erreurs et renvoie un message propre
import { notFound, errorHandler } from "./middlewares/error.middleware.js";

// app = notre serveur web Express (c'est lui qui reçoit les requêtes et renvoie les réponses)
const app = express();
// le port du serveur : celui écrit dans .env, sinon 3000 par défaut
const PORT = process.env.PORT || 3000;

// en ligne (sur Render ou Railway), les requêtes passent d'abord par un serveur intermédiaire (proxy). « trust proxy » dit à Express de lire la vraie adresse IP du visiteur, sinon on verrait l'IP du proxy (on a besoin de la vraie IP pour limiter l'essai gratuit)
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);

// la liste des sites qui ont le droit d'appeler notre API (notre site React)
// CLIENT_URL dans .env peut contenir plusieurs adresses séparées par des virgules (ex. le site en local + le site en ligne)
// split(",") = on coupe aux virgules ; trim() = on enlève les espaces ; replace = on enlève le "/" à la fin de chaque adresse
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173").split(",").map((u) => u.trim().replace(/\/$/, ""));
app.use(helmet()); // helmet() = ajoute les en-têtes de sécurité à chaque réponse
// cors : seuls les sites de la liste peuvent appeler l'API ; credentials: true = ils ont le droit d'envoyer le cookie de connexion
app.use(cors({ origin: allowedOrigins, credentials: true }));
// express.json = transforme le texte JSON envoyé par React en objet JavaScript (req.body) ; limit: "200kb" = on refuse les envois trop gros (protection contre les attaques qui envoient des données énormes)
app.use(express.json({ limit: "200kb" }));   // lit le JSON du body
app.use(cookieParser());   // remplit req.cookies (le token JWT est dans un cookie)

// toutes les adresses qui commencent par /api sont envoyées vers routes/index.js
app.use("/api", router);

// ces deux-là sont mis EN DERNIER : notFound répond 404 si aucune route n'a répondu, errorHandler gère toutes les erreurs
app.use(notFound);
app.use(errorHandler);

// app.listen = démarre le serveur : il attend les requêtes sur le port choisi
app.listen(PORT, () => {
  // message dans le terminal pour montrer que le serveur est lancé
  console.log(`server is running on http://localhost:${PORT}`);
  // une fois le serveur lancé, on se connecte à la base de données MongoDB (voir lib/connect.js)
  connectDB();
});
