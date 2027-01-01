/**
 * tests/navigateur.js — des parties complètes jouées dans de vrais navigateurs (Chrome invisible) :
 * chaque téléphone et la tablette du MJ cliquent sur les vrais boutons. À chaque étape, on vérifie
 * ce que chaque écran affiche (cartes, voile de nuit, listes de choix, écran de débat, écran de
 * mort, boutons de vote, fin de partie) et qu'aucune page n'a d'erreur JavaScript.
 *
 * Partie 1 — 2 loups, 4 villageois dont 2 Sœurs, MJ qui pilote le jour, sans Conseil.
 *   Nuit 1 : les loups tuent V1. Jour 1 : le village élimine L1. Nuit 2 : L2 tue V2.
 *   Jour 2 : le village élimine L2 → victoire du village. Le maire (V4) n'est jamais visé.
 * Partie 2 — les rôles qui choisissent : Cupidon, Salvateur, Voyante, Petite Fille, Corbeau,
 *   Sorcière, Chasseur (+ 1 loup, 1 villageois maire). Cupidon unit le villageois et la Voyante ; le
 *   loup tue le Chasseur, qui l'emporte à l'aube.
 *
 * Partie 3 — la quête du premier jour : 1 loup, 3 villageois, personne ne meurt la première nuit.
 *   Deux groupes de deux, les deux mots devinés, le maire voit le rôle de l'un de deux joueurs, la nuit.
 *
 * Usage : npm run test:navigateur   (Chrome installé, puppeteer-core ; ~5 min, ports 3107, 3112 et 3120)
 */
"use strict";
// Les fonctions passées à page.evaluate / waitForFunction (dont les conditions en MAJUSCULES : AFFICHE,
// CARTE…) s'exécutent dans la page : elles ne voient pas les outils de ce fichier
/* global document, getComputedStyle, players, role, phase, socket, window, ecrireIdentite, sessionStorage, join, setTimeout, closeRoleReveal */
const puppeteer = require("puppeteer-core");
const { sleep, demarrerServeur, arreterServeur, compteur } = require("./outils");

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const { check, bilan, arret } = compteur();
const erreursJS = [];

// Un élément est-il affiché (ni display:none, ni caché, ni transparent) ?
const AFFICHE = sel => {
  const e = document.querySelector(sel);
  if (!e) return false;
  const cs = getComputedStyle(e);
  return cs.display !== "none" && cs.visibility !== "hidden" && +cs.opacity > 0.5;
};
const PRESENT = sel => !!document.querySelector(sel);
// La carte d'annonce affiche-t-elle ce texte, avec n photos ?
const CARTE = ([texte, n]) => document.getElementById("dayDeathCard").className === "show"
  && document.getElementById("dayDeathCard").innerText.includes(texte)
  && (n === undefined || document.getElementById("deathPhotos").children.length === n);
// Une liste de choix : n boutons, chacun avec la photo (ou l'initiale) puis le prénom
const LISTE = ([sel, n]) => { const b = [...document.querySelectorAll(sel + " button")]; return b.length === n && b.every(x => x.children.length === 1 && x.textContent.trim().length > 0); };

// Attend une condition dans la page ; renvoie true/false au lieu de lever une erreur
const attendre = (page, fn, arg, ms = 15000) =>
  page.waitForFunction(fn, { timeout: ms, polling: 200 }, arg).then(() => true, () => false);
const affiche = (page, sel, ms) => attendre(page, AFFICHE, sel, ms);
// Vrai sur chaque écran ; une liste d'écrans vide ne prouve rien, c'est un échec
const tous = async (pages, fn) => pages.length > 0 && (await Promise.all(pages.map(fn))).every(Boolean);
const texte = (page, id) => page.evaluate(i => document.getElementById(i).innerText, id);
// Clic (sur l'élément qui porte ce texte, si précisé) ; introuvable = échec tout de suite, pas une attente vaine plus loin
const clic = async (page, sel, libelle = null) => {
  const ok = await page.evaluate((s, t) => { const e = [...document.querySelectorAll(s)].find(x => t === null || x.textContent.trim() === t); if (e) e.click(); return !!e; }, sel, libelle);
  if (!ok) check(`bouton introuvable : ${sel}${libelle ? ` « ${libelle} »` : ""}`, false);
  return ok;
};
// Bouton d'un joueur dans la liste (votes collectifs) : vote du maire, attaque des loups, vote du jour
const boutonJoueur = (action, id) => `#players button[onclick="${action}('${id}')"]`;

