// tests/wifi.js — Le Wi-Fi du jeu, après la deuxième soirée : la tablette avertie quand elle n'est pas
// sur « La nuit du village », puis quand un téléphone l'a quitté ; et un téléphone coupé qui retrouve
// son propre prénom au salon (il se faisait répondre « déjà pris »). Sans navigateur, port 3122.
// Lancement : npm test ou node tests/wifi.js
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { sleep, demarrerServeur, arreterServeur, connecter, connecterMJ, compteur } = require("./outils");
const PORT = 3122;
const { check, bilan, arret } = compteur();

// Un faux réseau : le serveur lit ses adresses dans un fichier, que le test change en route
const FICHIER = path.join(os.tmpdir(), "loupgarou-test-wifi.json").replace(/\\/g, "/");
const FAUX_OS = FICHIER.replace(".json", ".cjs");
fs.writeFileSync(FAUX_OS, `require("os").networkInterfaces = () => JSON.parse(require("fs").readFileSync(${JSON.stringify(FICHIER)}, "utf8"));`);
const surLeWifi = adresse => fs.writeFileSync(FICHIER, JSON.stringify(adresse ? { wlan0: [{ family: "IPv4", address: adresse, internal: false }] } : {}));

const inscrire = (s, nom, telephone, reprise = false) => s.emit("register", nom, { telephone, reprise });
// Le téléphone quitte le Wi-Fi : plus rien ne passe, et rien ne l'annonce
const couperSansPrevenir = s => s.io.engine.transport.ws._socket.pause();

(async () => {
  surLeWifi("192.168.1.150");
  const srv = await demarrerServeur(PORT, { env: { ADRESSE_DU_JEU: "192.168.8.232", NODE_OPTIONS: `--require "${FAUX_OS}"`, SILENCE_MS: "8000", RETRAIT_SALON_MS: "60000" } });
  try {
    const { mj } = await connecterMJ(PORT);
    let reseau = null, etats = {}, joueurs = []; const alertes = [];
    mj.on("reseauMJ", r => { reseau = r; });
    mj.on("connexionsMJ", e => { etats = e; });
    mj.on("players", l => { joueurs = l; });
    mj.on("joueurPerdu", d => alertes.push(d.name));
    mj.emit("registerMJ"); await sleep(300);

    console.log("\n▶ La tablette");
    check("démarrée sur un autre Wi-Fi : avertie", !!reseau && reseau.horsWifi === true, reseau);
    surLeWifi("192.168.8.232"); await sleep(2600);
    check("revenue sur le bon : l'alerte tombe, l'adresse du QR code suit", reseau.horsWifi === false && reseau.url === `http://192.168.8.232:${PORT}`, reseau);
    surLeWifi(null); await sleep(2600);
    check("plus aucun Wi-Fi : avertie", reseau.horsWifi === true, reseau);
    surLeWifi("192.168.8.232"); await sleep(2600);

    console.log("\n▶ Le prénom, au salon");
    const etat = nom => { const p = joueurs.find(x => x.name === nom); return p && etats[p.id]; };
    const reponse = async (nom, telephone, reprise) => {
      const s = await connecter(PORT); let refus = null;
      s.on("registerError", m => { refus = m; });
      inscrire(s, nom, telephone, reprise); await sleep(400);
      return { s, refus, inscrit: joueurs.some(p => p.id === s.id) };
    };
    const a1 = await reponse("Anna", "tel-anna"), b = await reponse("Bruno", "tel-bruno"), c = await reponse("Chloe", "tel-chloe");
    let r = await reponse("Anna", "tel-autre");
    check("un autre téléphone : prénom refusé", !!r.refus && !r.inscrit, r.refus);
    r.s.close();
    r = await reponse("Anna", "tel-anna", true);
    check("un deuxième onglet ouvert seul ne prend pas la place", !r.inscrit && a1.s.connected);
    r.s.close();
    const a2 = await reponse("Anna", "tel-anna");
    check("QR code rescanné, « Rejoindre » : le même téléphone reprend son prénom", !a2.refus && a2.inscrit && joueurs.length === 3, a2.refus);
    check("… et son ancienne page est débranchée", !a1.s.connected);

    console.log("\n▶ Les téléphones qui quittent le Wi-Fi");
    b.s.emit("visibilite", false); await sleep(200);
    couperSansPrevenir(a2.s); couperSansPrevenir(b.s);
    await sleep(6000);
    check("pas d'alerte pour un silence de quelques secondes", etat("Anna") === "ok", etats);
    await sleep(8500);
    check("page à l'écran, plus de signe de vie : hors du Wi-Fi", etat("Anna") === "horsWifi", etats);
    check("écran éteint avant : simplement 🟠", etat("Bruno") === "veille", etats);
    check("les autres restent 🟢", etat("Chloe") === "ok", etats);
    const a3 = await reponse("Anna", "tel-anna", true);
    check("revenu, page rouverte au salon : il reprend sa place sans rien toucher", a3.inscrit && etat("Anna") === "ok" && joueurs.length === 3, etats);

    console.log("\n▶ En partie");
    mj.emit("assignRoles", { loup: 1, conseil: false, autoMode: false, mjPilotedDay: true }); await sleep(1500);
    c.s.close(); await sleep(400);
    check("coupure : 🔴 tout de suite", etat("Chloe") === "perdu", etats);
    await sleep(7500);
    check("page à l'écran quand elle a coupé : hors du Wi-Fi, sans deuxième message", etat("Chloe") === "horsWifi" && !alertes.includes("Chloe"), { etats, alertes });
    const c2 = await reponse("Chloe", "tel-chloe");
    check("revenu sur le Wi-Fi : 🟢", c2.inscrit && etat("Chloe") === "ok", etats);
    [mj, b.s, a2.s, a3.s, c2.s].forEach(s => s.close());
  } finally { await arreterServeur(srv, { brutal: true }); }
  process.exit(bilan());
})().catch(arret);
