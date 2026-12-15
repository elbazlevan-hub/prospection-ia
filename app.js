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
// MOTS À CONNAÎTRE : middleware = fonction qui passe sur chaque requête avant le controller ; app.use() = ajouter un middleware ou des routes ; process.env = les variables du fichier .env
// ==========================================================================

// les « import » chargent des librairies (installées avec npm) ou nos propres fichiers
import express from "express";
// cookie-parser : sert à lire les cookies envoyés par le navigateur
import cookieParser from "cookie-parser";
// cors : décide quels sites ont le droit de parler à notre serveur
import cors from "cors";
// helmet : ajoute des protections de sécurité automatiques
import helmet from "helmet";
// connectDB : notre fonction qui se connecte à la base de données MongoDB
import { connectDB } from "./lib/connect.js";
// router : la liste de toutes nos adresses /api/...
import router from "./routes/index.js";
// notFound et errorHandler : nos fonctions qui gèrent les erreurs
import { notFound, errorHandler } from "./middlewares/error.middleware.js";

// app = notre serveur web Express
const app = express();
// le port du serveur : celui du .env, sinon 3000
const PORT = process.env.PORT || 3000;

// en ligne (Render, Railway...) le serveur est derrière un proxy : req.ip = la vraie IP du visiteur (anti-abus)
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);

// autorise le front React à appeler l'API en envoyant le cookie
// CLIENT_URL peut contenir plusieurs adresses séparées par des virgules (ex. localhost + le site en ligne)
// on prend la liste des sites autorisés dans le .env et on enlève les espaces et le "/" à la fin
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173").split(",").map((u) => u.trim().replace(/\/$/, ""));
app.use(helmet()); // règles de sécurité automatiques sur chaque réponse (en-têtes HTTP)
// seuls les sites autorisés peuvent appeler l'API, et ils peuvent envoyer le cookie (credentials: true)
app.use(cors({ origin: allowedOrigins, credentials: true }));
// limit: "200kb" = on refuse les données trop grosses (protection)
app.use(express.json({ limit: "200kb" }));   // lire le JSON du body
app.use(cookieParser());   // lire req.cookies (le token JWT est dans un cookie)

// toutes les adresses /api/... sont gérées par routes/index.js
app.use("/api", router);

// route inconnue -> 404, puis gestion centrale des erreurs (toujours en dernier)
app.use(notFound);
app.use(errorHandler);

// démarre le serveur : il attend les requêtes sur le port choisi
app.listen(PORT, () => {
  // petit message dans le terminal pour dire que le serveur marche
  console.log(`server is running on http://localhost:${PORT}`);
  // une fois le serveur lancé, on se connecte à MongoDB
  connectDB();
});