// Serveur, navigateurs (un par téléphone), salon, lancement par le MJ et pilote du MJ
async function preparer(navigateur, port, noms, composition) {
  // La Révélation des votes dure 4 s : assez pour que chaque écran la montre, sans allonger le test
  const serveur = await demarrerServeur(port, { env: { REVELATION_MS: "4000", QUETE_LECTURE_MS: "5000", QUETE_MIME_MS: "4000", QUETE_CHOIX_MS: "20000", QUETE_RECOMPENSES: "regard" } });
  const ouvrir = async (nom, chemin) => {
    const ctx = await navigateur.createBrowserContext();   // stockage séparé : un téléphone chacun
    const page = await ctx.newPage();
    await page.setViewport({ width: 390, height: 844 });
    page.on("pageerror", e => erreursJS.push(`${nom} : ${e.message}`));
    page.on("console", m => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) erreursJS.push(`${nom} : ${m.text()}`); });
    await page.goto(`http://localhost:${port}${chemin}`, { waitUntil: "domcontentloaded" });
    return page;
  };
  const mj = await ouvrir("MJ", "/mj");
  const tel = {};
  for (const n of noms) {
    const p = await ouvrir(n, "/");
    await clic(p, "#introScreen");
    await p.type("#name", n);
    await clic(p, 'button[onclick="join()"]');
    tel[n] = p;
  }
  const pages = Object.values(tel);
  check(`chaque téléphone voit les ${noms.length} joueurs`, await tous(pages, p => attendre(p, n => document.querySelectorAll("#players .player-row").length === n, noms.length)));
  await mj.evaluate(c => {
    document.querySelectorAll("#mjSectionStart input[type=number]").forEach(i => { i.value = 0; });
    for (const id of ["conseil", "autoMode"]) { const x = document.getElementById(id); if (x) x.checked = false; }
    for (const [id, n] of Object.entries(c)) { const x = document.getElementById(id); if (x.type === "checkbox") x.checked = n; else x.value = n; }
    document.getElementById("mjPilotedDay").checked = true;
  }, composition);
  await clic(mj, 'button[onclick="startGame()"]');
  check("la carte « Découvre ton rôle » s'affiche partout", await tous(pages, p => affiche(p, "#roleRevealCover")));
  const roleDe = {};
  for (const n of noms) roleDe[n] = await tel[n].evaluate(() => role);
  const id = n => tel[n].evaluate(nom => players.find(p => p.name === nom)?.id, n);
  // Choix d'un joueur dans une liste de choix (photo + prénom)
  const choisir = async (page, liste, nom) => clic(page, `${liste} button[data-id="${await id(nom)}"]`);
  // La tablette du MJ propose cette action en haut (bouton actif), puis le MJ la lance
  // Le Dépouillement : le bouton de la tablette, quand il porte ce libellé et n'est plus grisé
  const bulletinMJ = async (quand, libelle) => {
    check(`${quand} : MJ « ${libelle} »`, await attendre(mj, t => { const b = document.getElementById("mjBulletinBouton"); return getComputedStyle(document.getElementById("mjDepouillement")).display !== "none" && b.textContent.includes(t) && !b.disabled; }, libelle, 20000));
    await clic(mj, "#mjBulletinBouton");
  };
  const etapeMJ = async (nom, libelle, ms = 20000) => {
    check(nom, await attendre(mj, t => { const b = document.getElementById("mjBtnActionSuivante"); return getComputedStyle(document.getElementById("mjActionSuivante")).display !== "none" && b.textContent.includes(t) && !b.disabled; }, libelle, ms));
    await clic(mj, "#mjBtnActionSuivante");
  };
  // Le MJ de test lance la nuit et passe les étapes dès qu'on le lui propose
  let pilote = true;
  (async () => {
    while (pilote) {
      await mj.evaluate(() => {
        for (const c of ["#lancerNuitCard", "#etapeSuivanteCard"]) {
          const carte = document.querySelector(c);
          if (carte && getComputedStyle(carte).display !== "none") carte.querySelector("button").click();
        }
      }).catch(() => {});
      await sleep(500);
    }
  })();
  const fermer = async () => {
    pilote = false;
    await sleep(600);
    for (const p of [mj, ...pages]) await p.browserContext().close().catch(() => {});
    await arreterServeur(serveur);
  };
  return { mj, tel, pages, noms, roleDe, id, choisir, etapeMJ, bulletinMJ, fermer };
}

// Une partie : bandeau, préparation, déroulé ; un plantage du déroulé compte comme un échec, et tout est refermé
async function partie(navigateur, titre, port, noms, composition, deroule) {
  console.log("\n" + "━".repeat(62) + "\n" + titre + "\n" + "━".repeat(62) + "\n▶ Salon et lancement");
  const P = await preparer(navigateur, port, noms, composition);
  await deroule(P).catch(e => check(`${titre} : sans plantage du test`, false, e.message));
  await P.fermer();
}

