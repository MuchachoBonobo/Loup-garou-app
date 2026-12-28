// tests/election.js — L'élection du maire en deux temps (demande d'Alexandre, 2026-12-15) : un village
// tiré au sort chez le MJ seul, les téléphones en attente pendant les discours, puis le MJ ouvre le
// vote. Vérifie aussi « Autre village », le double toucher sur « Lancer le vote », un téléphone et une
// tablette rechargés, la pause, la reprise après un plantage et le mode autonome (vote tout de suite).
// Lancement : npm test (à la suite des autres) ou node tests/election.js
"use strict";
const { sleep, demarrerServeur, arreterServeur, connecter, connecterMJ, attendre, attendrePhase, arrive, ouvrirVoteMaire, validerMaire, compteur } = require("./outils");
const { VILLAGES, tirerVillage } = require("../villages");
const PORT = 3118;
const { check, bilan, arret } = compteur();

(async () => {
  console.log("\n▶ Les villages");
  const noms27 = VILLAGES.map(v => v.nom);
  check("des noms tous différents, qui commencent par « Village »", new Set(noms27).size === VILLAGES.length && noms27.every(n => n.startsWith("Village ")), noms27.length);
  check("chacun a sa phrase", VILLAGES.every(v => v.phrase.length > 20));
  const tires = VILLAGES.map(() => tirerVillage().nom);
  check("aucun ne revient avant que tous soient sortis", new Set(tires).size === VILLAGES.length);
  check("et le tirage continue ensuite", !!tirerVillage());

  let srv = await demarrerServeur(PORT);
  let { mj } = await connecterMJ(PORT);
  const noms = ["Anna", "Bruno", "Chloe", "David", "Emma"];
  const J = {}, recuJoueurs = [], elections = [];
  const suivre = s => s.onAny((e, d, info) => recuJoueurs.push({ e, d: (JSON.stringify(d) || "") + (info ? JSON.stringify(info) : "") }));
  let joueurs = [];
  const suivreMJ = s => { s.on("players", p => { joueurs = p; }); s.on("electionMaire", e => elections.push(e)); };
  suivreMJ(mj);
  for (const n of noms) { J[n] = await connecter(PORT, n); suivre(J[n]); }
  await sleep(600);
  const id = n => (joueurs.find(p => p.name === n) || {}).id;
  const dernier = () => elections[elections.length - 1] || {};

  console.log("\n▶ Les discours : le village chez le MJ seul, le vote fermé");
  const composition = { loup: 1, conseil: false, autoMode: false, mjPilotedDay: true };
  mj.emit("assignRoles", composition);
  await attendrePhase(mj, "mayorVote");
  await sleep(300);
  const premier = dernier().village;
  check("le MJ reçoit un village et sa phrase, vote fermé", !!premier && noms27.includes(premier.nom) && dernier().ouvert === false, dernier());
  J.Anna.emit("voteMayor", id("Bruno"));
  J.Anna.emit("mjOuvrirVoteMaire");
  J.Anna.emit("mjAutreVillage");
  J.Anna.emit("mjVillageClassique");
  await sleep(400);
  check("un vote avant l'ouverture est ignoré", !recuJoueurs.some(x => x.e === "mayorVoted"));
  check("un joueur ne peut ni ouvrir le vote ni changer de village", !recuJoueurs.some(x => x.e === "voteMaireOuvert") && dernier().village.nom === premier.nom);
  mj.emit("lockMayorVote");
  await sleep(300);
  check("« Valider » avant l'ouverture est ignoré", !recuJoueurs.some(x => x.e === "newMayor" && x.d !== "null"));
  mj.emit("mjVillageClassique");
  await sleep(300);
  check("« Village classique » : plus de thème ni de question, vote toujours fermé", dernier().village.nom === "Village classique" && !dernier().village.phrase && dernier().ouvert === false, dernier());
  mj.emit("mjAutreVillage");
  await sleep(300);
  const second = dernier().village;
  check("« Autre village » en donne un autre", noms27.includes(second.nom) && second.nom !== premier.nom, second.nom);

  console.log("\n▶ Rechargements pendant les discours");
  J.Emma.disconnect();
  await sleep(200);
  J.Emma = await connecter(PORT);
  const retour = attendre(J.Emma, "reconnected", 4000);
  suivre(J.Emma); J.Emma.emit("register", "Emma");
  const etatEmma = await retour;
  check("un téléphone rechargé retrouve l'attente", etatEmma.phase === "mayorVote" && etatEmma.voteMaireOuvert === false, etatEmma.voteMaireOuvert);
  const tablette2 = await connecterMJ(PORT);
  mj.disconnect(); mj = tablette2.mj; suivreMJ(mj);
  check("une tablette rechargée retrouve son village", !!tablette2.etat.election && tablette2.etat.election.village.nom === second.nom && !tablette2.etat.election.ouvert, tablette2.etat.election);
  await sleep(300);

  console.log("\n▶ Plantage pendant les discours");
  await sleep(5500);   // une sauvegarde toutes les 5 s
  await arreterServeur(srv, { brutal: true, garderDossier: true });
  srv = await demarrerServeur(PORT, { viderDossier: false });
  mj = (await connecterMJ(PORT, { reprise: true })).mj; suivreMJ(mj);
  elections.length = 0;
  mj.emit("acceptCrashRecovery");
  await sleep(500);
  check("le même village après la reprise, vote toujours fermé", dernier().village && dernier().village.nom === second.nom && dernier().ouvert === false, dernier());
  for (const n of noms) { J[n].disconnect(); J[n] = await connecter(PORT, n); suivre(J[n]); }
  await sleep(600);

  console.log("\n▶ Le MJ ouvre le vote");
  mj.emit("pauseGame"); await sleep(200);
  mj.emit("mjOuvrirVoteMaire"); await sleep(300);
  check("pas pendant une pause", dernier().ouvert === false);
  mj.emit("resumeGame"); await sleep(200);
  const ouverts = noms.map(n => arrive(attendre(J[n], "voteMaireOuvert", 3000)));
  await ouvrirVoteMaire(mj);
  check("tous les téléphones sont prévenus", (await Promise.all(ouverts)).every(Boolean));
  mj.emit("lockMayorVote");   // double toucher : le même bouton vient de changer de rôle
  await sleep(400);
  const elu = () => recuJoueurs.some(x => x.e === "newMayor" && x.d !== "null" && !x.d.startsWith("null"));
  check("un double toucher ne valide pas une urne vide", !elu());
  mj.emit("mjAutreVillage");
  mj.emit("mjVillageClassique");
  await sleep(200);
  check("le village ne change plus pendant le vote", dernier().village.nom === second.nom && dernier().ouvert === true);
  noms.forEach(n => J[n].emit("voteMayor", n === "Bruno" ? id("Anna") : id("Bruno")));
  await sleep(300);
  J.Emma.disconnect(); await sleep(200);
  J.Emma = await connecter(PORT);
  const retour2 = attendre(J.Emma, "reconnected", 4000);
  suivre(J.Emma); J.Emma.emit("register", "Emma");
  check("un téléphone rechargé pendant le vote peut voter", (await retour2).voteMaireOuvert === true);
  const maireP = attendre(mj, "newMayor", 5000, m => !!m);
  await validerMaire(mj);
  check("le maire élu est celui des voix", await maireP === id("Bruno"));
  await sleep(200);
  const annonces = recuJoueurs.filter(x => x.e === "newMayor" && x.d.includes(id("Bruno")));
  check("sa carte nomme le village sur tous les téléphones", annonces.length === noms.length && annonces.every(x => x.d.includes(second.nom)), annonces);

  const fuites = recuJoueurs.filter(x => VILLAGES.some(v => (x.e !== "newMayor" && x.d.includes(v.nom)) || x.d.includes(v.phrase)));
  check("rien d'autre du village vers un téléphone, jamais sa question", fuites.length === 0, fuites[0]);
  check("ni le message de la tablette", !recuJoueurs.some(x => x.e === "electionMaire"));

  console.log("\n▶ Partie relancée, puis sans MJ");
  await attendre(mj, "nuitEnAttente", 9000);
  elections.length = 0;
  mj.emit("assignRoles", composition);
  await attendrePhase(mj, "mayorVote"); await sleep(300);
  // Peut-être le même village (1 chance sur 27) : le serveur a redémarré plus haut, son paquet est neuf
  check("nouvelle partie : un village tiré au sort, vote fermé", !!dernier().village.phrase && dernier().ouvert === false, dernier());
  mj.emit("mjVillageClassique"); await sleep(200);
  recuJoueurs.length = 0;
  mj.emit("maireAuSort");
  check("« Tirer au sort » marche avant l'ouverture du vote", await arrive(attendre(mj, "newMayor", 3000, m => !!m)));
  await sleep(200);
  check("village classique : aucun téléphone ne reçoit de nom de village", elu() && !recuJoueurs.some(x => x.d.includes("Village ")), recuJoueurs.filter(x => x.e === "newMayor"));
  await attendre(mj, "nuitEnAttente", 9000);
  const auto = arrive(attendre(J.Anna, "voteMaireOuvert", 4000));
  elections.length = 0;
  mj.emit("assignRoles", { ...composition, autoMode: true, mjPilotedDay: false });
  check("mode autonome : le vote s'ouvre tout seul", await auto);
  check("et sans village (personne ne le lirait)", !dernier().village, dernier());

  const code = bilan();
  await arreterServeur(srv);
  process.exit(code);
})().catch(arret);
