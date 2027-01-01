// tests/verdict-ecran.js — Ce que montrent les vrais écrans, des votes à « Le village a tranché »
// (Alexandre, 2027-01-01 : deux secondes de liste nue entre les deux, « ça fait pas fluide »).
// Cinq parties en même temps, chacune avec son serveur, sa tablette, le téléphone du maire et celui d'un
// témoin : la Révélation, une égalité tranchée par le maire, le Dépouillement, le Dépouillement à
// égalité, et le Vote au Grand Jour (évènement : on voit qui vote contre qui). Un espion note, toutes
// les 10 ms, l'écran affiché.
// Chrome invisible, ports 3131 à 3135, ~1 min. CAPTURES=<dossier> enregistre les écrans.
// Lancement : npm run test:navigateur ou node tests/verdict-ecran.js
"use strict";
/* global document, window, getComputedStyle, socket, role, join, closeRoleReveal, fermerCarteMaire, closeDayRecapCard, closeCouncilEventCard, closeMjVoteDeathCard, mjAnnoncerEvenement */
const { EventEmitter } = require("events");
const path = require("path");
const puppeteer = require("puppeteer-core");
const { sleep, demarrerServeur, arreterServeur, connecter, attendre, attendrePhase, piloterMJ, compteur, ouvrirVoteMaire, validerMaire } = require("./outils");
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const CAPTURES = process.env.CAPTURES;
const { check, bilan, arret } = compteur();
const erreurs = [];
let navigateur;

// L'écran du dessus, du plus haut au plus bas ; « liste » quand il n'y a rien par-dessus la page
const ECRANS_TEL = { carte: "dayDeathCard", maire: "tiebreakPanel", votes: "revelationPanel", bulletins: "depouillementPanel" };
const ECRANS_MJ  = { carte: "mjVoteDeathCard", votes: "mjRevelation", bulletins: "mjDepouillement" };
const espionner = (page, ecrans) => page.evaluate(ids => {
  window._trace = [];
  const affiche = id => { const e = document.getElementById(id); return !!e && getComputedStyle(e).display !== "none"; };
  const noter = () => {
    const quoi = Object.keys(ids).find(k => affiche(ids[k])) || "liste";
    if (window._trace.at(-1) !== quoi) window._trace.push(quoi);
  };
  noter(); setInterval(noter, 10);
}, ecrans);
// De l'ouverture des votes à la carte du verdict, comprise
const suite = async page => {
  const t = await page.evaluate(() => window._trace), fin = t.indexOf("carte");
  return t.slice(0, fin + 1).join(" → ");
};
const capture = (page, nom) => CAPTURES ? page.screenshot({ path: path.join(CAPTURES, nom + ".png") }) : null;

async function ouvrirPage(port, chemin, largeur, hauteur) {
  const p = await (await navigateur.createBrowserContext()).newPage();
  p.on("pageerror", e => erreurs.push(`${port}${chemin} : ${e.message}`));
  await p.setViewport({ width: largeur, height: hauteur, isMobile: largeur < 600, hasTouch: true });
  await p.goto(`http://localhost:${port}${chemin}`, { waitUntil: "domcontentloaded" });
  await sleep(700);
  return p;
}
// La tablette, utilisable comme une connexion ordinaire (on, off, emit)
async function tablette(port) {
  const page = await ouvrirPage(port, "/mj", 1280, 800);
  const recu = new EventEmitter(); recu.setMaxListeners(50);
  const suivis = new Set();
  await page.exposeFunction("_versLeTest", (e, d) => recu.emit(e, d));
  return {
    page,
    on(e, f) { if (!suivis.has(e)) { suivis.add(e); page.evaluate(x => { socket.on(x, d => window._versLeTest(x, d)); }, e).catch(() => {}); } recu.on(e, f); },
    off(e, f) { recu.off(e, f); },
    emit(e, ...a) { return page.evaluate((x, l) => { socket.emit(x, ...l); }, e, a).catch(() => {}); },
  };
}
async function telephone(port, nom) {
  const page = await ouvrirPage(port, "/", 360, 740);
  await page.evaluate(n => { document.getElementById("introScreen").click(); document.getElementById("name").value = n; }, nom);
  await sleep(700); await page.evaluate(() => join()); await sleep(300);
  return { nom, page, id: () => page.evaluate(() => socket.id), emit: (e, d) => page.evaluate((x, y) => { socket.emit(x, y); }, e, d), role: () => page.evaluate(() => role) };
}