// Découverte du rôle sur chaque téléphone : carte retournée, détails, fermeture. Avec deux loups
// (ou deux Sœurs), le premier doit voir l'autre sur la carte retournée, et pas dans la description.
async function decouvrirRoles({ tel, pages }, [loup, compagnon] = [], [soeur, autreSoeur] = []) {
  console.log("\n▶ Découverte du rôle");
  for (const p of pages) await clic(p, "#roleFlip");
  check("la carte retournée montre le rôle", await tous(pages, p => attendre(p, () => document.getElementById("rfRoleName").innerText.trim().length > 0)));
  if (compagnon) { const t = await texte(tel[loup], "rfSecrets"); check("un loup voit son compagnon sur la carte retournée", t.includes(compagnon), t); }
  if (autreSoeur) { const t = await texte(tel[soeur], "rfSecrets"); check("une Sœur voit sa sœur sur la carte retournée", t.includes(autreSoeur), t); }
  check("la carte retournée donne la règle du rôle", await tous(pages, p => p.evaluate(() => document.getElementById("rfRegle").innerText.trim().length > 0)));
  check("« J'ai lu » apparaît", await tous(pages, p => affiche(p, "#roleFlipContinue")));
  check("le nom du rôle n'est pas précédé de son pictogramme (déjà en grand)", await tous(pages, p => p.evaluate(() => !/\p{Extended_Pictographic}/u.test(document.getElementById("rfRoleName").innerText))));
  if (compagnon) { const t = await texte(tel[loup], "rfRegle"); check("la règle du rôle ne cite pas les compagnons", !t.includes(compagnon), t.slice(0, 120)); }
  if (autreSoeur) { const t = await texte(tel[soeur], "rfRegle"); check("la règle du rôle ne cite pas la sœur", !t.includes(autreSoeur), t.slice(0, 120)); }
  for (const p of pages) await clic(p, "#roleFlipContinue");
  check("la carte de rôle se referme", await tous(pages, p => attendre(p, () => getComputedStyle(document.getElementById("roleRevealCover")).display === "none")));
}

// Élection du maire : tout le monde vote pour `maire`, qui vote pour `sonVote`
async function election({ mj, tel, pages, noms, id, etapeMJ }, maire, sonVote) {
  console.log("\n▶ Élection du maire");
  // D'abord les discours : le village chez le MJ seul, les téléphones en attente
  check("téléphones : l'écran d'attente de l'élection", await tous(pages, p => attendre(p, () => getComputedStyle(document.getElementById("dayDebateScreen")).display !== "none" && document.getElementById("ddTitre").innerText.includes("maire"))));
  check("pas encore de bouton « Voter »", await tous(pages, p => p.evaluate(() => !document.querySelector('#players button[onclick^="voteMayor"]'))));
  const lireVillage = () => mj.evaluate(() => [document.getElementById("mjVillageNom").innerText, document.getElementById("mjVillagePhrase").innerText]);
  const [village, phrase] = await lireVillage();
  check("MJ : le village et sa phrase à lire", await affiche(mj, "#mjVillage") && village.startsWith("Village") && phrase.length > 20, village + " / " + phrase);
  await clic(mj, "#mjVillageClassique");
  check("« Village classique » : plus rien à lire, et son bouton s'efface", await attendre(mj, () => ["mjVillage", "mjVillageClassique"].every(b => getComputedStyle(document.getElementById(b)).display === "none")));
  await clic(mj, "#mjAutreVillage");
  check("« Autre village » en tire un autre, avec sa question", await affiche(mj, "#mjVillage") && await attendre(mj, v => document.getElementById("mjVillageNom").innerText !== v && document.getElementById("mjVillagePhrase").innerText.length > 20, village));
  const [choisi] = await lireVillage();
  check("aucun téléphone ne connaît le village avant l'élection", await tous(pages, p => p.evaluate(v => !document.documentElement.innerHTML.includes(v), choisi)));
  // En partie, le MJ garde le QR code sous la main, pour un joueur qui a perdu la page
  await clic(mj, "#qrBtn");
  check("MJ : le symbole QR montre le code et la consigne du prénom", await attendre(mj, () => getComputedStyle(document.getElementById("qrFullscreen")).display !== "none" && document.querySelector("#qrFullscreenCode img")?.naturalWidth > 0 && document.getElementById("qrFullscreenConsigne").innerText.includes("même prénom")));
  await clic(mj, "#qrFullscreen button");
  await etapeMJ("MJ : « Lancer le vote » en haut", "Lancer le vote");
  check("le vote ouvert, l'écran d'attente s'efface", await tous(pages, p => attendre(p, () => getComputedStyle(document.getElementById("dayDebateScreen")).display === "none")));
  check("plus moyen de changer de village pendant le vote", await mj.evaluate(() => ["mjAutreVillage", "mjVillageClassique"].every(b => getComputedStyle(document.getElementById(b)).display === "none")));
  check("les boutons « Voter » du maire sont là", await tous(pages, p => attendre(p, n => document.querySelectorAll('#players button[onclick^="voteMayor"]').length === n, noms.length - 1)));
  const pourLeMaire = boutonJoueur("voteMayor", await id(maire));
  for (const n of noms) if (n !== maire) await clic(tel[n], pourLeMaire);
  await clic(tel[maire], boutonJoueur("voteMayor", await id(sonVote)));
  await sleep(1100);   // double toucher ignoré par le serveur juste après l'ouverture
  await etapeMJ("MJ : « Valider le Maire » en haut", "Valider le Maire");
  check("MJ : la carte du maire nomme le village", await attendre(mj, v => document.getElementById("mjMaireSousTitre").textContent.toLowerCase().includes(v.toLowerCase()), choisi));
  check("la carte du maire s'affiche partout, avec le nom du village", await tous(pages, p => attendre(p, v => document.getElementById("mayorCard").hasAttribute("data-open") && document.getElementById("mayorCardTexte").textContent.toLowerCase().includes(v.toLowerCase()), choisi)));
}

