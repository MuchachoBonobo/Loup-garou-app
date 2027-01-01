// tests/vote-cache.js — Le vote du jour caché, puis la Révélation (demande d'Alexandre, 2026-12-13).
// 7 joueurs (1 loup, 1 Corbeau) : le loup tue la nuit, le Corbeau marque un joueur ; le jour, à 6
// vivants, le vote est caché (on voit seulement qui a voté, MJ compris), puis tous les votes
// s'affichent ensemble, regroupés par accusé (les 2 voix du Corbeau en plus), avant le verdict.
// Vérifie aussi la pause pendant la Révélation, un téléphone qui se reconnecte pendant ce temps, et que
// la carte du verdict remplace les votes sans rien entre les deux (Alexandre, 2027-01-01).
// Lancement : npm run test:rythme (après tests/confort-mj.js) ou node tests/vote-cache.js
"use strict";
const { sleep, demarrerServeur, arreterServeur, connecter, connecterMJ, attendre, attendrePhase, piloterMJ, compteur, ouvrirVoteMaire, validerMaire } = require("./outils");
const PORT = 3116;
const { check, bilan, arret } = compteur();

(async () => {
  const srv = await demarrerServeur(PORT, { env: { REVELATION_MS: "6000" } });
  const { mj } = await connecterMJ(PORT);
  piloterMJ(mj, { delai: 200, nuit: true });
  const noms = ["Anna", "Bruno", "Chloe", "David", "Emma", "Fanny", "Gaston"];
  const J = {};
  const ecoute = ["votesDayPublic", "dayCountsPublic", "votantsJour", "monVoteJour", "revelationVotes", "revelationFin", "dayVoteResult", "voteStarted"];
  for (const n of noms) {
    const s = await connecter(PORT);
    J[n] = { s, role: null, recu: [] };
    s.on("yourRole", r => { J[n].role = r.role; });
    ecoute.forEach(e => s.on(e, d => J[n].recu.push({ e, d, t: Date.now() })));
    s.emit("register", n);
  }
  const recuMJ = [];
  ["votesDayMJ", "votantsJourMJ", "revelationVotes", "dayCountsPublic", "votesDayPublic"].forEach(e => mj.on(e, d => recuMJ.push({ e, d })));
  let joueurs = [];
  mj.on("players", p => { joueurs = p; });
  await sleep(800);
  const id = n => (joueurs.find(p => p.name === n) || {}).id;
  mj.emit("assignRoles", { loup: 1, corbeau: 1, conseil: false, autoMode: false, mjPilotedDay: true });
  await attendrePhase(mj, "mayorVote");
  await sleep(500);
  const loup = noms.find(n => J[n].role === "Loup"), corbeau = noms.find(n => J[n].role === "Corbeau");
  const autres = noms.filter(n => n !== loup && n !== corbeau);
  const [victime, accuse, second, ...reste] = autres;
  console.log(`  (Loup ${loup}, Corbeau ${corbeau}, victime ${victime}, accusé ${accuse})`);
  await ouvrirVoteMaire(mj);
  noms.forEach(n => J[n].s.emit("voteMayor", id(corbeau)));
  await validerMaire(mj);
  await attendrePhase(mj, "wolves", 20000);
  J[loup].s.emit("voteWolf", id(victime));
  await sleep(400);
  mj.emit("lockWolfVotes");
  await attendrePhase(mj, "corbeau", 15000);
  J[corbeau].s.emit("corbeauAction", id(second));   // ses 2 voix iront à `second`
  await attendrePhase(mj, "day", 20000);
  await sleep(800);

  console.log("\n▶ Le vote caché (6 vivants)");
  const debut = Date.now();
  mj.emit("startVote");
  await sleep(500);
  const lance = (J[accuse].recu.find(x => x.e === "voteStarted" && x.t >= debut) || {}).d;
  check("le vote est caché dès 6 vivants (secret)", lance && lance.secret === true, lance && lance.secret);
  // 3 voix sur l'accusé, 1 sur le loup ; le loup et un autre ne votent pas
  const votants = [corbeau, second, reste[0]];
  votants.forEach(n => J[n].s.emit("voteDay", id(accuse)));
  J[accuse].s.emit("voteDay", id(loup));
  await sleep(700);
  const pendant = r => r.filter(x => x.t >= debut && ["votesDayPublic", "dayCountsPublic"].includes(x.e) && Object.keys(x.d || {}).length);
  check("aucun téléphone ne voit les cibles pendant le vote", noms.every(n => pendant(J[n].recu).length === 0));
  check("le MJ non plus (qui a voté, jamais pour qui)", !recuMJ.some(x => ["votesDayMJ", "votesDayPublic", "dayCountsPublic"].includes(x.e) && Object.keys(x.d || {}).length)
    && recuMJ.some(x => x.e === "votantsJourMJ" && x.d.length === 4));
  const vu = (J[reste[1]].recu.filter(x => x.e === "votantsJour").pop() || {}).d || [];
  check("les téléphones voient qui a voté", vu.length === 4, vu.length);
  check("le votant retrouve son propre vote", J[second].recu.some(x => x.e === "monVoteJour" && x.d.cible === id(accuse)));

  console.log("\n▶ La Révélation");
  const revP = attendre(J[reste[1]].s, "revelationVotes", 5000);
  mj.emit("lockDayVotes");
  const rev = await revP.catch(() => null);
  const t0 = Date.now();
  await sleep(300);   // le même message arrive à la tablette, à quelques millisecondes près
  const g = (rev && rev.groupes) || [];
  check("tous les écrans reçoivent la Révélation, MJ compris", !!rev && recuMJ.some(x => x.e === "revelationVotes"));
  check("l'accusé en tête, avec 3 voix", g[0] && g[0].cible === accuse && g[0].nb === 3, g);
  check("les votants de l'accusé, par leur prénom", g[0] && [...g[0].votants].sort().join() === [...votants].sort().join(), g[0]);
  const gc = g.find(x => x.cible === second);
  check("les 2 voix du Corbeau sur sa cible, sans votant", !!gc && gc.corbeau === 2 && gc.nb === 0, gc);
  check("pas d'égalité (3 voix contre 2)", rev && rev.egalite === false);
  check("ceux qui n'ont pas voté", rev && [...rev.absents].sort().join() === [loup, reste[1]].sort().join(), rev && rev.absents);

  // Pause pendant la Révélation : le verdict attend la reprise
  mj.emit("pauseGame");
  await sleep(4000);
  check("pause : pas de verdict tant que la partie est en pause", !J[reste[1]].recu.some(x => x.e === "dayVoteResult" && x.t >= debut));
  // Un téléphone qui recharge sa page retrouve la Révélation
  J[reste[1]].s.disconnect();
  await sleep(400);
  const nouveau = await connecter(PORT);
  const retrouveP = attendre(nouveau, "revelationVotes", 4000).catch(() => null);
  nouveau.emit("register", reste[1]);
  const retrouve = await retrouveP;
  check("reconnexion : la Révélation revient, figée par la pause", !!retrouve && retrouve.enPause === true && retrouve.groupes.length === g.length, retrouve && retrouve.enPause);
  const finP = attendre(J[accuse].s, "revelationFin", 9000).then(() => Date.now(), () => null);
  const verdictP = attendre(J[accuse].s, "dayVoteResult", 20000).catch(() => null);
  const reprise = Date.now();
  mj.emit("resumeGame");
  const fin = await finP;
  check("reprise : la Révélation finit après le temps qui restait", !!fin && fin - reprise > 300 && fin - t0 > 6000, fin && fin - reprise);
  const verdict = await verdictP;
  check("puis le verdict habituel : l'accusé", !!verdict && verdict.name === accuse, verdict && verdict.name);
  await sleep(200);
  const suite = J[accuse].recu.filter(x => x.t >= t0 && ["revelationFin", "dayVoteResult"].includes(x.e));
  check("la carte du verdict arrive sur les votes, qui se ferment aussitôt dessous", suite.map(x => x.e).join() === "dayVoteResult,revelationFin" && suite[1].t - suite[0].t < 100, suite.map(x => x.e + "@" + (x.t - t0)));
  check("elle tombe à la fin du temps affiché, suspense compris", !!suite[0] && Math.abs(suite[0].t - reprise - retrouve.restantMs) < 400, suite[0] && { carte: suite[0].t - reprise, restant: retrouve.restantMs });

  [mj, nouveau, ...noms.map(n => J[n].s)].forEach(s => s.close());
  await arreterServeur(srv, { brutal: true });
  process.exit(bilan());
})().catch(arret);
