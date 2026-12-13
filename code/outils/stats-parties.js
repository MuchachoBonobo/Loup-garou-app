// outils/stats-parties.js — Statistiques des parties, relues dans le journal du serveur (logs/AAAA-MM-JJ.log).
//
// Le serveur écrit déjà tout ce qu'il faut, à la seconde près (logger.js) : début de partie
// (assignAndStart, nombre de joueurs et rôles), chaque changement de phase, chaque mort (rôle,
// cause), chaque vote du jour, chaque évènement du Conseil, la victoire. Cet outil ne fait que
// relire : il ne touche ni au jeu ni au journal.
//
// Usage (depuis code/) :
//   node outils/stats-parties.js                         tous les journaux de logs/
//   node outils/stats-parties.js logs/2026-12-12.log     un journal précis (PC ou copie de la tablette)
//   node outils/stats-parties.js --depuis "2026-12-12 19:00"   seulement les parties commencées après
//   node outils/stats-parties.js --min 5                 ignorer les parties de moins de 5 min (défaut 3 :
//                                                        les tests automatiques durent quelques secondes)
//   node outils/stats-parties.js --robots               garder les parties jouées avec des robots
//   node outils/stats-parties.js --json                  le détail brut, pour un tableau
//
// Limites connues : la pause du MJ n'est pas écrite au journal (son temps compte dans la phase en
// cours) ; si des tests tournent sur le même ordinateur pendant une vraie partie, leurs lignes se
// mélangent au journal (les parties de test, très courtes et à prénoms « s1_… », sont écartées).
"use strict";
const fs = require("fs");
const path = require("path");

// ---- Arguments ----
const args = process.argv.slice(2);
const option = (nom) => { const i = args.indexOf(nom); return i >= 0 ? args.splice(i, 2)[1] : null; };
const drapeau = (nom) => { const i = args.indexOf(nom); if (i >= 0) { args.splice(i, 1); return true; } return false; };
const depuis = option("--depuis");
const minMinutes = Number(option("--min") ?? 3);
const enJson = drapeau("--json");
const avecRobots = drapeau("--robots");   // garder les parties jouées avec des robots (🤖 Bot)
const LOGS = path.join(__dirname, "..", "logs");
const fichiers = args.length ? args : (fs.existsSync(LOGS) ? fs.readdirSync(LOGS).filter(f => f.endsWith(".log")).sort().map(f => path.join(LOGS, f)) : []);
const tDepuis = depuis ? new Date(depuis.replace(" ", "T")).getTime() : null;
if (depuis && Number.isNaN(tDepuis)) { console.error(`Date illisible : « ${depuis} » (attendu : "2026-12-12 19:00")`); process.exit(1); }

// ---- Familles de phases ----
const NUIT = new Set(["wolves", "nightPause", "witch", "seer", "cupid", "lovers", "amoureux", "sisters", "salvateur", "corbeau", "petiteFille"]);
function famille(phase) {
  if (NUIT.has(phase)) return "nuit";
  return { mayorVote: "election", day: "debat", crepuscule: "crepuscule", chasseur: "chasseur", mayorTransfer: "echarpe" }[phase] || phase;
}
const LIBELLES = {
  election: "Élection du maire", nuit: "Nuits", debat: "Débats du jour", vote: "Votes du jour",
  crepuscule: "Crépuscules (avant « Lancer la nuit »)", chasseur: "Tirs du Chasseur", echarpe: "Transmissions d'écharpe",
};
const CAMPS = { village: "Village", villagers: "Village", wolves: "Loups", lovers: "Amoureux", ange: "Ange" };

// ---- Lecture ----
const LIGNE = /^\[(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})\] \[(\w+)\] (.*)$/;
const parties = [];
let p = null;           // partie en cours de lecture

function fermer(t, fin) {
  if (!p) return;
  if (p.phase) p.temps[famille(p.phase)] = (p.temps[famille(p.phase)] || 0) + (t - p.tPhase);
  if (p.voteDebut) { p.temps.vote = (p.temps.vote || 0) + (t - p.voteDebut); p.temps.debat -= (t - p.voteDebut); }
  p.fin = t; p.finTexte = fin;
  p.dureeMin = (p.fin - p.debut) / 60000;
  parties.push(p); p = null;
}