// Un téléphone qui regarde la liste des joueurs, autre que celui de `nom`
const temoinPhoto = ({ noms }, nom) => noms.find(n => n !== nom);

// Fin de partie : le MJ lance la victoire (bouton du bas de sa tablette), puis l'écran de fin sur
// tous les téléphones, qui annonce la victoire du village
async function victoireDuVillage({ mj, tel, pages }, temoin) {
  console.log("\n▶ Fin de partie");
  check("le MJ voit « 🏆 Lancer la victoire »", await affiche(mj, "#mjVictoireBouton", 30000));
  check("pas de « Continuer » à côté de la victoire", await mj.evaluate(() => getComputedStyle(document.getElementById("mjVoteDeathContinuer")).display === "none"));
  await clic(mj, "#mjVictoireBouton");
  check(`l'écran de fin s'affiche sur les ${pages.length} téléphones`, await tous(pages, p => affiche(p, "#endCard", 30000)));
  const titre = await texte(tel[temoin], "endTitle");
  check("il annonce la victoire du village", /village/i.test(titre), titre);
  check("la tablette revient à son écran principal (cartes refermées)", await mj.evaluate(() => ["dayRecapCard", "mjVoteDeathCard"].every(c => getComputedStyle(document.getElementById(c)).display === "none")));
}

// Entre deux parties : un téléphone perd la connexion et revient par « Rejoindre » (refusé entre-temps,
// son prénom oublié). Sa photo doit revenir chez les autres, pas seulement sur son propre écran.
async function photoApresCoupure({ tel }, nom, temoin) {
  console.log("\n▶ Photo après une coupure entre deux parties");
  const voitSaPhoto = ([n]) => !!(players.find(p => p.name === n) || {}).photo;
  await tel[nom].evaluate(photo => { ecrireIdentite("lgPhoto", photo); socket.emit("setPhoto", photo); }, "data:image/gif;base64,R0lGODlhAQABAAAAACw=");
  check("les autres voient sa photo", await attendre(tel[temoin], voitSaPhoto, [nom]));
  await tel[nom].evaluate(() => { socket.disconnect(); sessionStorage.removeItem("lgName"); });
  await attendre(tel[temoin], ([n]) => !players.some(p => p.name === n), [nom]);
  await tel[nom].evaluate(n => { socket.connect(); document.getElementById("name").value = n; setTimeout(join, 800); }, nom);
  check("revenu par « Rejoindre », il a toujours sa photo chez les autres", await attendre(tel[temoin], voitSaPhoto, [nom]));
}

