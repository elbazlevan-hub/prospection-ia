// ==========================================================================
// FICHIER : lib/phone.js
//
// À QUOI IL SERT : Les numéros de téléphone : garde seulement les portables (WhatsApp et SMS possibles), au format international.
//
// UTILISÉ PAR : googlePlaces.js, analyzeWebsite.js, outreach.js, locking.js.
//
// MOTS À CONNAÎTRE : libphonenumber-js = connaît les règles des numéros de chaque pays
// ==========================================================================

// Numéros de téléphone : on ne garde que les PORTABLES (WhatsApp / SMS possibles)
// libphonenumber-js connaît les règles de chaque pays (ex. FR : 06/07 = portable, 01-05/09 = fixe)
// libphonenumber-js = une librairie qui comprend les numéros de tous les pays
import { parsePhoneNumberFromString, findPhoneNumbersInText } from "libphonenumber-js/max";

// MOBILE = portable sûr ; FIXED_LINE_OR_MOBILE = pays où on ne peut pas savoir (ex. US, CA)
// les types de numéros qu'on accepte
const OK_TYPES = ["MOBILE", "FIXED_LINE_OR_MOBILE"];

// renvoie le numéro au format international ("+33 6 12 34 56 78") s'il est portable, sinon undefined
export function mobileOnly(raw, country) {
  // pas de numéro : rien
  if (!raw) return undefined;
  // on lit le numéro selon le pays du commerce (toUpperCase = en majuscules, ex. FR)
  const phone = parsePhoneNumberFromString(String(raw), country?.toUpperCase());
  // numéro faux : rien
  if (!phone || !phone.isValid()) return undefined;
  // un numéro d'un autre pays (souvent un faux numéro lu dans le code de la page) est ignoré
  if (country && phone.country !== country.toUpperCase()) return undefined;
  // portable : on le renvoie au format international ; sinon undefined
  return OK_TYPES.includes(phone.getType()) ? phone.formatInternational() : undefined;
}

// le fixe d'un commerce (anciennes données : le fixe était parfois rangé dans "phone")
export function landlineOf(business) {
  // il y a un fixe enregistré : on le renvoie
  if (business.landline) return business.landline;
  // sinon : si "phone" n'est pas un portable, c'est un fixe
  return business.phone && !mobileOnly(business.phone, business.country) ? business.phone : undefined;
}

// vrai si le numéro est un portable
export function isMobile(raw, country) {
  return Boolean(mobileOnly(raw, country));
}

// cherche le premier numéro de portable dans le HTML d'un site
// (liens tel:, liens WhatsApp, puis numéros écrits dans le texte)
export function findMobileInHtml(html, country) {
  // candidates = la liste des numéros trouvés
  const candidates = [];

  // liens WhatsApp : wa.me/33612345678 ou api.whatsapp.com/send?phone=33612345678
  // matchAll = trouve tous les liens WhatsApp dans le HTML ; m[1] = les chiffres trouvés
  for (const m of html.matchAll(/(?:wa\.me\/|whatsapp\.com\/send\/?\?phone=)\+?(\d{8,15})/gi)) {
    candidates.push("+" + m[1]);
  }
  // liens tel:
  // tous les liens tel: ; replace = on garde seulement les chiffres et le +
  for (const m of html.matchAll(/href=["']tel:([^"']+)["']/gi)) {
    candidates.push(decodeURIComponent(m[1]).replace(/[^\d+]/g, ""));
  }
  // on renvoie le premier numéro qui est un portable
  for (const c of candidates) {
    const mobile = mobileOnly(c, country);
    if (mobile) return mobile;
  }

  // numéros écrits dans le texte de la page
  // on enlève le code (scripts, styles, balises) pour garder seulement le texte
  const text = html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ");
  // la librairie trouve les numéros écrits dans le texte
  for (const found of findPhoneNumbersInText(text, country?.toUpperCase())) {
    const mobile = mobileOnly(found.number.number, country);
    if (mobile) return mobile;
  }
  // aucun portable trouvé
  return undefined;
}
