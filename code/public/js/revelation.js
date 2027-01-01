// public/js/revelation.js — LA RÉVÉLATION des votes du jour (2026-12-13), commune aux téléphones et à
// la tablette du MJ. Après un vote caché (on n'a vu que qui votait), tous les votes s'affichent
// ensemble quelques secondes, regroupés par accusé : une ligne par accusé, et chaque voix est le
// visage de celui qui a voté (choix d'Alexandre : « lignes de visages ») ; la ligne la plus longue
// saute aux yeux. Les 2 voix du Corbeau sont des plumes au bout de la ligne de sa cible ; le vote
// anonyme (jeu autonome) montre des silhouettes, jamais qui. Le verdict suit sur la carte habituelle.
//
// creerRevelation(conteneur, photoDe) → { afficher(donnees), fermer() }
//   donnees (serveur, votes.etatRevelation) : { groupes: [{ cible, votants?, nb, corbeau }], absents,
//   anonyme, egalite, maireTranche, dureeMs, restantMs, enPause }
// Dépend de communs.js : avatarJoueur(nom, photo, taille, gris).
/* global avatarJoueur */
/* exported creerRevelation */
"use strict";
function creerRevelation(conteneur, photoDe) {
  const echapper = t => String(t == null ? "" : t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const photo = nom => (photoDe ? photoDe(nom) : null);
  const plume = t => `<div class="rev-plume" style="width:${t}px;height:${t}px;font-size:${Math.round(t * 0.5)}px">🪶</div>`;
  const silhouette = t => `<div class="rev-silhouette" style="width:${t}px;height:${t}px;font-size:${Math.round(t * 0.55)}px">👤</div>`;

  function afficher(d) {
    if (!conteneur || !d) return;
    const groupes = d.groupes || [];
    const voix = g => (g.nb || 0) + (g.corbeau || 0);
    const max = Math.max(0, ...groupes.map(voix));   // le serveur les trie, la plus forte en premier
    // Plus il y a d'accusés, plus les visages rapetissent : tout tient sur un écran
    const n = groupes.length, tCible = n <= 3 ? 56 : n <= 5 ? 48 : 40, tVoix = n <= 3 ? 36 : n <= 5 ? 32 : 28;
    let h = `<div class="rev-titre">🗳️ Les votes du village</div>`
      + `<div class="rev-chrono"><span></span></div>`;
    if (d.egalite) h += `<div class="rev-egalite">⚖️ Égalité${d.maireTranche ? ", le maire tranche" : ""}</div>`;
    h += `<div class="rev-lignes">`;
    groupes.forEach(g => {
      const visages = d.anonyme
        ? Array.from({ length: g.nb || 0 }, () => silhouette(tVoix)).join("")
        : (g.votants || []).map(v => avatarJoueur(v, photo(v), tVoix)).join("");
      const plumes = g.corbeau ? Array.from({ length: g.corbeau }, () => plume(tVoix)).join("") : "";
      const noms = !d.anonyme && (g.votants || []).length
        ? `<div class="rev-noms">${(g.votants || []).map(echapper).join(", ")}${g.corbeau ? " + 🪶 Corbeau" : ""}</div>`
        : g.corbeau ? `<div class="rev-noms">🪶 Corbeau</div>` : "";
      h += `<div class="rev-ligne${voix(g) === max ? " rev-tete" : ""}">`
        + `<div class="rev-cible">${avatarJoueur(g.cible, photo(g.cible), tCible)}<div class="rev-nom">${echapper(g.cible)}</div></div>`
        + `<div class="rev-droite"><div class="rev-visages">${visages}${plumes}<span class="rev-compte">${voix(g)}</span></div>${noms}</div>`
        + `</div>`;
    });
    h += `</div>`;
    if ((d.absents || []).length) h += `<div class="rev-absents">Pas voté : ${d.absents.map(echapper).join(", ")}</div>`;
    conteneur.innerHTML = h;
    // Le temps qui reste, en barre qui se vide (figée pendant la pause)
    const barre = conteneur.querySelector(".rev-chrono span");
    const part = d.dureeMs ? Math.max(0, Math.min(1, d.restantMs / d.dureeMs)) : 0;
    barre.style.width = (part * 100) + "%";
    if (!d.enPause && d.restantMs > 0) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        barre.style.transition = `width ${d.restantMs}ms linear`;
        barre.style.width = "0%";
      }));
    }
  }
  function fermer() { if (conteneur) conteneur.innerHTML = ""; }
  return { afficher, fermer };
}