// ═══════════════════════════════════════════════════════════════════════════════════════
async function partieVillage(P) {
  const { mj, tel, noms, roleDe, id, etapeMJ, bulletinMJ } = P;
  const loups = noms.filter(n => roleDe[n] === "Loup"), vill = noms.filter(n => roleDe[n] !== "Loup");
  const soeurs = noms.filter(n => roleDe[n] === "Sœurs");
  check("2 loups et 4 villageois, dont 2 Sœurs", loups.length === 2 && vill.length === 4 && soeurs.length === 2, roleDe);
  const [L1, L2] = loups, [V1, V2, V3, V4] = vill;

  await decouvrirRoles(P, [L1, L2], soeurs);
  await election(P, V4, V3);
  const carteMaire = await tel[V1].evaluate(() => ({ nom: document.getElementById("mayorCardNom").innerText, photo: document.getElementById("mayorCardPhoto").children.length }));
  check("elle montre le nom et la photo du maire", carteMaire.nom === V4 && carteMaire.photo === 1, carteMaire);

  const morts = [];
  const vivants = () => noms.filter(n => !morts.includes(n));
  const nuit = async (num, tueurs, victime) => {
    console.log(`\n▶ Nuit ${num}`);
    check(`nuit ${num} : les villageois vivants ont le voile de nuit`, await tous(vivants().filter(n => !tueurs.includes(n)).map(n => tel[n]), p => affiche(p, "#nightCoverScreen", 30000)));
    const vid = await id(victime), attaque = boutonJoueur("voteWolf", vid);
    check(`nuit ${num} : les loups ont leurs boutons « Attaquer »`, await tous(tueurs.map(n => tel[n]), p => attendre(p, PRESENT, attaque)));
    check(`nuit ${num} : plus de « Vote terminé ! » sur leur écran`, await tous(tueurs.map(n => tel[n]), p => p.evaluate(() => document.getElementById("status").innerText === "")));
    for (const n of tueurs) await clic(tel[n], attaque);
    // Les loups voient le nombre de voix sur la ligne, jamais qui vote pour qui (2026-11-19)
    check(`nuit ${num} : les loups voient ${tueurs.length} voix sur ${victime}, pas qui vote pour qui`, await tous(tueurs.map(n => tel[n]), p => attendre(p, ([v, n]) => {
      const ligne = document.querySelector(`#players .voix-ligne[data-joueur="${v}"]`);
      return !!ligne && ligne.textContent === String(n) && !document.querySelector("#players .votants > *");
    }, [vid, tueurs.length])));
    check(`nuit ${num} : le MJ voit les votes des loups en haut`, await attendre(mj, v => document.getElementById("wolfVotes").innerText.includes(v), victime));
    await etapeMJ(`nuit ${num} : MJ « Valider l'attaque des loups »`, "Valider l'attaque");
    morts.push(victime);
    const temoins = vivants().map(n => tel[n]);
    check(`aube ${num} : la carte du matin nomme ${victime}, avec sa photo`, await tous(temoins, p => attendre(p, CARTE, [victime, 1], 30000)));
    check(`aube ${num} : pas de bouton « Continuer » (le MJ mène)`, await tous(temoins, p => p.evaluate(() => getComputedStyle(document.getElementById("deathCardBtn")).display === "none")));
    await etapeMJ(`aube ${num} : MJ « Lancer le débat »`, "Lancer le débat");
    check(`jour ${num} : écran de débat chez les vivants`, await tous(temoins, p => affiche(p, "#dayDebateScreen")));
    // Vrais clics aux coordonnées du bouton, le second au même endroit : un écran par-dessus, ou un
    // bouton qui bouge quand le rôle apparaît, les feraient rater
    const [x, y] = await temoins[0].evaluate(() => { const r = document.getElementById("ddRoleRevealBtn").getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height - 3]; });
    await temoins[0].mouse.click(x, y);
    check(`jour ${num} : « Mon rôle » s'ouvre d'un toucher`, await affiche(temoins[0], "#ddRoleReveal"));
    await temoins[0].mouse.click(x, y);
    check(`jour ${num} : et se referme au suivant, au même endroit`, await temoins[0].evaluate(() => getComputedStyle(document.getElementById("ddRoleReveal")).display === "none"));
    check(`jour ${num} : écran de mort chez ${victime}`, await affiche(tel[victime], "#deadFullScreen"));
  };
  const vote = async (num, condamne, sonVote) => {
    console.log(`\n▶ Vote du jour ${num}`);
    await etapeMJ(`jour ${num} : MJ « Lancer le vote »`, "Lancer le vote", 30000);
    const votants = vivants(), autres = votants.filter(n => n !== condamne).map(n => tel[n]);
    const contre = boutonJoueur("voteDay", await id(condamne)), sien = boutonJoueur("voteDay", await id(sonVote));
    check(`jour ${num} : boutons « Voter » chez les vivants`, await tous(autres, p => attendre(p, PRESENT, contre)));
    // Le dernier votant regarde : les votes qui arrivent s'écrivent sur les lignes sans bouger son bouton
    const dernier = votants.filter(n => n !== condamne).at(-1), idCondamne = await id(condamne);
    const hauteur = () => tel[dernier].evaluate(s => document.querySelector(s).getBoundingClientRect().top, contre);
    const hauteurAvant = await hauteur();
    for (const n of votants) if (n !== dernier) await clic(tel[n], n === condamne ? sien : contre);
    // Le vote est caché (2026-12-13) : pas de voix sur les lignes, seulement « A voté », et pas de
    // « qui vote pour qui » ; ensuite, à 4 vivants ou moins, les bulletins s'ouvrent un par un (le
    // Dépouillement), au-delà tous les votes s'affichent ensemble (la Révélation)
    const secret = votants.length <= 4;
    check(`jour ${num} : vote caché, pas de voix sur les lignes mais « A voté »`, await attendre(tel[dernier], ([j]) => document.querySelector(`.voix-ligne[data-joueur="${j}"]`).textContent.trim() === "" && document.getElementById("players").innerText.includes("A voté"), [idCondamne]));
    const hauteurApres = await hauteur();
    check(`jour ${num} : les votes reçus ne déplacent pas le bouton « Voter »`, Math.abs(hauteurApres - hauteurAvant) < 1, `${hauteurAvant} puis ${hauteurApres}`);
    check(`jour ${num} : pas de « qui vote pour qui » pendant le vote`, await tel[dernier].evaluate(() => !document.querySelector("#players .votants > *")));
    await clic(tel[dernier], contre);
    await etapeMJ(`jour ${num} : MJ « Terminer le vote »`, "Terminer le vote");
    if (!secret) {
      check(`jour ${num} : la Révélation s'ouvre chez les vivants, les morts et le MJ`, await tous([...autres, ...morts.map(n => tel[n]), mj], p => affiche(p, p === mj ? "#mjRevelation" : "#revelationPanel", 15000)));
      check(`jour ${num} : ${condamne} en tête, avec ses ${votants.length - 1} voix`, await attendre(autres[0], ([c, nb]) => {
        const tete = document.querySelector("#revelationScene .rev-ligne.rev-tete");
        return !!tete && tete.querySelector(".rev-nom").innerText === c && tete.querySelector(".rev-compte").innerText === String(nb);
      }, [condamne, votants.length - 1]));
    }
    if (secret) {
      check(`jour ${num} : le dépouillement s'ouvre chez les vivants et les morts`, await tous([...autres, ...morts.map(n => tel[n])], p => affiche(p, "#depouillementPanel", 20000)));
      for (let i = 1; i <= votants.length; i++) await bulletinMJ(`jour ${num}`, `(${i}/${votants.length})`);
      await bulletinMJ(`jour ${num}`, "L'annonce");
    }
    morts.push(condamne);
    check(`jour ${num} : la carte du vote nomme ${condamne}`, await tous(autres, p => attendre(p, CARTE, [condamne, 1])));
  };

  check("Sœurs : au réveil, le prénom de l'autre sœur", await attendre(tel[soeurs[0]], n => getComputedStyle(document.getElementById("sistersPanel")).display !== "none" && document.getElementById("sistersNom").innerText === n, soeurs[1], 30000));
  await nuit(1, [L1, L2], V1);
  console.log("\n▶ Tablette du MJ rechargée en plein jour");
  const mortsAvant = await texte(mj, "mjDeathLogList");
  mj.once("dialog", d => d.accept());   // « Une partie est en cours — vraiment quitter ? »
  await mj.reload({ waitUntil: "domcontentloaded" });
  check("MJ rechargé : la chronique des morts est la même qu'avant", await attendre(mj, t => document.getElementById("mjDeathLogList").innerText === t && t.length > 0, mortsAvant), mortsAvant);
  check("MJ rechargé : les personnages sont là", await attendre(mj, ns => ns.every(n => document.getElementById("roles").innerText.includes(n)), noms));
  await vote(1, L1, V3);
  await nuit(2, [L2], V2);
  await vote(2, L2, V3);
  await victoireDuVillage(P, V3);
}