// Une partie jusqu'au matin du jour 1 : Anna est maire, un des faux téléphones est mort dans la nuit
async function partie(port, nb, env = {}) {
  const srv = await demarrerServeur(port, { env: { RETRAIT_SALON_MS: "60000", REVELATION_MS: "4500", ...env } });
  const mj = await tablette(port);
  const [maire, temoin] = await Promise.all([telephone(port, "Anna"), telephone(port, "Bruno")]);
  const faux = [];
  for (const nom of ["Chloé", "David", "Emma", "Fanny", "Gaston", "Hugo", "Inès", "Jules", "Karim", "Lucie", "Maxence", "Nora", "Oscar"].slice(0, nb - 2)) {
    const s = await connecter(port, nom), j = { nom, s, id: async () => s.id, emit: async (e, d) => { s.emit(e, d); }, r: null, role: async () => j.r };
    s.on("yourRole", d => { j.r = d.role; });
    j.conseil = new Promise(r => s.once("councilStart", r));
    faux.push(j);
  }
  piloterMJ(mj, { delai: 200, nuit: true, depouillement: false });
  await sleep(400);
  const election = attendrePhase(mj, "mayorVote");
  mj.emit("assignRoles", { loup: 1, conseil: !!env.CONSEIL_OPTIONS, autoMode: false, mjPilotedDay: true });
  await election; await sleep(600);
  await Promise.all([maire, temoin].map(j => j.page.evaluate(async () => { document.getElementById("roleFlip").click(); await new Promise(r => setTimeout(r, 900)); closeRoleReveal(); })));
  await ouvrirVoteMaire(mj);
  const idMaire = await maire.id();
  for (const j of [temoin, ...faux]) await j.emit("voteMayor", idMaire);
  const loups = attendrePhase(mj, "wolves", 20000);
  await validerMaire(mj); await loups;
  const tous = [maire, temoin, ...faux], roles = await Promise.all(tous.map(j => j.role()));
  const P = { srv, mj, maire, temoin, loup: tous[roles.indexOf("Loup")], vivants: tous, victimes: faux.filter(j => j.r !== "Loup") };
  await nuit(P, P.victimes[0]);
  return P;
}
async function nuit(P, victime) {
  const jour = attendrePhase(P.mj, "day", 20000);
  await P.loup.emit("voteWolf", await victime.id());
  await sleep(300); P.mj.emit("lockWolfVotes");
  await jour;
  P.vivants = P.vivants.filter(j => j !== victime);
  await sleep(700);
}
// Le MJ touche « Continuer » sur la carte ouverte (le maire, l'aube, l'évènement, un mort)
const continuer = P => P.mj.page.evaluate(() => { fermerCarteMaire(); closeDayRecapCard(); closeCouncilEventCard(); closeMjVoteDeathCard(); });
// Le vote du jour : `choix` = [[votant, cible]…]
async function voter(P, choix) {
  await continuer(P); P.mj.emit("mjFinAnnonceMatin"); await sleep(700);
  P.mj.emit("startVote"); await sleep(500);
  for (const [de, vers] of choix) await de.emit("voteDay", await vers.id());
  await sleep(600);
}
const contre = (P, cible) => P.vivants.filter(j => j !== cible).map(j => [j, cible]);
async function surveiller(P) {
  await Promise.all([espionner(P.maire.page, ECRANS_TEL), espionner(P.temoin.page, ECRANS_TEL), espionner(P.mj.page, ECRANS_MJ)]);
}
const verdictDe = P => attendre(P.mj, "dayVoteResult", 25000).then(() => sleep(250)).then(() => true, () => false);
async function fin(P) { P.vivants.concat(P.victimes).forEach(j => j.s && j.s.close()); await arreterServeur(P.srv, { brutal: true }); }

