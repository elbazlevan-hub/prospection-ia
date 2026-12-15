// ==========================================================================
// FICHIER : lib/analyzeWebsite.js
//
// À QUOI IL SERT : Visite le site d'un commerce et détecte ses points faibles.
//
// COMMENT ÇA MARCHE :
//   Pas de site ? Seulement Instagram ? Site en panne ? Vieux (pas https, pas adapté au mobile) ?
//   Réservation par WhatsApp ? Déjà une réservation en ligne (Calendly, Ontopo, Tabit...) ?
//   Trouve aussi l'email, le portable et l'Instagram sur le site.
//
// UTILISÉ PAR : analyze.controller.js.
//
// MOTS À CONNAÎTRE : regex = un motif pour chercher du texte ; HTML = le code d'une page web
// ==========================================================================

// Visite le site d'un commerce et détecte ses points faibles
// dns = trouve l'adresse IP d'un nom de site
import dns from "node:dns/promises";
// net = outils sur les adresses IP
import net from "node:net";
// findMobileInHtml = cherche un portable dans la page
import { findMobileInHtml } from "./phone.js";

const TIMEOUT = 8000; // 8 secondes max par site
const MAX_HTML = 1_500_000; // on lit au maximum ~1,5 Mo de HTML

// pages qui ne sont pas un "vrai" site
const SOCIAL_HOSTS = ["facebook.com", "instagram.com", "linktr.ee", "tiktok.com", "wa.me", "whatsapp.com", "linkin.bio", "beacons.ai"];

// systèmes de réservation / commande en ligne connus
const BOOKING_TOOLS = [
  "calendly.com", "booksy.com", "setmore.com", "simplybook", "acuityscheduling", "fresha.com",
  "treatwell", "planity", "vagaro.com", "squareup.com/appointments", "square.site", "schedulicity",
  "mindbodyonline", "gettimely", "opentable", "resy.com", "thefork", "zenchef", "doctolib",
  "youcanbook.me", "picktime", "appointy", "glossgenius", "styleseat", "zocdoc", "tock",
  "outlook.office365.com/owa/calendar", "bookings.cloud.microsoft",
  "phorest", "salonized", "shedul", "kitomba", "bookwhen", "booker.com", "zenoti", "mangomint", "boulevard",
  // réservation de table (restaurants)
  "ontopo", "tabit.cloud", "tabitisrael", "sevenrooms", "quandoo", "eatapp.co", "tablein.com", "resdiary",
  "formitable", "covermanager", "bookatable", "yelp.com/reservations", "exploretock", "tableagent",
];

// plateformes de livraison / commande : un restaurant qui y est a déjà la commande en ligne
const DELIVERY_PLATFORMS = {
  "wolt.com": "Wolt", "ubereats.com": "Uber Eats", "10bis.co.il": "10bis", "mishloha.co.il": "Mishloha",
  "deliveroo.": "Deliveroo", "just-eat.": "Just Eat", "justeat.": "Just Eat", "doordash.com": "DoorDash",
  "grubhub.com": "Grubhub", "glovoapp.com": "Glovo", "lieferando.": "Lieferando", "thuisbezorgd.nl": "Thuisbezorgd",
  "takeaway.com": "Takeaway", "foodpanda.": "foodpanda", "talabat.com": "talabat", "menulog.com.au": "Menulog",
  "skipthedishes.com": "SkipTheDishes", "postmates.com": "Postmates", "seamless.com": "Seamless",
};
// platformsIn = la liste des plateformes de livraison trouvées dans un texte (sans doublons)
const platformsIn = (text) => [...new Set(Object.entries(DELIVERY_PLATFORMS).filter(([d]) => text.includes(d)).map(([, n]) => n))];

