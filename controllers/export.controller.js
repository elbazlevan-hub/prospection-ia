// ==========================================================================
// FICHIER : controllers/export.controller.js
//
// À QUOI IL SERT : Crée un fichier CSV (qui s'ouvre dans Excel) avec les prospects d'une offre.
//
// UTILISÉ PAR : routes/offer.routes.js (/:id/export).
//
// MOTS À CONNAÎTRE : CSV = un tableau en texte, colonnes séparées par des virgules
// ==========================================================================

// mongoose = la librairie qui parle à MongoDB
import mongoose from "mongoose";
// le modèle des offres et la liste des villes
import Offer, { citiesOf } from "../models/offer.model.js";
// le modèle des prospects
import Lead from "../models/lead.model.js";
// outils pour les numéros de téléphone
import { mobileOnly, landlineOf } from "../lib/phone.js";

// une cellule CSV : on entoure de guillemets si besoin
function cell(value) {
  // undefined ou null = cellule vide ; sinon on transforme en texte
  let text = value === undefined || value === null ? "" : String(value);
  // SÉCURITÉ : un texte qui commence par = + - @ serait lu comme une FORMULE par Excel
  // (ex. un commerce nommé "=HYPERLINK(...)") : on ajoute une apostrophe pour qu'il reste du texte
  // (un numéro de téléphone comme +972 54... reste tel quel : il ne contient aucune formule)
  if (/^[=+\-@\t\r]/.test(text) && !/^\+[\d\s().-]+$/.test(text)) text = "'" + text;
  // si le texte contient " ; ou un retour à la ligne, on l'entoure de guillemets
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// GET /api/offers/:id/export  -> fichier CSV des prospects (s'ouvre dans Excel)
// ?contacts=true -> seulement Nom, Téléphone, Email (et seulement ceux qui ont un contact)
export async function exportLeadsCsv(req, res) {
  // l'id doit avoir le bon format
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ message: "Invalid offer id" });
  }
  // on cherche l'offre (qui m'appartient)
  const offer = await Offer.findOne({ _id: req.params.id, userId: req.userId });
  if (!offer) return res.status(404).json({ message: "Offer not found" });

  // tous les prospects de l'offre, avec leur commerce, triés par score
  const leads = await Lead.find({ offerId: offer._id, userId: req.userId })
    .populate("businessId")
    .sort({ score: -1, createdAt: -1 });

  // ?contacts=true = version simple (seulement nom, téléphone, email)
  const contactsOnly = req.query.contacts === "true";
  // sécurité : pas de fixe dans l'export sauf si l'offre l'autorise
  // portable ; le fixe seulement si l'offre l'autorise
  const mobile = (b) => mobileOnly(b.phone, b.country) || (offer.includeLandlines ? landlineOf(b) : undefined);

  // la ligne des titres de colonnes
  const header = ["Name", "Category", "City", "Phone", "Email", "Instagram", "Website", "Rating", "Reviews", "Score", "Reasons", "Status", "Contacted via", "Contacted at", "Next follow-up", "Deal value", "Notes", "Email subject", "Message"];
  // day = transforme une date en texte "2026-12-15" (slice(0, 10) = les 10 premiers caractères)
  const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");
  const unlocked = leads.filter((l) => l.businessId && l.unlocked !== false); // jamais les verrouillés
  // une ligne par prospect
  const rows = unlocked
    .map((l) => {
      const b = l.businessId;
      // les colonnes, dans le même ordre que les titres
      return [b.name, b.category, b.city, mobile(b), b.email, b.instagram, b.website, b.rating, b.reviewCount, l.score, l.matchReasons.join(", "), l.status, l.contactedVia, day(l.contactedAt), day(l.followUpAt), l.dealValue, l.notes, l.emailSubject, l.message];
    });

  // version simple : nom / téléphone / email
  // condition ? A : B = la version simple ou la version complète
  const table = contactsOnly
    ? [
        ["Name", "Phone", "Email"],
        // ...unlocked = on ajoute toutes les lignes
        ...unlocked
          .filter((l) => mobile(l.businessId) || l.businessId.email)
          .map((l) => [l.businessId.name, mobile(l.businessId), l.businessId.email]),
      ]
    : [header, ...rows];

  // ";" + BOM UTF-8 = Excel (version française) ouvre le fichier correctement, avec les accents
  // ﻿ = un petit code invisible qui dit à Excel que le texte est en UTF-8 ; \r\n = retour à la ligne
  const csv = "\uFEFF" + table.map((r) => r.map(cell).join(";")).join("\r\n");
  // le nom du fichier, ex. leads-london.csv
  const fileName = `${contactsOnly ? "contacts" : "leads"}-${(citiesOf(offer).join("-") || offer.targetCountry).replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.csv`;

  // Content-Type = on dit au navigateur que c'est un fichier CSV
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  // attachment = le navigateur télécharge le fichier au lieu de l'afficher
  res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
  // on envoie le fichier
  res.status(200).send(csv);
}