// ═══════════════════════════════════════════════════════════════════════════════════════
async function partieRoles(P) {
  const { mj, tel, noms, roleDe, id, choisir, etapeMJ } = P;
  const [loup, voy, salv, corb, sorc, chass, pf, vill, cupi] = ["Loup", "Voyante", "Salvateur", "Corbeau", "Sorcière", "Chasseur", "PetiteFille", "Villageois", "Cupidon"].map(r => noms.find(n => roleDe[n] === r));
  check("un joueur par rôle", [loup, voy, salv, corb, sorc, chass, pf, vill, cupi].every(Boolean), roleDe);
  await decouvrirRoles(P);
  await election(P, vill, voy);

  console.log("\n▶ Nuit 1 — Cupidon");
  check("Cupidon : la liste des 9 vivants, avec photos", await attendre(tel[cupi], LISTE, ["#cupidTargets", 9], 30000));
  check("pendant son choix, la liste des joueurs est cachée", !(await tel[cupi].evaluate(AFFICHE, "#playersSection")));
  await choisir(tel[cupi], "#cupidTargets", vill);
  check("à 1 joueur, « Unir » reste grisé", await tel[cupi].evaluate(() => document.getElementById("cupidValider").disabled));
  await choisir(tel[cupi], "#cupidTargets", voy);
  await clic(tel[cupi], "#cupidValider");
  check("les deux amoureux se voient au réveil", await tous([tel[vill], tel[voy]], p => affiche(p, "#amoureuxPanel", 30000)));

  console.log("\n▶ Nuit 1 — Salvateur");
  check("Salvateur : la liste des 9 vivants, avec photos", await attendre(tel[salv], LISTE, ["#salvateurTargets", 9], 30000));
  await choisir(tel[salv], "#salvateurTargets", vill);

  console.log("\n▶ Nuit 1 — Loup");
  const attaque = boutonJoueur("voteWolf", await id(chass));
  check("le loup a ses boutons « Attaquer »", await attendre(tel[loup], PRESENT, attaque, 30000));
  await clic(tel[loup], attaque);
  await etapeMJ("MJ « Valider l'attaque des loups »", "Valider l'attaque");

  console.log("\n▶ Nuit 1 — Voyante");
  check("Voyante : la liste des 8 autres vivants, avec photos", await attendre(tel[voy], LISTE, ["#seerTargets", 8], 30000));
  check("pendant son choix, la liste des joueurs est cachée", !(await tel[voy].evaluate(AFFICHE, "#playersSection")));
  await choisir(tel[voy], "#seerTargets", loup);
  check("vision : la carte nomme le loup, avec sa photo", await attendre(tel[voy], CARTE, [loup + " est Loup-Garou", 1]));
  await clic(tel[voy], "#deathCardBtn");

  console.log("\n▶ Nuit 1 — Petite Fille");
  check("Petite Fille : la liste des 8 autres vivants, avec photos", await attendre(tel[pf], LISTE, ["#petiteFilleBtns", 8], 30000));
  const choix = [loup, voy, corb];
  for (const n of choix.slice(0, 2)) await choisir(tel[pf], "#petiteFilleBtns", n);
  check("à 2 joueurs, « Découvrir » reste grisé", await tel[pf].evaluate(() => document.getElementById("petiteFilleConfirmBtn").disabled));
  await choisir(tel[pf], "#petiteFilleBtns", corb);
  check("à 3 joueurs, « Découvrir » s'allume", await tel[pf].evaluate(() => !document.getElementById("petiteFilleConfirmBtn").disabled));
  await clic(tel[pf], "#petiteFilleConfirmBtn");
  check("résultat : « Au moins un Loup », avec les 3 photos", await attendre(tel[pf], CARTE, ["Au moins un Loup", 3]));
  await clic(tel[pf], "#deathCardBtn");

  console.log("\n▶ Nuit 1 — Corbeau");
  check("Corbeau : la liste des 9 vivants, avec photos", await attendre(tel[corb], LISTE, ["#corbeauTargets", 9], 30000));
  await choisir(tel[corb], "#corbeauTargets", salv);

  console.log("\n▶ Nuit 1 — Sorcière");
  check("Sorcière : « Sauver … ? » avec la victime", await attendre(tel[sorc], v => getComputedStyle(document.getElementById("witchPanel")).display !== "none" && document.getElementById("witchEtape").innerText.includes("Sauver " + v), chass, 30000));
  await clic(tel[sorc], "#witchEtape button", "Non");
  check("Sorcière : « Utiliser la potion de mort ? »", await attendre(tel[sorc], () => document.getElementById("witchEtape").innerText.includes("potion de mort")));
  await clic(tel[sorc], "#witchEtape button", "Oui");
  check("Sorcière : la liste « Qui empoisonner ? » (7, ni elle ni la victime), avec photos", await attendre(tel[sorc], LISTE, ["#witchCibles", 7]));
  await clic(tel[sorc], "#witchEtape button", "Passer");

  console.log("\n▶ Aube — le Chasseur");
  const temoins = noms.filter(n => n !== chass).map(n => tel[n]);
  check("la carte du matin nomme le Chasseur, avec sa photo", await tous(temoins, p => attendre(p, CARTE, [chass, 1], 30000)));
  // Chaque téléphone note la carte affichée juste après le tir (l'écran de fin la recouvre aussitôt)
  for (const p of temoins) await p.evaluate(() => socket.on("chasseurATire", () => setTimeout(() => {
    window.__tir = document.getElementById("dayDeathCard").innerText + "|" + document.getElementById("deathPhotos").children.length;
  }, 50)));
  await etapeMJ("MJ « Le Chasseur tire »", "Le Chasseur tire");
  check("Chasseur : la liste des 8 vivants, avec photos", await attendre(tel[chass], LISTE, ["#chasseurTargets", 8]));
  await choisir(tel[chass], "#chasseurTargets", loup);
  check("tous voient « Le Chasseur a tiré » sur le loup, avec sa photo", await tous(temoins, p => attendre(p, l => (window.__tir || "").includes("Le Chasseur a tiré") && window.__tir.includes(l) && window.__tir.endsWith("|1"), loup)));
  await victoireDuVillage(P, vill);
  const roles = await texte(mj, "roles"), morts = await texte(mj, "mjDeathLogList");
  check("MJ : les rôles portent leur nom (« Petite Fille », « Loup-Garou »)", roles.includes("Petite Fille") && roles.includes("Loup-Garou") && !roles.includes("PetiteFille"), roles.slice(0, 160));
  check("MJ : la chronique cite le Chasseur et le loup", morts.includes(chass) && morts.includes(loup), morts);
  await photoApresCoupure(P, vill, temoinPhoto(P, vill));
}

