// tests/idiot.js — L'Idiot du village parle comme un idiot (demande d'Alexandre, 2026-12-13) :
// mort, ses messages du chat des morts arrivent déformés chez les autres (voyelles remplacées),
// en clair chez lui, historique compris ; démasqué vivant, de même dans le chat d'un évènement.
// 1) les outils de state.js sur un état préparé à la main ; 2) une vraie partie (port 3115) où
// les loups tuent l'Idiot, qui écrit ensuite dans le chat des morts.
// Lancement : npm test (après tests/conseil.js) ou node tests/idiot.js
"use strict";
const { sleep, demarrerServeur, arreterServeur, connecter, connecterMJ, attendre, attendrePhase, piloterMJ, compteur, ouvrirVoteMaire, validerMaire } = require("./outils");
const S = require("../state");
const PORT = 3115;
const { check, bilan, arret } = compteur();
const memesConsonnes = (a, b) => a.replace(/[aeiouàâäéèêëîïôöùûü]/gi, "") === b.replace(/[aeiouàâäéèêëîïôöùûü]/gi, "");

(async () => {
  console.log("▶ Les outils (state.js)");
  const d = S.deformerCommeLIdiot("Je pense que c'est Éloïse !", "i");
  check("toutes les voyelles deviennent la même, majuscules gardées", d === "Ji pinsi qii c'ist Iliisi !", d);
  const st = S.state;
  st.players = [{ id: "i", name: "Igor" }, { id: "b", name: "Bea" }];
  st.roles = { i: "Idiot", b: "Villageois" }; st.deadPlayers = []; st.idiotRevealed = false;
  check("Idiot vivant, pas démasqué : message intact", S.messageDeChat("i", "Bonjour").text === "Bonjour");
  st.idiotRevealed = true;
  const m = S.messageDeChat("i", "Bonjour tout le monde");
  check("Idiot démasqué : message déformé pour les autres", m.text !== m.original && memesConsonnes(m.text, "Bonjour tout le monde"), m.text);
  check("… en clair pour lui", S.messagePour(m, "i").text === "Bonjour tout le monde");
  check("… jamais l'original chez un autre", !("original" in S.messagePour(m, "b")) && !("original" in S.messagePour(m, null)));
  st.idiotRevealed = false; st.deadPlayers = ["i"];
  check("Idiot mort sans avoir été démasqué : déformé aussi", S.messageDeChat("i", "Salut").original === "Salut");
  check("un autre joueur mort : message intact", (st.deadPlayers.push("b"), S.messageDeChat("b", "Salut")).original === undefined);

  console.log("\n▶ Une partie : les loups tuent l'Idiot, il écrit aux morts");
  const srv = await demarrerServeur(PORT);
  const { mj } = await connecterMJ(PORT);
  piloterMJ(mj, { delai: 200, nuit: true, loupsApres: 1500 });
  const noms = ["Anna", "Bruno", "Chloe", "David", "Emma"];
  const J = {};
  for (const n of noms) {
    const s = await connecter(PORT);
    J[n] = { s, role: null, chat: [] };
    s.on("yourRole", r => { J[n].role = r.role; });
    s.on("deadChatMsg", msg => J[n].chat.push(msg));
    s.emit("register", n);
  }
  let joueurs = [];
  mj.on("players", p => { joueurs = p; });
  const chatMJ = [];
  mj.on("deadChatMsg", msg => chatMJ.push(msg));
  await sleep(800);
  const id = n => (joueurs.find(p => p.name === n) || {}).id;
  mj.emit("assignRoles", { loup: 1, idiot: 1, conseil: false, autoMode: false, mjPilotedDay: true });
  await attendrePhase(mj, "mayorVote");
  await sleep(500);
  const idiot = noms.find(n => J[n].role === "Idiot"), loup = noms.find(n => J[n].role === "Loup");
  console.log(`  (Idiot ${idiot}, Loup ${loup})`);
  await ouvrirVoteMaire(mj);
  noms.forEach(n => J[n].s.emit("voteMayor", id(loup)));
  await validerMaire(mj);
  await attendrePhase(mj, "wolves", 20000);
  J[loup].s.emit("voteWolf", id(idiot));
  await attendre(mj, "dawnResult", 20000);
  await sleep(800);

  const phrase = "Je pense que c'est Anna";
  J[idiot].s.emit("deadChat", { text: phrase });
  await sleep(600);
  const recuMJ = chatMJ[chatMJ.length - 1] || {}, recuIdiot = J[idiot].chat[J[idiot].chat.length - 1] || {};
  check("chat des morts : l'Idiot lit son message en clair", recuIdiot.text === phrase, recuIdiot);
  check("chat des morts : le MJ le lit déformé", recuMJ.name === idiot && recuMJ.text !== phrase && memesConsonnes(recuMJ.text, phrase), recuMJ);
  check("chat des morts : l'original ne part jamais vers le MJ", !("original" in recuMJ));
  const histoIdiot = attendre(J[idiot].s, "deadChatHistory", 3000);
  J[idiot].s.emit("deadChatHistory");
  const hi = (await histoIdiot).find(x => x.name === idiot) || {};
  check("historique de l'Idiot : en clair", hi.text === phrase, hi);
  const histoMJ = attendre(mj, "deadChatHistory", 3000);
  mj.emit("deadChatHistory");
  const hm = (await histoMJ).find(x => x.name === idiot) || {};
  check("historique du MJ : déformé, sans l'original", hm.text === recuMJ.text && !("original" in hm), hm);

  [mj, ...noms.map(n => J[n].s)].forEach(s => s.close());
  await arreterServeur(srv, { brutal: true });
  process.exit(bilan());
})().catch(arret);