// liens de réservation sur le site lui-même (ex. Wix "/book-online", "/booking", "/reservation")
// regex = un « modèle » de texte à chercher ; ici un lien qui contient "booking", "reservation"...
const BOOKING_LINK = /href=["'][^"']*(book-online|booking|book-now|reservation|appointment|rendez-vous)[^"']*["']/i;

// un lien WhatsApp dans la page
const WHATSAPP = /wa\.me\/|api\.whatsapp\.com|whatsapp:\/\/|web\.whatsapp\.com\/send/i;
// des liens vers Instagram, Facebook ou TikTok
const SOCIAL_LINKS = /instagram\.com\/|facebook\.com\/|tiktok\.com\/@/i;
// la balise viewport = le site est fait pour le téléphone
const VIEWPORT = /<meta[^>]+name=["']?viewport/i;
// des vieilles balises HTML (font, marquee, center...) = vieux site
const OLD_TECH = /<font[\s>]|<marquee|<center>|\.swf["'?]|jquery[-.]1\.\d/i;
// l'année du copyright (ex. © 2015)
const COPYRIGHT = /(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi;

// un modèle qui ressemble à un email
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
// les faux emails à ignorer (exemples, fichiers, plateformes, adresses techniques...)
const BAD_EMAIL = /(\.(css|js)$|example\.|exemple\.|sentry|wixpress|\.(png|jpe?g|gif|webp|svg)$|@2x|domain\.com|domaine\.(com|fr)|email\.com|yourname|votre|utilisateur@|user@|nom@|name@|test@|noreply|no-reply|@doe\.com|john@|^if@|\.[a-z]{11,}$|@(treatwell|planity|fresha|booksy|sumup)\.|^u00[0-9a-f]{2}|monsite\.|mysite\.|^(dev|webmaster|admin|support|legal|privacy|dpo|rgpd)@|^(example|exemple|xx+|email|mail)@|@(xyz|xx+|mail)\.com$|@houzz\.|@pec\.)/i;
// un lien Instagram : on récupère le nom du compte
const INSTAGRAM = /instagram\.com\/([a-z0-9._]{2,30})/i;
// des mots d'Instagram qui ne sont pas des noms de compte
const NOT_INSTA_USER = ["p", "reel", "explore", "accounts", "stories", "tv", "share"];

// un email bien écrit du début (^) à la fin ($)
const VALID_EMAIL = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

// vrai email de contact (pas une adresse d'exemple, de plateforme ou de code)
export function isGoodEmail(email) {
  // vrai si l'email est bien écrit ET n'est pas dans la liste des faux
  return Boolean(email) && VALID_EMAIL.test(email) && !BAD_EMAIL.test(email);
}

// emails cachés par Cloudflare (<a data-cfemail="...">) -> on les décode
function decodeCloudflare(html) {
  // on remplace chaque email caché par sa vraie valeur
  return html.replace(/data-cfemail=["']([0-9a-f]+)["']/gi, (_, hex) => {
    // parseInt(..., 16) = lit un nombre écrit en hexadécimal ; les 2 premiers caractères = la clé
    const key = parseInt(hex.slice(0, 2), 16);
    let email = "";
    // ^ key = on « décode » chaque lettre avec la clé
    for (let i = 2; i < hex.length; i += 2) email += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    return ` ${email} `;
  });
}

// cherche un email, un portable et un compte Instagram dans le HTML
function findContacts(html, country) {
  // on décode les emails cachés (%40 = @, [at] = @, [dot] = .)
  const decoded = decodeCloudflare(html)
    .replace(/%40/gi, "@")
    .replace(/%20/g, " ")
    .replace(/&#64;|&#x40;|\s*\[at\]\s*|\s*\(at\)\s*|\s*\[arobase\]\s*/gi, "@")
    .replace(/\s*\[(?:dot|point)\]\s*/gi, ".")
    .replace(/\\(["'\/])/g, "$1"); // enlève les \" des pages qui contiennent du JSON
  // match = trouve tous les emails dans le texte
  const emails = (decoded.match(EMAIL) || [])
    // on met en minuscules et on enlève les caractères en trop au début et à la fin
    .map((e) => e.toLowerCase().replace(/^[^a-z0-9]+|[^a-z]+$/g, ""))
    // on garde seulement les vrais emails
    .filter((e) => VALID_EMAIL.test(e) && !BAD_EMAIL.test(e));
  // on cherche tous les liens Instagram
  const insta = [...decoded.matchAll(new RegExp(INSTAGRAM, "gi"))]
    .map((m) => m[1].toLowerCase().replace(/\.$/, ""))
    // find = le premier qui est un vrai nom de compte
    .find((u) => !NOT_INSTA_USER.includes(u));
  return {
    // le premier email trouvé
    email: emails[0],
    phone: findMobileInHtml(decoded, country),
    instagram: insta ? `https://instagram.com/${insta}` : undefined,
  };
}

// pages du même site où l'on trouve souvent email et portable :
// contact, mentions légales (obligatoires en France, avec un email), à propos, impressum...
// les liens vers les pages contact, mentions légales, à propos...
const CONTACT_PAGES = /href=["']([^"'#]*(?:contact|mentions|legal|impressum|imprint|about|a-propos|qui-sommes)[^"'#]*)["']/gi;
// 3 pages en plus maximum
const MAX_EXTRA_PAGES = 3;

function findContactPages(html, baseUrl) {
  // Set = une liste sans doublons
  const pages = new Set();
  // pour chaque lien trouvé
  for (const m of html.matchAll(CONTACT_PAGES)) {
    try {
      // new URL(lien, base) = transforme un lien relatif (/contact) en adresse complète
      const url = new URL(m[1], baseUrl);
      // on garde seulement les pages du MÊME site
      if (url.hostname === new URL(baseUrl).hostname && url.href !== baseUrl) pages.add(url.href);
    } catch {
      // lien invalide : ignoré
    }
    // on s'arrête après 3 pages
    if (pages.size >= MAX_EXTRA_PAGES) break;
  }
  // [...pages] = on transforme le Set en liste
  return [...pages];
}

function hostOf(url) {
  try {
    // le nom du site, sans "www."
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

// sécurité : on ne visite que des adresses web publiques en http ou https (jamais localhost, jamais une adresse de réseau privé)
function isSafeUrl(url) {
  try {
    // new URL = découpe l'adresse ; si elle est invalide, on va dans le catch
    const u = new URL(url);
    // seulement http et https (pas file:, ftp:...)
    if (!["http:", "https:"].includes(u.protocol)) return false;
    // h = le nom du serveur
    const h = u.hostname;
    return !(
      // on refuse les noms et adresses internes
      h === "localhost" ||
      h.endsWith(".local") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
      h.includes(":") // adresses IPv6 brutes
    );
  } catch {
    return false;
  }
}

// SÉCURITÉ (anti-SSRF) : le serveur visite les sites des commerces. Un pirate pourrait mettre sur sa fiche Google un faux « site » qui pointe vers une adresse INTERNE
// (le serveur lui-même, ou le réseau privé de l'hébergeur) pour lire des données secrètes. isPrivateIp reconnaît ces adresses internes, et on refuse d'y aller.
function isPrivateIp(ip) {
  // adresse IPv6
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7)); // IPv4 cachée dans une IPv6
    // ::1 = mon propre ordinateur ; fc/fd/fe8 = adresses internes
    return v === "::" || v === "::1" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
  }
  // adresse IPv4 (ex. 10.0.0.1) : on découpe en nombres
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // réseau des opérateurs
    (a === 169 && b === 254) ||           // adresses internes des hébergeurs (cloud)
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224                              // multicast et réservées
  );
}

// le nom du site doit mener à une adresse publique (on vérifie la vraie adresse IP, pas seulement le texte)
async function isPublicDestination(url) {
  // d'abord la vérification simple du texte
  if (!isSafeUrl(url)) return false;
  // le nom du serveur (sans crochets)
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  // c'est déjà une adresse IP : on la vérifie directement
  if (net.isIP(host)) return !isPrivateIp(host);
  try {
    // dns.lookup = trouve les vraies adresses IP du nom
    const addresses = await dns.lookup(host, { all: true });
    // every = TOUTES les adresses doivent être publiques
    return addresses.length > 0 && addresses.every((a) => !isPrivateIp(a.address));
  } catch {
    return true; // DNS indisponible ici : fetch fera sa propre recherche (un nom introuvable échouera de toute façon)
  }
}

// télécharge la page d'accueil (avec une limite de temps)
// les redirections sont suivies À LA MAIN (5 max) pour revérifier chaque nouvelle adresse
async function fetchHtml(url) {
  // AbortController = permet d'arrêter la demande
  const controller = new AbortController();
  // après 8 secondes, on arrête
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    // current = l'adresse qu'on visite
    let current = url;
    let res;
    // on suit au maximum 5 redirections
    for (let hop = 0; hop <= 5; hop++) {
      if (!(await isPublicDestination(current))) return null; // adresse interne : on n'y va pas
      // redirect: "manual" = on ne suit pas les redirections tout seul (on vérifie chacune)
      res = await fetch(current, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "User-Agent": "Mozilla/5.0 (compatible; ProspectionBot/1.0)" },
      });
      // 300-399 = redirection : location = la nouvelle adresse
      const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
      // pas de redirection : c'est la vraie page
      if (!location) break;
      current = new URL(location, current).href; // redirection : on revérifie la nouvelle adresse
      if (hop === 5) return null; // trop de redirections
    }
    // le site existe mais bloque les robots (protection anti-bot) -> on ne peut pas juger
    if ([401, 403, 429, 503].includes(res.status)) return { blocked: true };
    if (!res.ok) return null; // 404, 500... -> site cassé
    // on lit le HTML (1,5 Mo maximum)
    const html = (await res.text()).slice(0, MAX_HTML);
    // on renvoie le HTML et l'adresse finale
    return { html, finalUrl: current };
  } catch {
    return null; // site injoignable, trop lent, erreur réseau...
  // finally = s'exécute toujours, même en cas d'erreur
  } finally {
    // on arrête le minuteur
    clearTimeout(timer);
  }
}

// analyse complète d'un commerce -> objet "analysis" enregistré dans businesses
export async function analyzeWebsite(website, country) {
  // 1) pas de site du tout
  if (!website) {
    return { hasWebsite: false, socialOnly: false, whatsappBooking: false, onlineBooking: false };
  }

  // 2) le "site" est en fait une page de réseau social
  // le nom du site (ex. facebook.com)
  const host = hostOf(website);
  // some = est-ce un réseau social (ou un sous-domaine) ?
  if (SOCIAL_HOSTS.some((s) => host === s || host.endsWith("." + s))) {
    const found = findContacts(website, country); // ex. wa.me/33612345678 -> portable
    return {
      contacts: { instagram: host.includes("instagram.com") ? found.instagram : undefined, phone: found.phone },
      hasWebsite: false,
      socialOnly: true,
      whatsappBooking: host.includes("wa.me") || host.includes("whatsapp"),
      onlineBooking: false,
    };
  }

  // 2 bis) le "site" est une page Wolt / Uber Eats : pas de vrai site, mais la commande en ligne existe
  // le site est-il une page Wolt, Uber Eats... ?
  const platformSite = platformsIn(website.toLowerCase());
  if (platformSite.length) {
    return { hasWebsite: false, socialOnly: false, whatsappBooking: false, onlineBooking: true, deliveryPlatforms: platformSite };
  }

  // 3) le site est déjà un outil de réservation (ex. page Booksy)
  // le site est-il une page Booksy, Calendly... ?
  if (BOOKING_TOOLS.some((b) => website.toLowerCase().includes(b))) {
    return { hasWebsite: true, siteReachable: true, onlineBooking: true, whatsappBooking: false, isOutdated: false, outdatedSignals: [], hasSocialLinks: true };
  }

  // adresse dangereuse ou invalide : on la compte comme site cassé
  if (!isSafeUrl(website)) {
    return { hasWebsite: true, siteReachable: false, isOutdated: true, outdatedSignals: ["siteDown"], whatsappBooking: false, onlineBooking: false };
  }

  // 4) on visite le site
  // on télécharge la page
  const page = await fetchHtml(website);
  if (page?.blocked) {
    // on sait seulement que le site existe : pas de point faible compté
    return { hasWebsite: true, siteReachable: true, blockedByBot: true, isOutdated: false, outdatedSignals: [], whatsappBooking: false, onlineBooking: true, hasSocialLinks: true };
  }
  // null = le site ne marche pas
  if (!page) {
    return { hasWebsite: true, siteReachable: false, isOutdated: true, outdatedSignals: ["siteDown"], whatsappBooking: false, onlineBooking: false };
  }

  // on récupère le HTML et l'adresse finale
  const { html, finalUrl } = page;
  // toLowerCase = tout en minuscules (pour chercher plus facilement)
  const lower = html.toLowerCase();

  // le site commence par https (sécurisé) ?
  const https = finalUrl.startsWith("https://");
  // test = est-ce que le modèle est dans la page ?
  const mobileFriendly = VIEWPORT.test(html);
  const oldTech = OLD_TECH.test(html);
  // on récupère toutes les années de copyright plausibles
  const years = [...html.matchAll(COPYRIGHT)].map((m) => Number(m[1])).filter((y) => y > 1990 && y <= new Date().getFullYear());
  // Math.max = la plus récente
  const copyrightYear = years.length ? Math.max(...years) : undefined;

  // la liste des signes de vieux site
  const outdatedSignals = [];
  if (!https) outdatedSignals.push("noHttps");
  if (!mobileFriendly) outdatedSignals.push("notMobile");
  // copyright d'il y a 4 ans ou plus
  if (copyrightYear && copyrightYear <= new Date().getFullYear() - 4) outdatedSignals.push("oldCopyright");
  if (oldTech) outdatedSignals.push("oldTech");

  // contacts : page d'accueil, puis pages contact / mentions légales / à propos si il manque l'email ou le portable
  // let = la variable peut changer
  let contacts = findContacts(html, country);
  // on visite les pages contact du site
  for (const url of findContactPages(html, finalUrl)) {
    // on a déjà l'email et le portable : on s'arrête
    if (contacts.email && contacts.phone) break;
    // continue = on passe à la page suivante
    if (!isSafeUrl(url)) continue;
    const extra = await fetchHtml(url);
    // page vide : on passe
    if (!extra?.html) continue;
    // on cherche les contacts dans cette page
    const more = findContacts(extra.html, country);
    contacts = {
      // || = on garde ce qu'on avait, sinon le nouveau
      email: contacts.email || more.email,
      phone: contacts.phone || more.phone,
      instagram: contacts.instagram || more.instagram,
    };
  }

  // les plateformes de livraison trouvées
  const deliveryPlatforms = platformsIn(lower);
  // réservation en ligne : outil connu, lien de réservation, ou plateforme de livraison
  const onlineBooking = BOOKING_TOOLS.some((b) => lower.includes(b)) || BOOKING_LINK.test(html) || deliveryPlatforms.length > 0;

  // on renvoie toute l'analyse (enregistrée dans le commerce)
  return {
    contacts,
    hasWebsite: true,
    siteReachable: true,
    https,
    mobileFriendly,
    copyrightYear,
    outdatedSignals,
    // vieillot si pas adapté au mobile, ou au moins 2 signes de vieillesse
    isOutdated: !mobileFriendly || outdatedSignals.length >= 2,
    onlineBooking,
    deliveryPlatforms, // ex. ["Wolt", "Uber Eats"]
    // WhatsApp compte seulement s'il n'y a pas déjà une vraie réservation en ligne
    whatsappBooking: !onlineBooking && WHATSAPP.test(html),
    hasSocialLinks: SOCIAL_LINKS.test(html),
  };
}
