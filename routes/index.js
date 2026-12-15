// ==========================================================================
// FICHIER : routes/index.js
//
// À QUOI IL SERT : Le « standard téléphonique » de l'API : il envoie chaque adresse vers le bon fichier de routes.
//
// COMMENT ÇA MARCHE :
//   /api/auth -> auth.routes.js, /api/offers -> offer.routes.js, /api/leads -> lead.routes.js, etc.
//
// UTILISÉ PAR : app.js (app.use("/api", router)).
//
// MOTS À CONNAÎTRE : Router = un mini groupe de routes ; router.use("/auth", authRoutes) = tout ce qui commence par /auth va dans authRoutes
// ==========================================================================

// Router = un groupe de routes qu'on peut brancher sur le serveur sous un préfixe (ex. /auth)
import { Router } from "express";
// on importe chaque fichier de routes (un fichier par sujet : connexion, offres, prospects...)
import authRoutes from "./auth.routes.js";
import offerRoutes from "./offer.routes.js";
import leadRoutes from "./lead.routes.js";
import dashboardRoutes from "./dashboard.routes.js";
import blocklistRoutes from "./blocklist.routes.js";
import profileRoutes from "./profile.routes.js";
import packRoutes from "./pack.routes.js";
import i18nRoutes from "./i18n.routes.js";

// on crée le routeur principal : il ne fait rien lui-même, il distribue les requêtes aux bons fichiers
const router = Router();

// router.use("/auth", authRoutes) = tout ce qui commence par /api/auth va dans auth.routes.js
router.use("/auth", authRoutes);           // /api/auth/...
router.use("/offers", offerRoutes);        // /api/offers/...
router.use("/leads", leadRoutes);          // /api/leads/...
router.use("/dashboard", dashboardRoutes); // /api/dashboard/today, /stats
router.use("/blocklist", blocklistRoutes); // /api/blocklist
router.use("/profile", profileRoutes);     // /api/profile (fiche infos du vendeur)
router.use("/packs", packRoutes);          // /api/packs (packs Standard / Premium / Recharge)
router.use("/i18n", i18nRoutes);           // /api/i18n/:lang (l'app dans toutes les langues, traduite par l'IA)

// export default = on rend ce routeur utilisable par app.js (qui le branche sur /api)
export default router;
