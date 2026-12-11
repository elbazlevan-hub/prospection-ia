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
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { connectDB } from "./lib/connect.js";
import router from "./routes/index.js";
import { notFound, errorHandler } from "./middlewares/error.middleware.js";

// app = notre serveur web Express
const app = express();
// le port du serveur : celui du .env, sinon 3000
const PORT = process.env.PORT || 3000;

// en ligne (Render, Railway...) le serveur est derrière un proxy : req.ip = la vraie IP du visiteur (anti-abus)
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);

// autorise le front React à appeler l'API en envoyant le cookie
// CLIENT_URL peut contenir plusieurs adresses séparées par des virgules (ex. localhost + le site en ligne)
const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173").split(",").map((u) => u.trim().replace(/\/$/, ""));
app.use(helmet()); // règles de sécurité automatiques sur chaque réponse (en-têtes HTTP)
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: "200kb" }));   // lire le JSON du body
app.use(cookieParser());   // lire req.cookies (le token JWT est dans un cookie)

// toutes les adresses /api/... sont gérées par routes/index.js
app.use("/api", router);

// route inconnue -> 404, puis gestion centrale des erreurs (toujours en dernier)
app.use(notFound);
app.use(errorHandler);

// démarre le serveur : il attend les requêtes sur le port choisi
app.listen(PORT, () => {
  console.log(`server is running on http://localhost:${PORT}`);
  connectDB();
});