// ═══════════════════════════════════════════════════════════════════════════════════════
async function partieQuete(P) {
  const { mj, tel, pages, noms, roleDe, choisir, etapeMJ } = P;
  const loup = noms.find(n => roleDe[n] === "Loup"), [maire, autre] = noms.filter(n => n !== loup);
  for (const p of pages) await p.evaluate(() => closeRoleReveal());
  await election(P, maire, autre);
  await etapeMJ("MJ « Valider l'attaque des loups », sans victime", "Valider l'attaque", 40000);

  console.log("\n▶ La quête du premier jour");
  check("MJ : la carte de l'aube mène à la quête", await attendre(mj, () => [...document.querySelectorAll("#dayRecapActions button")].some(b => b.textContent.includes("La quête du jour")), null, 30000));
  await mj.evaluate(() => [...document.querySelectorAll("#dayRecapActions button")].find(b => b.textContent.includes("La quête du jour")).click());
  check("MJ : la quête prend la place du débat et du vote", await affiche(mj, "#mjSectionQuete") && !(await mj.evaluate(AFFICHE, "#mjSectionDay")));
  await etapeMJ("MJ « Lancer la quête »", "Lancer la quête");
  check("chaque téléphone montre son partenaire", await tous(pages, p => attendre(p, () => document.getElementById("quetePanel").style.display === "flex" && document.getElementById("quetePanel").innerText.includes("Ton partenaire"))));
  const ecran = n => texte(tel[n], "quetePanel"), moitie = [];
  for (const [i, bouton] of ["Premier mot", "Second mot"].entries()) {
    await etapeMJ(`MJ « ${bouton} »`, bouton);
    await tous(pages, p => attendre(p, () => /Retiens ce mot|découvre son mot/.test(document.getElementById("quetePanel").innerText)));
    const mots = {};
    for (const n of noms) mots[n] = await tel[n].evaluate(() => (document.querySelector("#quetePanel .quete-mot") || {}).innerText || null);
    const mimes = noms.filter(n => mots[n]), observateurs = noms.filter(n => !mots[n]);
    moitie.push(mimes.join());
    check(`mot ${i + 1} : deux joueurs miment, chacun le sien`, mimes.length === 2 && mots[mimes[0]] !== mots[mimes[1]], mots);
    // Les deux d'abord, le temps que les mots s'affichent
    const mimeDe = {};
    for (const n of observateurs) {
      const vu = await ecran(n), mime = mimeDe[n] = mimes.find(m => vu.includes(m));
      check(`mot ${i + 1} : ${n} regarde ${mime}, sans son mot`, !!mime && !(await tel[n].evaluate(m => document.documentElement.innerHTML.includes(">" + m + "<"), mots[mime])), vu);
    }
    check(`mot ${i + 1} : pendant le mime, celui qui mime ne voit que le temps`, await tous(mimes.map(n => tel[n]), p => attendre(p, () => /^\s*\d+ s\s*$/.test(document.getElementById("quetePanel").innerText))), await ecran(mimes[0]));
    for (const n of observateurs) {
      const mime = mimeDe[n];
      check(`mot ${i + 1} : ${n} a six mots au choix`, await attendre(tel[n], () => document.querySelectorAll("#quetePanel .quete-mots button").length === 6));
      await clic(tel[n], "#quetePanel .quete-mots button", mots[mime]);
    }
  }
  check("les rôles ont changé au second mot", moitie[0] !== moitie[1], moitie);
  check("tous voient « Réussi »", await tous(pages, p => attendre(p, () => document.getElementById("quetePanel").innerText.includes("Réussi"))));
  await etapeMJ("MJ « Donner la récompense » au maire", "Donner la récompense à " + maire);
  check("le maire choisit parmi les 3 autres, avec photos", await attendre(tel[maire], LISTE, ["#queteListe", 3]));
  await choisir(tel[maire], "#queteListe", loup);
  check("à 1 joueur, « Valider » reste grisé", await tel[maire].evaluate(() => document.getElementById("queteValider").disabled));
  await choisir(tel[maire], "#queteListe", autre);
  await clic(tel[maire], "#queteValider");
  check("le maire apprend le rôle de l'un des deux", await attendre(tel[maire], ([l, a]) => { const t = document.getElementById("quetePanel").innerText; return (t.includes(l) && t.includes("Loup-Garou")) || (t.includes(a) && t.includes("Villageois")); }, [loup, autre]));
  check("les autres n'en voient rien", await tous(noms.filter(n => n !== maire).map(n => tel[n]), p => p.evaluate(() => !/Loup-Garou|Villageois|Désigne/.test(document.getElementById("quetePanel").innerText))));
  await clic(tel[maire], "#queteVu");
  check("« OK, j'ai vu » referme la réponse", await attendre(tel[maire], () => !/Loup-Garou|Villageois/.test(document.getElementById("quetePanel").innerText)));
  await etapeMJ("MJ « Lancer la nuit »", "Lancer la nuit");
  // Le MJ de test a pu déjà appeler les loups : le loup voit alors ses victimes, pas le voile
  check("la nuit tombe sur tous les téléphones", await tous(pages, p => attendre(p, () => document.getElementById("quetePanel").style.display === "none" && (getComputedStyle(document.getElementById("nightCoverScreen")).display !== "none" || (phase === "wolves" && role === "Loup")))));
}