for (const fichier of fichiers) {
  const lignes = fs.readFileSync(fichier, "utf8").split(/\r?\n/);
  for (const l of lignes) {
    const m = LIGNE.exec(l);
    if (!m) continue;
    const t = new Date(`${m[1]}T${m[2]}`).getTime();
    const msg = m[4];
    let r;
    if ((r = /^assignAndStart players=(\d+) config= (.*)$/.exec(msg))) {
      if (p) fermer(t, "interrompue par une nouvelle partie");
      let config = {};
      try { config = JSON.parse(r[2]); } catch { /* config illisible : on garde le reste */ }
      p = { debut: t, joueurs: Number(r[1]), config, temps: {}, phase: null, tPhase: t, nuits: 0, votes: 0,
            morts: [], evenements: [], vainqueur: null, voteDebut: null, test: false, robots: false, reprise: false };
      continue;
    }
    if (!p) continue;
    if (msg.startsWith("=== serveur démarré")) { fermer(t, "serveur arrêté ou redémarré"); continue; }
    if (msg.startsWith("reprise après plantage ACCEPTÉE")) { p.reprise = true; continue; }
    if ((r = /^setPhase (\S+) -> (\S+)$/.exec(msg))) {
      const [, de, vers] = r;
      if (p.phase) p.temps[famille(p.phase)] = (p.temps[famille(p.phase)] || 0) + (t - p.tPhase);
      if (NUIT.has(vers) && !NUIT.has(de)) p.nuits++;
      p.phase = vers; p.tPhase = t;
      if (vers === "lobby") fermer(t, p.vainqueur ? "victoire" : "retour au salon sans vainqueur");
      continue;
    }
    if ((r = /^startDayVote mode=(\S+)/.exec(msg))) { p.votes++; p.voteDebut = t; continue; }
    if (/^(resolveDayVote|depouillement|mainLevee)/.test(msg) && p.voteDebut) {
      const d = t - p.voteDebut;
      p.temps.vote = (p.temps.vote || 0) + d; p.temps.debat = (p.temps.debat || 0) - d; p.voteDebut = null;
      continue;
    }
    if ((r = /^killPlayer (.+?) \(role=([^)]*)\) cause=(\S+)/.exec(msg))) {
      if (/^s\d+_/.test(r[1])) p.test = true;
      if (r[1].includes("Bot ")) p.robots = true;
      p.morts.push({ minute: Math.round((t - p.debut) / 60000), nom: r[1], role: r[2], cause: r[3] });
      continue;
    }
    if ((r = /^applyCouncilEvent (\S+) - (.*)$/.exec(msg))) { p.evenements.push(r[2]); continue; }
    if ((r = /^checkVictory .*"camp":"(\w+)"/.exec(msg))) { p.vainqueur = r[1]; continue; }
  }
}
if (p) fermer(p.tPhase, "journal terminé en pleine partie");

// ---- Tri ----
const retenues = parties.filter(x => !x.test && (avecRobots || !x.robots) && x.dureeMin >= minMinutes && (tDepuis === null || x.debut >= tDepuis));

if (enJson) { console.log(JSON.stringify(retenues, null, 2)); process.exit(0); }

// ---- Affichage ----
const hm = (t) => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const jour = (t) => new Date(t).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const mn = (ms) => { const s = Math.round((ms || 0) / 1000); return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")}`; };
const roles = (c) => Object.entries(c).filter(([k, v]) => typeof v === "number" && v > 0).map(([k, v]) => v > 1 ? `${k} ×${v}` : k).join(", ");

console.log(`${retenues.length} partie(s) retenue(s) sur ${parties.length} lue(s)` +
  (depuis ? `, commencées après ${depuis}` : "") + `, de ${minMinutes} min ou plus, tests${avecRobots ? "" : " et parties de robots"} écartés.\n`);

retenues.forEach((x, i) => {
  console.log(`— Partie ${i + 1} : ${jour(x.debut)}, ${hm(x.debut)} → ${hm(x.fin)}, ${Math.round(x.dureeMin)} min`);
  console.log(`  ${x.joueurs} joueurs ; rôles : ${roles(x.config) || "?"}${x.config.autoMode ? " ; mode autonome" : ""}`);
  console.log(`  Fin : ${x.vainqueur ? "victoire — " + (CAMPS[x.vainqueur] || x.vainqueur) : x.finTexte}${x.reprise ? " (reprise après plantage)" : ""}`);
  console.log(`  ${x.nuits} nuit(s), ${x.votes} vote(s) du jour, ${x.morts.length} mort(s)`);
  for (const [cle, lib] of Object.entries(LIBELLES)) if (x.temps[cle] > 0) console.log(`    ${lib.padEnd(40)} ${mn(x.temps[cle])}`);
  if (x.morts.length) console.log(`  Morts : ${x.morts.map(d => `${d.nom} (${d.role}, ${d.cause}, ${d.minute}e min)`).join(" ; ")}`);
  if (x.evenements.length) console.log(`  Évènements du Conseil : ${x.evenements.join(" ; ")}`);
  console.log("");
});

if (retenues.length > 1) {
  const moy = (f) => retenues.reduce((s, x) => s + f(x), 0) / retenues.length;
  console.log("=== Moyennes ===");
  console.log(`  Durée d'une partie : ${Math.round(moy(x => x.dureeMin))} min (de ${Math.round(Math.min(...retenues.map(x => x.dureeMin)))} à ${Math.round(Math.max(...retenues.map(x => x.dureeMin)))})`);
  console.log(`  Joueurs : ${moy(x => x.joueurs).toFixed(1)} ; nuits : ${moy(x => x.nuits).toFixed(1)} ; votes du jour : ${moy(x => x.votes).toFixed(1)}`);
  for (const [cle, lib] of Object.entries(LIBELLES)) {
    const total = moy(x => x.temps[cle] || 0);
    if (total > 0) console.log(`    ${lib.padEnd(40)} ${mn(total)} par partie`);
  }
  const victoires = {};
  retenues.forEach(x => { const k = x.vainqueur ? (CAMPS[x.vainqueur] || x.vainqueur) : "sans vainqueur"; victoires[k] = (victoires[k] || 0) + 1; });
  console.log(`  Victoires : ${Object.entries(victoires).map(([k, v]) => `${k} ${v}`).join(", ")}`);
}