async function laRevelation(port) {
  const P = await partie(port, 7), cible = P.victimes[1];
  await voter(P, contre(P, cible)); await surveiller(P);
  const verdict = verdictDe(P); P.mj.emit("lockDayVotes");
  await sleep(3200); await capture(P.temoin.page, "revelation-suspense");   // le cœur bat : les votes sont encore là
  check("Révélation : le verdict tombe", await verdict); await capture(P.temoin.page, "revelation-carte");
  for (const [qui, j] of [["chez un joueur", P.temoin], ["sur la tablette", P.mj]]) {
    const s = await suite(j.page);
    check(`Révélation : la carte remplace les votes, rien entre les deux, ${qui}`, s === "liste → votes → carte", s);
  }
  await fin(P);
}
async function egalite(port) {
  const P = await partie(port, 7), [x, y] = P.vivants.filter(j => j.s), [autre1, autre2] = P.vivants.filter(j => j.s).slice(2);
  await voter(P, [[P.maire, x], [y, x], [autre1, x], [P.temoin, y], [x, y], [autre2, y]]); await surveiller(P);
  const verdict = verdictDe(P), appel = attendre(P.mj, "tiebreakMJ", 9000).catch(() => null);
  P.mj.emit("lockDayVotes"); await appel; await sleep(600);
  await Promise.all([capture(P.temoin.page, "egalite-joueur"), capture(P.maire.page, "egalite-maire"), capture(P.mj.page, "egalite-tablette")]);
  const texte = await P.temoin.page.evaluate(() => document.getElementById("revelationScene").innerText);
  check("Égalité : pendant que le maire choisit, les autres voient les votes", /Égalité, le maire tranche/.test(texte), texte.slice(0, 80));
  await P.maire.emit("tiebreakChoice", await x.id());
  check("Égalité : le verdict tombe", await verdict);
  let s = await suite(P.temoin.page);
  check("Égalité : la carte remplace les votes, chez un joueur", s === "liste → votes → carte", s);
  s = await suite(P.maire.page);
  check("Égalité : chez le maire, son choix puis la carte, jamais la liste", s === "liste → votes → maire → votes → carte", s);
  await fin(P);
}
async function ouvrirLesBulletins(P) {
  for (let i = 0; i < 40; i++) {
    const etat = await P.mj.page.evaluate(() => {
      const b = document.getElementById("mjBulletinBouton");
      if (b.style.visibility === "hidden") return "fini";
      if (!b.disabled && b.offsetParent) b.click();
      return "";
    });
    if (etat) return true;
    await sleep(500);
  }
  return false;
}
async function leDepouillement(port) {
  const P = await partie(port, 5), cible = P.vivants.find(j => j.s);
  await voter(P, contre(P, cible)); await surveiller(P);
  const verdict = verdictDe(P); P.mj.emit("lockDayVotes"); await sleep(600);
  check("Dépouillement : « L'annonce » lancée, le bouton s'efface", await ouvrirLesBulletins(P));
  await Promise.all([capture(P.temoin.page, "bulletins-suspense"), capture(P.mj.page, "bulletins-suspense-tablette")]);
  check("Dépouillement : le verdict tombe", await verdict);
  for (const [qui, j] of [["chez un joueur", P.temoin], ["sur la tablette", P.mj]]) {
    const s = await suite(j.page);
    check(`Dépouillement : la carte remplace les bulletins, rien entre les deux, ${qui}`, s === "liste → bulletins → carte", s);
  }
  await fin(P);
}
async function depouillementEgalite(port) {
  const P = await partie(port, 5), [x, y] = P.vivants.filter(j => j.s);
  await voter(P, [[P.maire, x], [y, x], [P.temoin, y], [x, y]]); await surveiller(P);
  const verdict = verdictDe(P); P.mj.emit("lockDayVotes"); await sleep(600);
  await ouvrirLesBulletins(P); await sleep(400);
  await Promise.all([capture(P.temoin.page, "bulletins-egalite"), capture(P.mj.page, "bulletins-egalite-tablette")]);
  const texte = await P.temoin.page.evaluate(() => document.getElementById("depouillementPanel").innerText);
  check("Dépouillement à égalité : « Égalité, le maire tranche » sous les bulletins", /Égalité, le maire tranche/.test(texte), texte.slice(0, 120));
  await P.maire.emit("tiebreakChoice", await x.id());
  check("Dépouillement à égalité : le verdict tombe", await verdict);
  const s = await suite(P.temoin.page);
  check("Dépouillement à égalité : la carte remplace les bulletins", s === "liste → bulletins → carte", s);
  await fin(P);
}
async function leGrandJour(port) {
  const P = await partie(port, 15, { CONSEIL_OPTIONS: "grandJour", REVELATION_MS: "300" });
  await Promise.race([P.victimes[0].conseil, sleep(15000)]);   // le Conseil se réunit
  P.victimes[0].s.emit("councilVote", "grandJour"); await sleep(300);
  await voter(P, contre(P, P.victimes[1]));
  const loups = attendrePhase(P.mj, "wolves", 30000);
  P.mj.emit("lockDayVotes"); await loups;
  P.vivants = P.vivants.filter(j => j !== P.victimes[1]);
  await nuit(P, P.victimes[2]);
  await continuer(P); await P.mj.page.evaluate(() => mjAnnoncerEvenement()); await sleep(900);
  await Promise.all([capture(P.temoin.page, "grandjour-annonce"), capture(P.mj.page, "grandjour-annonce-tablette")]);
  // 12 vivants : neuf votes contre l'un, un contre un autre
  const faux = P.vivants.filter(j => j.s), [x, y] = faux, hauts = () => P.temoin.page.evaluate(() => [...document.querySelectorAll("#players .player-row")].map(r => Math.round(r.getBoundingClientRect().top)));
  await voter(P, []); const avant = await hauts();
  for (const j of [P.maire, ...faux.slice(1, 9)]) await j.emit("voteDay", await x.id());
  await x.emit("voteDay", await y.id()); await sleep(600); await surveiller(P);
  await Promise.all([capture(P.temoin.page, "grandjour-vote"), capture(P.mj.page, "grandjour-vote-tablette")]);
  const ligne = async j => P.temoin.page.evaluate(id => { const z = document.querySelector(`#players .votants[data-joueur="${id}"]`); return { noms: z.getAttribute("aria-label"), visages: z.children.length, tient: [...z.children].every(e => e.getBoundingClientRect().right <= z.getBoundingClientRect().right + 1) }; }, await j.id());
  const lx = await ligne(x), ly = await ligne(y);
  check("Grand Jour : neuf visages sur la ligne du joueur visé, celui du maire le premier", lx.visages === 9 && lx.noms.startsWith("Anna, ") && lx.tient, lx);
  check("Grand Jour : et le sien sur la ligne du joueur qu'il vise", ly.noms === x.nom && ly.visages === 1, ly);
  const apres = await hauts();
  check("Grand Jour : aucune ligne ne bouge quand les votes arrivent", avant.length === 12 && avant.join() === apres.join(), { avant, apres });
  const bas = await P.temoin.page.evaluate(() => Math.round([...document.querySelectorAll("#players button")].at(-1).getBoundingClientRect().bottom));
  check("Grand Jour : à 12 vivants, tous les boutons tiennent à l'écran (360 × 740)", bas <= 740, bas);
  const mjVoit = await P.mj.page.evaluate(() => document.getElementById("dayVotes").innerText);
  check("Grand Jour : le MJ aussi", mjVoit.includes("Anna") && mjVoit.includes(x.nom), mjVoit);
  const verdict = verdictDe(P); P.mj.emit("lockDayVotes");
  check("Grand Jour : le verdict tombe", await verdict);
  const s = await suite(P.temoin.page);
  check("Grand Jour : ni votes ni bulletins à rouvrir, la carte vient directement", s === "liste → carte", s);
  await fin(P);
}

(async () => {
  navigateur = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--mute-audio"] });
  try {
    await Promise.all([laRevelation(3131), egalite(3132), leDepouillement(3133), depouillementEgalite(3134), leGrandJour(3135)]);
    check("aucune erreur JavaScript dans les pages", erreurs.length === 0, erreurs);
  } finally { await navigateur.close(); }
  process.exit(bilan());
})().catch(arret);
