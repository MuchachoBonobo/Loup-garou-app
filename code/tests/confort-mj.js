// tests/confort-mj.js — Le confort du MJ (demandes d'Alexandre après la soirée du 2026-12-12) :
// le maire tiré au sort par le MJ, et les prénoms de ceux qui se réveillent envoyés avec chaque
// étape de nuit (carte « ▶ » de la tablette) : Cupidon, les deux Amoureux, le Loup, la Voyante ;
// et après une tablette rechargée en pleine pause de nuit.
// Lancement : npm run test:rythme (après tests/annonces-mj.js) ou node tests/confort-mj.js
"use strict";
const { sleep, demarrerServeur, arreterServeur, connecter, connecterMJ, attendre, attendrePhase, compteur } = require("./outils");
const PORT = 3114;
const { check, bilan, arret } = compteur();

(async () => {
  const srv = await demarrerServeur(PORT);
  const { mj } = await connecterMJ(PORT);
  const etapes = [];
  mj.on("etapeNuitEnAttente", d => etapes.push(d));
  const maires = [];
  mj.on("newMayor", (id, info) => maires.push({ id, info }));

  const noms = ["Anna", "Bruno", "Chloe", "David", "Emma", "Fanny"];
  const J = {};
  for (const n of noms) {
    const s = await connecter(PORT);
    J[n] = { s, role: null, maire: [] };
    s.on("yourRole", d => { J[n].role = d.role; });
    s.on("newMayor", (id, info) => J[n].maire.push({ id, info }));
    s.emit("register", n);
  }
  let joueurs = [];
  mj.on("players", p => { joueurs = p; });
  await sleep(800);
  const id = n => (joueurs.find(p => p.name === n) || {}).id;

  mj.emit("assignRoles", { cupidon: 1, voyante: 1, loup: 1, conseil: false, autoMode: false, mjPilotedDay: true });
  await attendrePhase(mj, "mayorVote");
  await sleep(600);
  const role = r => noms.filter(n => J[n].role === r);
  const [cupidon] = role("Cupidon"), [loup] = role("Loup"), [voyante] = role("Voyante");
  console.log(`  (Cupidon ${cupidon}, Loup ${loup}, Voyante ${voyante})`);

  console.log("\n▶ Maire tiré au sort par le MJ, personne n'ayant voté");
  J.Anna.s.emit("maireAuSort");   // un joueur n'a pas ce bouton : ignoré
  await sleep(500);
  check("un joueur ne peut pas tirer le maire au sort", maires.length === 0, maires);
  mj.emit("maireAuSort");
  await attendre(mj, "newMayor", 3000);
  await sleep(300);
  const tire = maires[0] || {};
  check("le MJ reçoit le maire, marqué « tiré au sort »", !!tire.id && !!(tire.info && tire.info.auSort), tire);
  check("le maire tiré est un joueur de la partie", noms.map(id).includes(tire.id), tire.id);
  check("les téléphones reçoivent le même maire", noms.every(n => J[n].maire.length === 1 && J[n].maire[0].id === tire.id));
  mj.emit("maireAuSort");   // second clic pendant l'annonce : rien ne change
  await sleep(500);
  check("un second tirage ne change pas le maire", maires.length === 1, maires.length);

  console.log("\n▶ La nuit : qui se réveille, sur la carte « ▶ » du MJ");
  await attendre(mj, "nuitEnAttente", 9000);
  mj.emit("mjLancerNuit");
  await sleep(600);
  let e = etapes[etapes.length - 1] || {};
  check("Cupidon : son prénom", e.etape === "cupid" && JSON.stringify(e.joueurs) === JSON.stringify([cupidon]), e);
  mj.emit("mjEtapeSuivante");
  await attendrePhase(mj, "cupid");
  const amoureux = noms.filter(n => n !== cupidon).slice(0, 2);
  J[cupidon].s.emit("cupidChoice", amoureux.map(id));
  await sleep(800);
  e = etapes[etapes.length - 1] || {};
  check("Amoureux : les deux prénoms choisis par Cupidon", e.etape === "amoureux" && [...(e.joueurs || [])].sort().join() === [...amoureux].sort().join(), e);

  console.log("\n▶ Tablette rechargée pendant la pause : la carte revient avec les prénoms");
  const { mj: mj2, etat } = await connecterMJ(PORT);
  const en = etat && etat.etapeNuit;
  check("reprise : étape et prénoms renvoyés", !!en && en.etape === "amoureux" && (en.joueurs || []).length === 2, en);
  mj2.on("etapeNuitEnAttente", d => etapes.push(d));
  mj2.emit("mjEtapeSuivante");
  await attendrePhase(mj2, "amoureux");
  await attendre(mj2, "etapeNuitEnAttente", 20000);   // les 15 s des Amoureux, puis la pause
  e = etapes[etapes.length - 1] || {};
  check("Loups : le prénom du loup", e.etape === "wolves" && JSON.stringify(e.joueurs) === JSON.stringify([loup]), e);
  mj2.emit("mjEtapeSuivante");
  await attendrePhase(mj2, "wolves");
  J[loup].s.emit("voteWolf", id(noms.find(n => n !== loup && n !== voyante)));
  await sleep(400);
  mj2.emit("lockWolfVotes");
  await attendre(mj2, "etapeNuitEnAttente", 5000);
  e = etapes[etapes.length - 1] || {};
  check("Voyante : son prénom", e.etape === "seer" && JSON.stringify(e.joueurs) === JSON.stringify([voyante]), e);

  [mj, mj2, ...noms.map(n => J[n].s)].forEach(s => s.close());
  await arreterServeur(srv, { brutal: true });
  process.exit(bilan());
})().catch(arret);
