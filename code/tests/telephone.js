// tests/telephone.js — Les téléphones après la deuxième soirée : le bouton « retour » ne fait
// plus quitter la page, une page rouverte depuis le QR code reprend sa place en pleine partie (elle
// voyait la nuit sans son rôle, « Rejoindre » caché dessous), et le crayon du salon change le prénom.
// Chrome invisible (comme tests/navigateur.js), port 3121.
// Lancement : npm run test:navigateur (après tests/navigateur.js) ou node tests/telephone.js
"use strict";
/* global window, document, getComputedStyle, sessionStorage, history, socket, role, phase */
const puppeteer = require("puppeteer-core");
const { sleep, demarrerServeur, arreterServeur, connecter, connecterMJ, attendre, compteur } = require("./outils");
const PORT = 3121, URL = `http://localhost:${PORT}/`;
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const { check, bilan, arret } = compteur();

(async () => {
  const srv = await demarrerServeur(PORT);
  const navigateur = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--mute-audio"] });
  const erreurs = [];
  const telephone = async () => {
    const p = await navigateur.newPage();
    p.on("pageerror", e => erreurs.push(e.message));
    await p.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true });
    await p.goto(URL); await sleep(800);
    return p;
  };
  const valeur = (p, f, ...a) => p.evaluate(f, ...a);
  const BOUTON = "#lobby > button[onclick='join()']";
  const joueurs = [];
  try {
    const { mj } = await connecterMJ(PORT);
    mj.on("players", l => { joueurs.length = 0; joueurs.push(...l); });
    const Bruno = await connecter(PORT, "Bruno");
    const autres = [await connecter(PORT, "Chloe"), await connecter(PORT, "David")];

    console.log("\n▶ Le salon : le crayon");
    let tel = await telephone();
    await valeur(tel, () => { window.__memePage = 1; });
    await tel.click("#introScreen"); await sleep(1000);
    await tel.type("#name", "Anna"); await tel.click(BOUTON); await sleep(600);
    check("le prénom s'affiche, avec son crayon", await valeur(tel, () => document.getElementById("monPrenom").textContent === "Anna" && getComputedStyle(document.getElementById("crayonPrenom")).display !== "none"));
    await tel.click("#crayonPrenom"); await sleep(300);
    check("le crayon ramène le champ, prérempli, avec « Valider »", await valeur(tel, b => document.getElementById("name").value === "Anna" && document.querySelector(b).textContent === "Valider", BOUTON));
    const saisir = async nom => { await valeur(tel, () => { document.getElementById("name").value = ""; }); await tel.type("#name", nom); await tel.click(BOUTON); await sleep(500); };
    await saisir("bruno");
    check("un prénom déjà pris est refusé", await valeur(tel, () => document.getElementById("status").innerText.includes("déjà pris")) && joueurs.map(j => j.name).includes("Anna"));
    await saisir("Annie");
    check("le nouveau prénom remplace l'ancien, partout", await valeur(tel, () => document.getElementById("monPrenom").textContent === "Annie" && sessionStorage.getItem("lgName") === "Annie" && getComputedStyle(document.getElementById("name")).display === "none") && joueurs.map(j => j.name).join() === "Bruno,Chloe,David,Annie", joueurs.map(j => j.name));
    check("le bouton redevient « Rejoindre »", await valeur(tel, b => document.querySelector(b).textContent === "Rejoindre", BOUTON));

    console.log("\n▶ Le bouton « retour »");
    check("une étape d'historique est posée au toucher", await valeur(tel, () => !!(history.state && history.state.garde)));
    await tel.goBack({ timeout: 3000 }).catch(() => {});
    await sleep(500);
    check("« retour » laisse la page du jeu ouverte et connectée", await valeur(tel, () => window.__memePage === 1 && socket.connected));

    console.log("\n▶ Page rouverte depuis le QR code");
    const fantome = await connecter(PORT);
    fantome.emit("register", "Annie", { reprise: true }); await sleep(400);
    check("au salon, la reprise automatique ne fait rien (« Rejoindre » reste)", joueurs.length === 4 && joueurs.find(j => j.name === "Annie").id !== fantome.id);
    fantome.close();
    mj.emit("assignRoles", { loup: 1, conseil: false, autoMode: false, mjPilotedDay: true });
    await attendre(mj, "phase", 4000, p => p === "mayorVote");
    await sleep(800);
    const sonRole = await valeur(tel, () => role);
    check("la partie donne un rôle au téléphone", !!sonRole, sonRole);
    Bruno.emit("renommer", "Bob"); await sleep(300);
    check("en partie, impossible de changer de prénom", joueurs.some(j => j.name === "Bruno") && !joueurs.some(j => j.name === "Bob"));
    await tel.close(); await sleep(600);
    // Pendant ce temps, la partie avance jusqu'à la nuit
    mj.emit("maireAuSort");
    await attendre(mj, "phase", 9000, p => p === "crepuscule");
    mj.emit("mjLancerNuit"); await sleep(1500);
    tel = await telephone(); await sleep(700);
    const repris = await valeur(tel, () => ({ role, nom: sessionStorage.getItem("lgName") }));
    check("la page rouverte reprend sa place et son rôle, sans rien toucher", repris.role === sonRole && repris.nom === "Annie", repris);
    mj.emit("mjEtapeSuivante"); await sleep(1200);
    check("et suit la nuit comme les autres", await valeur(tel, () => phase !== "lobby" && getComputedStyle(document.getElementById("lobby")).display === "none"));

    console.log("\n▶ Une page qui n'a jamais rejoint, en pleine partie");
    const inconnu = await navigateur.createBrowserContext();
    const neuf = await inconnu.newPage();
    neuf.on("pageerror", e => erreurs.push(e.message));
    await neuf.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true });
    await neuf.goto(URL); await sleep(800);
    mj.emit("mjEtapeSuivante"); await sleep(1200);
    check("pas de voile de nuit par-dessus « Rejoindre »", await valeur(neuf, () => getComputedStyle(document.getElementById("nightCoverScreen")).display === "none" && getComputedStyle(document.getElementById("name")).display !== "none"));
    await inconnu.close();

    check("aucune erreur JavaScript", erreurs.length === 0, erreurs);
    [mj, Bruno, ...autres].forEach(s => s.close());
  } finally {
    await navigateur.close();
    await arreterServeur(srv, { brutal: true });
  }
  process.exit(bilan());
})().catch(arret);
