// ==========================================================================
// FICHIER : lib/mailer.js
//
// À QUOI IL SERT : Envoie des emails (mot de passe oublié) avec Resend. En local, sans clé, l'email s'affiche dans le terminal.
//
// UTILISÉ PAR : auth.controller.js.
// ==========================================================================

// Envoi d'emails (mot de passe oublié) avec Resend (https://resend.com, gratuit jusqu'à 3 000 emails / mois).
// Sans RESEND_API_KEY dans le .env (en local), l'email est affiché dans le terminal du serveur : pratique pour tester.
export async function sendMail({ to, subject, text, html }) {
  // la clé de Resend, lue dans le .env
  const key = process.env.RESEND_API_KEY;
  // l'adresse qui envoie l'email
  const from = process.env.MAIL_FROM || "AIDY <onboarding@resend.dev>";
  // pas de clé (en local) : on affiche l'email dans le terminal au lieu de l'envoyer
  if (!key) {
    console.log(`\n📧 [email non envoyé : pas de RESEND_API_KEY] à ${to}\n   ${subject}\n   ${text}\n`);
    return { sent: false };
  }
  // on demande à Resend d'envoyer l'email
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    // Bearer = on donne la clé pour prouver qui on est
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text, html }),
  });
  // l'envoi a raté : on affiche l'erreur
  if (!response.ok) {
    console.error("Resend error:", response.status, await response.text().catch(() => ""));
    return { sent: false };
  }
  return { sent: true };
}
