// public/js/quete.js — LA QUÊTE DU PREMIER JOUR, Les Messagers muets (2026-12-16) : ce que montrent les
// téléphones et la tablette du MJ. Le serveur (quete.js) envoie à chacun sa vue ; le mot ne part qu'à
// celui qui va le mimer, le temps de le lire, et la tablette n'en reçoit aucun. Que l'essentiel à l'écran (Alexandre).
//
// queteTelephone(conteneur, vue, outils) · queteTablette(conteneur, vue, outils) · queteArret(conteneur)
//   outils.photoDe(nom) ; téléphone : repondre(mot), listerRecompense(zone, idBouton, recompense),
//   valider(), vu() ; tablette : pastille(nom)
// Dépend de communs.js : avatarJoueur, emojiDuRole, nomDuRole.
/* global avatarJoueur, emojiDuRole, nomDuRole */
/* exported queteTelephone, queteTablette, queteArret, queteAction */
"use strict";
const queteEchap = t => String(t == null ? "" : t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const queteNoms = noms => noms.length <= 1 ? (noms[0] || "") : noms.slice(0, -1).join(", ") + " et " + noms[noms.length - 1];
const QUETE_TEMPS = `<div class="quete-temps"><span></span></div><div class="quete-sec"></div>`;

// Le temps qui reste, compté depuis la réception (les horloges diffèrent) ; figé pendant la pause
function queteChrono(conteneur, v) {
  clearInterval(conteneur._chrono);
  const barre = conteneur.querySelector(".quete-temps span"), sec = conteneur.querySelector(".quete-sec");
  if (v.restantMs === null || !sec) return;
  const fin = Date.now() + v.restantMs;
  const maj = () => {
    const ms = v.enPause ? v.restantMs : Math.max(0, fin - Date.now());
    if (barre) barre.style.width = Math.min(100, 100 * ms / v.dureeMs) + "%";
    sec.textContent = Math.ceil(ms / 1000) + " s";
  };
  maj();
  if (!v.enPause) conteneur._chrono = setInterval(maj, 200);
}
function queteArret(conteneur) { clearInterval(conteneur._chrono); conteneur.innerHTML = ""; }

function queteVisages(noms, photoDe, taille) {
  const t = taille || (noms.length === 1 ? 120 : noms.length === 2 ? 96 : 80);
  return `<div class="quete-visages">${noms.map(n => `<div>${avatarJoueur(n, photoDe(n), t)}<div class="titre quete-titre">${queteEchap(n)}</div></div>`).join("")}</div>`;
}
// Ce que le maire a appris, pareil chez lui et chez le MJ
function queteReponse(type, r, photoDe) {
  if (type === "regard") return queteVisages(r.noms, photoDe) + `<div class="titre quete-titre">${emojiDuRole(r.role)} ${queteEchap(nomDuRole(r.role))}</div>`;
  return queteVisages(r.noms, photoDe) + (type === "enquete"
    ? `<div class="titre quete-titre ${r.auMoinsUnLoup ? "quete-sang" : "quete-vert"}">${r.auMoinsUnLoup ? "🐺 Au moins un loup" : "✨ Aucun loup"}</div>`
    : `<div class="titre quete-titre">🛡️ À l'abri des loups cette nuit</div>`);
}

const QUETE_CHOIX_DU_MAIRE = {
  enquete:    ["🔎 Désigne 3 joueurs", "Y a-t-il un loup parmi eux ?"],
  regard:     ["👁️ Désigne 2 joueurs", "Tu verras le rôle de l'un des deux"],
  protection: ["🛡️ Qui protèges-tu cette nuit ?", ""],
};
function queteTelephone(conteneur, v, o) {
  const petit = t => `<div class="quete-petit">${queteEchap(t)}</div>`, titre = (t, c = "") => `<div class="titre quete-titre ${c}">${queteEchap(t)}</div>`;
  const eux = v.partenaires, plusieurs = eux.length > 1;
  let h = "";
  if (v.etape === "groupes" || v.etape === "echange") h = petit(plusieurs ? "Tes partenaires" : "Ton partenaire") + queteVisages(eux, o.photoDe);
  else if (v.etape === "lecture" && v.jeMime) h = petit("Retiens ce mot, tu vas le mimer à " + queteNoms(eux)) + `<div class="titre quete-mot${v.mot.length > 11 ? " long" : ""}">${queteEchap(v.mot)}</div>` + QUETE_TEMPS;
  else if (v.etape === "lecture") h = avatarJoueur(v.mime, o.photoDe(v.mime), 120) + titre(v.mime + " découvre son mot") + QUETE_TEMPS;
  else if (v.etape === "mime" && v.jeMime) h = `<div class="quete-seul">${QUETE_TEMPS}</div>`;   // que le temps (Alexandre, 2027-01-01)
  else if (v.etape === "mime") h = avatarJoueur(v.mime, o.photoDe(v.mime), 120) + titre("Regarde " + v.mime) + QUETE_TEMPS;
  else if (v.etape === "choix" && v.jeMime) h = petit(queteNoms(eux) + (plusieurs ? " choisissent…" : " choisit…")) + queteVisages(eux, o.photoDe) + QUETE_TEMPS;
  else if (v.etape === "choix") h = titre("Quel était le mot ?") + `<div class="quete-mots">${v.choix.map(m => `<button class="${m === v.reponse ? "pris" : ""}" ${v.reponse ? "disabled" : ""}>${queteEchap(m)}</button>`).join("")}</div>` + QUETE_TEMPS;
  else if (v.etape === "recompense" && v.recompense) {
    const [t, p] = QUETE_CHOIX_DU_MAIRE[v.recompense.type];
    h = titre(t) + (p ? petit(p) : "") + `<div id="queteListe"></div><button id="queteValider" class="quete-bouton">Valider</button>` + QUETE_TEMPS;
  }
  else if (v.etape === "fin" && v.recompense && !o.dejaVu) h = queteReponse(v.recompense.type, v.recompense.reponse, o.photoDe) + `<button class="quete-bouton" id="queteVu">OK, j'ai vu ✓</button>`;
  else h = queteVisages(eux, o.photoDe) + titre(v.reussi ? "Réussi" : "Raté", v.reussi ? "quete-vert" : "quete-sang");
  conteneur.innerHTML = `<div class="quete-scene">${h}</div>`;
  if (v.etape === "choix" && !v.jeMime) conteneur.querySelectorAll(".quete-mots button").forEach((b, i) => { b.onclick = () => o.repondre(v.choix[i]); });
  if (v.etape === "recompense" && v.recompense) {
    o.listerRecompense(document.getElementById("queteListe"), "queteValider", v.recompense);
    document.getElementById("queteValider").onclick = o.valider;
  }
  const vu = document.getElementById("queteVu");
  if (vu) vu.onclick = o.vu;
  queteChrono(conteneur, v);
}

function queteTablette(conteneur, v, o) {
  const titre = (t, c = "") => `<div class="titre quete-titre ${c}">${queteEchap(t)}</div>`;
  const joueur = (n, plus = "") => `<span>${avatarJoueur(n, o.photoDe(n), 34)}${o.pastille(n)}${queteEchap(n)}${plus}</span>`;
  // Une case par groupe : `qui(g)` ses joueurs à montrer, puis ✓ ou ✗ au résultat
  const groupes = (qui, fin = false) => `<div class="quete-groupes">${v.groupes.map(g => `<div class="quete-groupe${fin ? g.reussi ? " reussi" : " rate" : ""}"><div>${qui(g)}</div>${fin ? `<strong>${g.reussi ? "✓" : "✗"}</strong>` : ""}</div>`).join("")}</div>`;
  const tous = g => g.noms.map(n => joueur(n)).join("");
  const gain = `<div class="quete-gain"><b>${queteEchap(v.recompense.titre)}</b>${queteEchap(v.recompense.regle)}</div>`;
  let h = "";
  if (v.etape === "annonce") h = titre(v.titre) + `<div class="quete-phrase">« ${queteEchap(v.phrase)} »</div><div class="quete-petit">À gagner</div>` + gain;
  else if (v.etape === "groupes" || v.etape === "echange") h = titre(v.titre) + groupes(tous);
  else if (v.etape === "lecture") h = titre("Ils découvrent leur mot") + groupes(g => joueur(g.mime)) + `<div class="quete-sec"></div>`;
  else if (v.etape === "mime") h = titre("Ils miment") + groupes(g => joueur(g.mime)) + `<div class="quete-sec"></div>`;
  else if (v.etape === "choix") h = titre("Ils choisissent") + groupes(g => g.noms.filter(n => n !== g.mime).map(n => joueur(n, g.repondu.includes(n) ? " ✓" : "")).join("")) + `<div class="quete-sec"></div>`;
  else if (v.etape === "resultat") h = titre(v.gagnee ? "Quête gagnée" : "Quête perdue", v.gagnee ? "quete-vert" : "quete-sang")
    + groupes(tous, true) + (v.gagnee ? gain : "");
  else if (v.etape === "recompense") h = titre(`👑 ${v.maire} choisit…`) + gain + `<div class="quete-sec"></div>`;
  else if (v.etape === "fin") h = `<div class="quete-petit">${queteEchap(v.recompense.titre)}</div>` + (v.reponse ? queteReponse(v.recompense.type, v.reponse, o.photoDe) : titre("Pas de choix : récompense perdue"));
  conteneur.innerHTML = `<div class="quete-scene">${h}</div>`;
  queteChrono(conteneur, v);
}
// Le gros bouton du MJ à cette étape, ou null (étape chronométrée)
function queteAction(v) {
  return { annonce: "▶ Lancer la quête", groupes: "▶ Premier mot", echange: "▶ Second mot", fin: "🌙 Lancer la nuit",
    resultat: v.gagnee ? `👑 Donner la récompense à ${v.maire}` : "🌙 Lancer la nuit" }[v.etape] || null;
}