async function main() {
  console.log("═".repeat(62) + "\n🐺 LOUP-GAROU — Parties dans de vrais navigateurs\n" + "═".repeat(62));
  const navigateur = await puppeteer.launch({
    executablePath: CHROME, headless: true,
    args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--mute-audio"],
  });
  await partie(navigateur, "PARTIE 1 — 2 loups, 4 villageois dont 2 Sœurs", 3107, ["Ana", "Bob", "Cyd", "Dan", "Eve", "Fox"], { loup: 2, sisters: 2 }, partieVillage);
  await partie(navigateur, "PARTIE 2 — les rôles qui choisissent", 3112, ["Gil", "Hal", "Ivy", "Jon", "Kim", "Lou", "Max", "Ned", "Oz"],
    { loup: 1, voyante: 1, salvateur: 1, corbeau: 1, sorciere: 1, chasseur: 1, petiteFille: 1, cupidon: 1 }, partieRoles);
  await partie(navigateur, "PARTIE 3 — la quête du premier jour", 3120, ["Pam", "Quentin", "Rose", "Sam"], { loup: 1, quete: true }, partieQuete);
  check("aucune erreur JavaScript dans les pages", erreursJS.length === 0, erreursJS.slice(0, 5).join(" ‖ "));
  await navigateur.close();
  process.exit(bilan());
}
main().catch(arret);
