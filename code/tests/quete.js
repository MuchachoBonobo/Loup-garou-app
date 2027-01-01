// tests/quete.js — La quête du premier jour, Les Messagers muets (règles d'Alexandre, 2026-12-16) : la
// réserve de mots, l'option décochée par défaut, les groupes (dont le trio), le secret du mot, l'échec
// quand il y a autant de groupes ratés que de loups, les trois récompenses du maire, la protection la
// nuit suivante, la chance gardée de l'Ange, les rechargements, la pause, « Passer la quête », la
// reprise après un plantage et les cas où elle n'a pas lieu. Et les deux décisions du même jour : jamais
// deux loups dans le même groupe, le Corbeau dort la première nuit.
// Lancement : npm run test:rythme (à la suite des autres) ou node tests/quete.js
"use strict";
const { sleep, demarrerServeur, arreterServeur, connecter, connecterMJ, attendre, attendrePhase, arrive, piloterMJ, ouvrirVoteMaire, validerMaire, compteur } = require("./outils");
const { FAMILLES, tirerMot } = require("../mots");
const PORT = 3119;
const { check, bilan, arret } = compteur();
const TOUS_LES_MOTS = FAMILLES.flat();

(async () => {
  console.log("\n▶ La réserve de mots");
  check("six mots par famille", FAMILLES.every(f => f.length === 6));
  check("aucun mot en double", new Set(TOUS_LES_MOTS.map(m => m.toLowerCase())).size === TOUS_LES_MOTS.length, TOUS_LES_MOTS.length);
  check("au moins 60 familles", FAMILLES.length >= 60, FAMILLES.length);
  const tires = FAMILLES.map(() => tirerMot());
  check("une famille ne revient pas avant les autres", new Set(tires.map(t => [...t.choix].sort().join())).size === FAMILLES.length);
  check("le bon mot est toujours parmi les six", tires.every(t => t.choix.length === 6 && t.choix.includes(t.bon)));

  console.log("\n▶ Les groupes");
  const { state } = require("../state"), { formerGroupes } = require("../quete");
  const ensemble = [], mimes = {};
  for (const [n, loups] of [[5, 2], [8, 2], [9, 2], [12, 3], [15, 4], [4, 3]]) {
    state.players = Array.from({ length: n }, (_, i) => ({ id: "j" + i, name: "J" + i }));
    state.roles = Object.fromEntries(state.players.map((p, i) => [p.id, i < loups ? "Loup" : "Villageois"]));
    let deux = 0, premiers = 0;
    for (let i = 0; i < 400; i++) {
      const g = formerGroupes();
      if (g.some(x => x.noms.filter(nom => +nom.slice(1) < loups).length > 1)) deux++;
      if (g.flatMap(x => x.noms).sort().join() !== state.players.map(p => p.name).sort().join()) deux = NaN;
      premiers += g.filter(x => +x.noms[0].slice(1) < loups).length;
    }
    ensemble.push([n, loups, deux]); mimes[n] = premiers / (400 * loups);
  }
  check("400 tirages par taille : jamais deux loups ensemble, tout le monde placé", ensemble.slice(0, 5).every(x => x[2] === 0), ensemble);
  check("plus de loups que de groupes : des groupes quand même", ensemble[5][2] === 400, ensemble[5]);
  check("un loup ne mime pas toujours le premier (8 joueurs : une fois sur deux)", Math.abs(mimes[8] - 0.5) < 0.08, mimes[8]);
  Object.assign(state, { players: [], roles: {} });

  const env = { QUETE_LECTURE_MS: "900", QUETE_MIME_MS: "900", QUETE_CHOIX_MS: "2500", QUETE_RECOMPENSE_MS: "4000", QUETE_RECOMPENSES: "protection,enquete,enquete,enquete,enquete,regard" };
  let srv = await demarrerServeur(PORT, { env });
  let { mj } = await connecterMJ(PORT);
  const noms = ["Anna", "Bruno", "Chloe", "David", "Emma", "Farid", "Gaelle", "Hugo"];
  const J = {}, role = {}, vue = {}, recus = [], versTablette = [];
  let joueurs = [], vueMJ = null, recap = null;
  const suivre = (s, n) => {
    s.onAny((e, d) => recus.push({ n, e, d: JSON.stringify(d) || "" }));
    s.on("yourRole", d => { role[n] = d.role; });
    s.on("quete", v => { vue[n] = v; });
  };
  const suivreMJ = s => {
    s.onAny((e, d) => versTablette.push(JSON.stringify(d) || ""));
    s.on("players", p => { joueurs = p; });
    s.on("queteMJ", v => { vueMJ = v; });
    s.on("mjDayRecap", d => { recap = d; });
  };
  const pilote = s => piloterMJ(s, { delai: 60, nuit: false });
  suivreMJ(mj); pilote(mj);
  for (const n of noms) { J[n] = await connecter(PORT, n); suivre(J[n], n); }
  await sleep(600);
  const id = n => (joueurs.find(p => p.name === n) || {}).id;
  const avecRole = r => noms.filter(n => role[n] === r);
  const etape = (e, ms = 8000) => vueMJ && vueMJ.etape === e ? Promise.resolve(vueMJ) : attendre(mj, "queteMJ", ms, v => v && v.etape === e);
  const suite = () => mj.emit("mjQueteSuite", vueMJ.etape);

  // Du lancement au premier matin : `maire` élu, les loups tuent `victime` (null : personne)
  async function jusquAuMatin(composition, choix) {
    noms.forEach(n => { vue[n] = null; }); vueMJ = null; recap = null;
    const election = attendrePhase(mj, "mayorVote", 8000);
    mj.emit("assignRoles", { conseil: false, autoMode: false, mjPilotedDay: true, quete: true, ...composition });
    await election; await sleep(300);
    const { maire, victime } = choix();
    await ouvrirVoteMaire(mj);
    noms.forEach(n => J[n].emit("voteMayor", id(n === maire ? noms.find(x => x !== maire) : maire)));
    const nuit = attendre(mj, "nuitEnAttente", 12000);
    await validerMaire(mj);
    await nuit;
    await laNuit(victime);
    return { maire, victime };
  }
  async function laNuit(victime, lancer = true) {
    const loups = attendrePhase(mj, "wolves", 12000), jour = attendrePhase(mj, "day", 20000);
    if (lancer) mj.emit("mjLancerNuit");
    await loups; await sleep(100);
    if (victime) avecRole("Loup").forEach(n => J[n].emit("voteWolf", id(victime)));
    await sleep(200);
    mj.emit("lockWolfVotes");
    await jour; await sleep(400);
  }
  // Une manche : on attend le choix, puis chaque observateur répond (juste, sauf `faux(nom)`)
  async function manche(faux = () => false) {
    await etape("lecture"); await sleep(150);
    const mots = {};
    vueMJ.groupes.forEach(g => { mots[g.mime] = vue[g.mime] && vue[g.mime].mot; });
    const debut = { groupes: vueMJ.groupes, mots, vues: { ...vue } };
    await etape("choix"); await sleep(150);
    for (const g of vueMJ.groupes) for (const n of g.noms.filter(x => x !== g.mime)) {
      const v = vue[n], bon = mots[g.mime];
      if (v && v.choix) J[n].emit("queteReponse", faux(n, g) ? v.choix.find(m => m !== bon) : bon);
    }
    return debut;
  }
  async function jouer(faux) {
    suite(); await etape("groupes"); suite();
    await manche(faux); await etape("echange"); suite();
    await manche(faux); await etape("resultat");
  }
  const COMPO = { loup: 2, ange: 1, corbeau: 1 };
  const villageois = () => noms.filter(n => role[n] === "Villageois");

  console.log("\n▶ Sept vivants, un trio, la protection");
  let p = await jusquAuMatin(COMPO, () => { const v = villageois(); return { maire: v[0], victime: v[1] }; });
  const vivants = noms.filter(n => n !== p.victime);
  check("première nuit : le Corbeau dort", !recus.some(x => x.e === "corbeauTurn" || (x.e === "phase" && x.d === '"corbeau"')));
  check("la tablette est prévenue : pas de Corbeau dans la barre de la nuit", versTablette.some(d => d.includes('"corbeauDort":true')));
  check("le matin, la tablette annonce la quête et sa récompense", !!vueMJ && vueMJ.etape === "annonce" && vueMJ.recompense.type === "protection" && vueMJ.phrase.length > 20, vueMJ);
  check("les téléphones n'en savent encore rien", noms.every(n => !vue[n]));
  mj.emit("startVote"); mj.emit("mjFinAnnonceMatin"); mj.emit("lockDayVotes");
  await sleep(1200);
  check("ni débat ni vote ce jour-là", !recus.some(x => ["voteStarted", "finAnnonceMatin", "dayVoteResult"].includes(x.e)));
  J.Anna.emit("mjQueteSuite", "annonce"); await sleep(200);
  check("un joueur ne peut pas la lancer", vueMJ.etape === "annonce");
  suite(); await etape("groupes"); await sleep(200);
  check("la carte des morts se ferme", recus.some(x => x.e === "finAnnonceMatin"));
  const tailles = vueMJ.groupes.map(g => g.noms.length).sort().join();
  check("trois groupes, dont un de trois", tailles === "2,2,3", tailles);
  check("chaque vivant est dans un seul groupe, le mort dans aucun", vueMJ.groupes.flatMap(g => g.noms).sort().join() === [...vivants].sort().join());
  check("chacun voit ses partenaires", vivants.every(n => vue[n].partenaires.length === vueMJ.groupes.find(g => g.noms.includes(n)).noms.length - 1));
  check("le mort ne reçoit rien", !recus.some(x => x.n === p.victime && x.e === "quete" && x.d !== "null"));

  mj.emit("mjQueteSuite", "groupes"); mj.emit("mjQueteSuite", "groupes");   // double toucher
  await sleep(150);
  check("un double toucher ne saute pas d'étape", vueMJ.etape === "lecture" && vueMJ.manche === 1, vueMJ.etape);
  const trio = vueMJ.groupes.find(g => g.noms.length === 3);
  // Un téléphone, puis la tablette, rechargés pendant qu'on mime
  const perdu = trio.noms[1];
  J[perdu].disconnect(); await sleep(100);
  J[perdu] = await connecter(PORT); suivre(J[perdu], perdu);
  const retour = attendre(J[perdu], "quete", 3000); J[perdu].emit("register", perdu);
  check("un téléphone rechargé retrouve l'étape", ["lecture", "mime", "choix"].includes((await retour).etape));
  const tablette2 = await connecterMJ(PORT);
  mj.disconnect(); mj = tablette2.mj; suivreMJ(mj); pilote(mj);
  check("une tablette rechargée aussi", !!tablette2.etat.quete && ["lecture", "mime", "choix"].includes(tablette2.etat.quete.etape), tablette2.etat.quete && tablette2.etat.quete.etape);
  vueMJ = tablette2.etat.quete; joueurs = joueurs.map(x => x.name === perdu ? { ...x, id: J[perdu].id } : x);
  await etape("choix"); await sleep(150);
  // Le mot de chacun, relu dans ce que les mimes ont reçu
  const motDe = n => { const x = recus.filter(r => r.n === n && r.e === "quete" && r.d.includes('"mot"')).pop(); return x && JSON.parse(x.d).mot; };
  check("un mot différent par groupe", new Set(vueMJ.groupes.map(g => motDe(g.mime))).size === 3, vueMJ.groupes.map(g => motDe(g.mime)));
  check("les deux autres du trio observent le même mime", trio.noms.filter(n => n !== trio.mime).every(n => vue[n].choix && vue[n].mime === trio.mime));
  check("six mots à choisir, le bon parmi eux", vueMJ.groupes.every(g => g.noms.filter(n => n !== g.mime).every(n => vue[n].choix.length === 6 && vue[n].choix.includes(motDe(g.mime)))));
  check("celui qui mime n'a rien à choisir", vueMJ.groupes.every(g => !vue[g.mime].choix));
  const observateur = trio.noms.find(n => n !== trio.mime), autre = vue[observateur].choix.find(m => m !== motDe(trio.mime));
  J[observateur].emit("queteReponse", motDe(trio.mime)); await sleep(100);
  J[observateur].emit("queteReponse", autre); await sleep(150);
  check("une réponse est définitive", vue[observateur].reponse === motDe(trio.mime));
  check("la tablette voit qui a répondu", vueMJ.groupes.find(g => g.noms.length === 3).repondu.join() === observateur);
  for (const g of vueMJ.groupes) for (const n of g.noms.filter(x => x !== g.mime)) J[n].emit("queteReponse", motDe(g.mime));
  check("tout le monde a répondu : on passe sans attendre", await arrive(etape("echange", 1200)));
  const mimes1 = trio.mime;
  suite(); await etape("mime"); await sleep(150);
  const trio2 = vueMJ.groupes.find(g => g.noms.length === 3);
  check("au second mot, un autre mime ; le troisième observe toujours", trio2.mime !== mimes1 && vue[trio2.noms[2]].jeMime === false && trio2.mime === trio2.noms[1]);

  // Pause au milieu du mime : le temps est gelé
  mj.emit("pauseGame"); await sleep(1500);
  check("la pause arrête le temps", vueMJ.etape === "mime" && vueMJ.enPause === true, vueMJ.etape);
  mj.emit("resumeGame");
  await etape("choix"); await sleep(150);
  for (const g of vueMJ.groupes) for (const n of g.noms.filter(x => x !== g.mime)) J[n].emit("queteReponse", motDe(g.mime));
  await etape("resultat"); await sleep(150);
  check("tout est réussi : quête gagnée", vueMJ.gagnee === true && vivants.every(n => vue[n].reussi === true));
  suite(); await etape("recompense"); await sleep(150);
  check("seul le maire voit le choix", vivants.every(n => !!vue[n].recompense === (n === p.maire)));
  J[vivants.find(n => n !== p.maire)].emit("queteRecompense", [id(p.maire)]);
  J[p.maire].emit("queteRecompense", [id(p.victime)]);
  await sleep(250);
  check("ni un autre joueur, ni un mort à protéger", vueMJ.etape === "recompense");
  J[p.maire].emit("queteRecompense", [id(p.maire)]);   // il peut se protéger
  await etape("fin"); await sleep(150);
  check("la tablette sait qui est protégé", vueMJ.reponse.noms.join() === p.maire);
  check("aucun mot n'est parti vers la tablette", !versTablette.some(d => d.includes('"mot"') || d.includes('"bon"') || d.includes('"choix":')));
  check("ni vers un observateur avant le choix", !recus.some(x => x.e === "quete" && x.d.includes('"jeMime":false') && x.d.includes('"mot"')));
  const pendantLeMime = recus.filter(x => x.e === "quete" && x.d.includes('"etape":"mime"') && x.d.includes('"jeMime":true'));
  check("celui qui mime a lu son mot avant, il ne l'a plus pendant le mime", pendantLeMime.length > 0 && !pendantLeMime.some(x => x.d.includes('"mot"')), pendantLeMime.length);

  console.log("\n▶ La nuit suivante, puis le premier vote");
  recap = null;
  const nuit2 = arrive(attendrePhase(mj, "nightPause", 3000));
  const corbeauReveille = arrive(attendre(J[avecRole("Corbeau")[0]], "corbeauTurn", 12000));
  avecRole("Corbeau").forEach(n => J[n].once("corbeauTurn", () => setTimeout(() => J[n].emit("corbeauAction", id(p.maire)), 100)));
  const ph2 = laNuit(p.maire, false);
  suite();
  check("« Lancer la nuit » : on passe à la nuit, sans vote", await nuit2);
  await ph2;
  check("la deuxième nuit, il se réveille", await corbeauReveille);
  check("attaqué, le joueur protégé survit", !!recap && recap.nightDeaths.length === 0 && recap.savedByQuete === true, recap);
  check("pas de quête le deuxième jour", !recus.some(x => x.n === p.maire && x.e === "quete" && x.d !== "null" && JSON.parse(x.d).etape === "annonce") && vueMJ.etape !== "annonce");
  mj.emit("mjFinAnnonceMatin"); await sleep(200);
  const vote = attendre(J[p.maire], "voteStarted", 4000); mj.emit("startVote"); await vote;
  const ange = avecRole("Ange")[0];
  vivants.filter(n => n !== ange).forEach(n => J[n].emit("voteDay", id(ange)));
  await sleep(400);
  const revele = arrive(attendre(J[p.maire], "angeRevele", 12000));
  mj.emit("lockDayVotes");
  check("l'Ange garde sa chance au premier vote", await revele);
  await arrive(attendre(mj, "gameEnd", 12000)); await sleep(500);

  console.log("\n▶ Deux loups : un groupe raté ne suffit pas, deux suffisent");
  p = await jusquAuMatin(COMPO, () => ({ maire: villageois()[0], victime: null }));
  check("huit vivants, quatre groupes de deux", (suite(), await etape("groupes")).groupes.map(g => g.noms.length).join() === "2,2,2,2");
  let rates = [vueMJ.groupes[0].noms[1]];
  suite(); await manche(n => rates.includes(n)); await etape("echange"); suite(); await manche(); await etape("resultat"); await sleep(150);
  check("un groupe raté sur quatre : gagnée", vueMJ.gagnee === true && vueMJ.groupes.filter(g => !g.reussi).length === 1);
  check("ses deux joueurs voient « Raté », sans savoir pourquoi", vueMJ.groupes[0].noms.every(n => vue[n].reussi === false && !JSON.stringify(vue[n]).includes("reponse")));
  suite(); await etape("recompense"); await sleep(150);
  const cibles = [avecRole("Loup")[0], ...villageois().filter(n => n !== p.maire).slice(0, 2)];
  J[p.maire].emit("queteRecompense", cibles.slice(0, 2).map(id)); await sleep(200);
  check("l'enquête demande trois joueurs", vueMJ.etape === "recompense");
  J[p.maire].emit("queteRecompense", cibles.map(id)); await etape("fin"); await sleep(150);
  check("l'enquête : au moins un loup parmi eux", vue[p.maire].recompense.reponse.auMoinsUnLoup === true && !JSON.stringify(vue[p.maire]).includes("role"), vue[p.maire].recompense);
  check("et le maire seul le sait", noms.filter(n => n !== p.maire).every(n => !vue[n].recompense));

  p = await jusquAuMatin(COMPO, () => ({ maire: villageois()[0], victime: null }));
  suite(); await etape("groupes");
  rates = [vueMJ.groupes[0].noms[1], vueMJ.groupes[1].noms[1]];
  suite(); await manche(n => rates.includes(n)); await etape("echange"); suite(); await manche(); await etape("resultat"); await sleep(150);
  check("deux groupes ratés : perdue", vueMJ.gagnee === false);
  const apresPerte = arrive(attendrePhase(mj, "nightPause", 3000));
  suite();
  check("perdue : pas de récompense, la nuit tout de suite", await apresPerte);

  console.log("\n▶ Un seul loup, un trio en désaccord");
  p = await jusquAuMatin({ loup: 1 }, () => { const v = villageois(); return { maire: v[0], victime: v[1] }; });
  suite(); await etape("groupes");
  const troisieme = vueMJ.groupes.find(g => g.noms.length === 3).noms[2];
  suite(); await manche(); await etape("echange"); suite();
  await manche(n => n === troisieme); await etape("resultat"); await sleep(150);
  check("un des deux observateurs se trompe : groupe raté", vueMJ.groupes.find(g => g.noms.length === 3).reussi === false);
  check("un loup, un groupe raté : perdue", vueMJ.gagnee === false);

  console.log("\n▶ Personne ne répond, le maire ne choisit pas, « Passer la quête »");
  p = await jusquAuMatin({ loup: 1 }, () => ({ maire: villageois()[0], victime: null }));
  check("récompense imposée par le test : l'enquête", vueMJ.recompense.type === "enquete", vueMJ.recompense.type);
  suite(); await etape("groupes"); suite(); await etape("choix");
  check("sans réponse, la manche se termine seule", await arrive(etape("echange", 4000)));
  const saut = arrive(attendrePhase(mj, "nightPause", 3000));
  mj.emit("skipDayVote");
  check("« Passer la quête » mène à la nuit", await saut);
  check("et les téléphones quittent la quête", noms.every(n => recus.filter(x => x.n === n && x.e === "phase").pop().d === '"nightPause"'));

  p = await jusquAuMatin({ loup: 1 }, () => ({ maire: villageois()[0], victime: null }));
  await jouer(); suite(); await etape("recompense");
  const deux = [avecRole("Loup")[0], villageois()[1]];
  J[p.maire].emit("queteRecompense", deux.map(id)); await etape("fin"); await sleep(150);
  const vu = vue[p.maire].recompense.reponse;
  check("le regard : le rôle d'un seul des deux", vu.noms.length === 1 && deux.includes(vu.noms[0]) && vu.role === role[vu.noms[0]], vu);

  p = await jusquAuMatin({ loup: 1 }, () => ({ maire: villageois()[0], victime: null }));
  await jouer(); suite(); await etape("recompense");
  check("le maire ne choisit pas : récompense perdue", (await etape("fin", 6000)).reponse === null);

  console.log("\n▶ Plantage pendant la quête");
  p = await jusquAuMatin({ loup: 1 }, () => ({ maire: villageois()[0], victime: null }));
  suite(); await etape("groupes"); await sleep(5500);
  await arreterServeur(srv, { brutal: true, garderDossier: true });
  srv = await demarrerServeur(PORT, { viderDossier: false, env });
  mj = (await connecterMJ(PORT, { reprise: true })).mj; suivreMJ(mj); pilote(mj); vueMJ = null;
  mj.emit("acceptCrashRecovery"); await sleep(600);
  check("le matin recommence, la quête à annoncer", !!vueMJ && vueMJ.etape === "annonce", vueMJ && vueMJ.etape);
  for (const n of noms) { J[n].disconnect(); J[n] = await connecter(PORT, n); suivre(J[n], n); }
  await sleep(600);
  suite();
  check("et elle se relance", (await etape("groupes")).groupes.length === 4);

  console.log("\n▶ Sans quête");
  p = await jusquAuMatin({ loup: 1, quete: undefined }, () => ({ maire: villageois()[0], victime: null }));
  check("option non cochée : un matin ordinaire", !vueMJ);
  mj.emit("mjFinAnnonceMatin"); await sleep(200);
  const voteNormal = arrive(attendre(J[p.maire], "voteStarted", 4000)); mj.emit("startVote");
  check("et le vote s'ouvre", await voteNormal);

  const code = bilan();
  await arreterServeur(srv);
  process.exit(code);
})().catch(arret);
