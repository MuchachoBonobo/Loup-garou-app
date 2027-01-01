// tests/vote-telephone.js — Après une coupure, chaque téléphone peut voter dès l'ouverture du vote
// (deuxième soirée : un joueur a dû recharger sa page pour voter). Une seule partie, un téléphone par
// mésaventure ; le vote se fait au doigt, sur le bouton, qui ne doit être recouvert par rien.
// Emma passe en 4G pour de bon : son « Wi-Fi » est un relais (port 3124) qui avale tout sans répondre.
// Chrome invisible, ports 3123 et 3124. Lancement : npm run test:navigateur ou node tests/vote-telephone.js
"use strict";
/* global window, document, Event, socket, join, closeRoleReveal */
const net = require("net");
const puppeteer = require("puppeteer-core");
const { sleep, demarrerServeur, arreterServeur, connecter, connecterMJ, attendrePhase, piloterMJ, compteur } = require("./outils");
const PORT = 3123, PORT_RELAIS = 3124, URL = `http://localhost:${PORT}/`;
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const { check, bilan, arret } = compteur();

const quitter = p => p.evaluate(() => { socket.disconnect(); });
const revenir = p => p.evaluate(() => { socket.connect(); });
const connexionMorte = p => p.evaluate(() => { socket.io.engine.transport.ws.onmessage = () => {}; });

// Le Wi-Fi d'un téléphone : coupé, il ne refuse rien et ne répond plus, comme une adresse du routeur
// appelée depuis la 4G. Rétabli, seules les nouvelles connexions passent.
function relais() {
  let coupe = false;
  const paires = new Set();
  const serveur = net.createServer(c => {
    c.on("error", () => {});
    if (coupe) { c.resume(); return; }
    const s = net.connect(PORT, "127.0.0.1"), paire = { morte: false };
    paires.add(paire); s.on("error", () => {});
    c.on("data", d => { if (!paire.morte) s.write(d); }); s.on("data", d => { if (!paire.morte) c.write(d); });
    c.on("close", () => { if (!paire.morte) s.destroy(); }); s.on("close", () => { if (!paire.morte) c.destroy(); });
  });
  return new Promise(r => serveur.listen(PORT_RELAIS, () => r({ couper: () => { coupe = true; paires.forEach(p => { p.morte = true; }); }, retablir: () => { coupe = false; } })));
}

(async () => {
  const wifiEmma = await relais();
  const srv = await demarrerServeur(PORT, { env: { RETRAIT_SALON_MS: "60000" } });
  const navigateur = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--mute-audio"] });
  const erreurs = [];
  try {
    const { mj } = await connecterMJ(PORT);
    piloterMJ(mj, { delai: 200, loupsApres: 900 });
    const autres = [];
    for (let i = 0; i < 4; i++) autres.push(await connecter(PORT, "Joueur" + i));
    // Chaque téléphone a son propre navigateur (son numéro, son prénom)
    const telephone = async (nom, adresse = URL) => {
      const p = await (await navigateur.createBrowserContext()).newPage();
      p.on("pageerror", e => erreurs.push(e.message));
      await p.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true });
      await p.goto(adresse); await sleep(700);
      await p.evaluate(n => { document.getElementById("introScreen").click(); document.getElementById("name").value = n; }, nom);
      await sleep(700); await p.evaluate(() => join());
      return p;
    };
    const [maire, morte, veille, absent, emma] = await Promise.all([["Anna"], ["Bruno"], ["Chloe"], ["David"], ["Emma", `http://localhost:${PORT_RELAIS}/`]].map(x => telephone(...x)));
    const tous = [maire, morte, veille, absent, emma];
    // Ses essais, plus rapprochés que les vrais (1,8 s au lieu de 7) pour ne pas attendre une minute
    await emma.evaluate(() => { socket.io.timeout(1300).reconnectionDelay(500).reconnectionDelayMax(500).randomizationFactor(0); window.__essais = 0; socket.on("connect_error", () => { window.__essais++; }); });
    await sleep(500);

    let attente = attendrePhase(mj, "mayorVote");
    mj.emit("assignRoles", { loup: 2, conseil: false, autoMode: false, mjPilotedDay: true }); await attente; await sleep(700);
    await Promise.all(tous.map(p => p.evaluate(async () => { document.getElementById("roleFlip").click(); await new Promise(r => setTimeout(r, 900)); closeRoleReveal(); })));
    attente = attendrePhase(mj, "crepuscule"); mj.emit("maireAuSort"); await attente; await sleep(500);
    wifiEmma.couper();
    await quitter(maire);
    const jour = attendrePhase(mj, "day", 25000);
    await sleep(1500); mj.emit("mjLancerNuit"); await jour; await sleep(1500);
    mj.emit("mjFinAnnonceMatin"); await sleep(900);
    await revenir(maire); await quitter(absent); await connexionMorte(morte); await connexionMorte(veille); await sleep(1200);
    mj.emit("startVote", 1); await sleep(300);
    const debut = Date.now();
    await revenir(absent);
    await veille.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); });

    // Attend que le bouton « Voter » soit touchable, le touche, et attend la réponse du serveur
    const voter = async (p, delaiMs) => {
      let ou = null;
      while (!ou && Date.now() - debut < delaiMs) {
        ou = await p.evaluate(() => {
          const b = [...document.querySelectorAll("#players button")].find(x => x.textContent.includes("Voter"));
          if (!b) return null;
          b.scrollIntoView({ block: "center" });
          const q = b.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2;
          return b.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
        });
        if (!ou) await sleep(200);
      }
      if (!ou) return "bouton introuvable ou recouvert";
      const quand = Date.now() - debut;
      const compte = p.evaluate(() => new Promise(f => { socket.once("monVoteJour", () => f(true)); setTimeout(() => f(false), 3000); }));
      await sleep(60); await p.touchscreen.tap(ou.x, ou.y);
      return await compte ? quand : "vote non compté";
    };
    const vu = r => typeof r === "number" ? Math.round(r / 100) / 10 + " s" : r;
    let r = await voter(maire, 2500);
    check("coupé pendant la carte du maire, revenu au débat : la carte ne cache plus le vote", typeof r === "number", vu(r));
    r = await voter(absent, 4000);
    check("absent à l'ouverture du vote : il vote dès son retour", typeof r === "number", vu(r));
    r = await voter(veille, 7000);
    check("connexion morte pendant la veille : rouverte dès que l'écran se rallume", typeof r === "number", vu(r));
    r = await voter(morte, 15000);
    check("connexion morte, page à l'écran : rouverte seule, à temps pour voter", typeof r === "number", vu(r));
    // Six essais sans réponse suffisaient à bloquer le navigateur : on en laisse passer huit
    while (await emma.evaluate(() => window.__essais) < 8 && Date.now() - debut < 25000) await sleep(200);
    const essais = await emma.evaluate(() => window.__essais);
    wifiEmma.retablir(); const retour = Date.now() - debut;
    r = await voter(emma, retour + 9000);
    check("longtemps en 4G, revenue sur le Wi-Fi : elle vote sans recharger", essais >= 8 && typeof r === "number", essais + " essais, " + vu(typeof r === "number" ? r - retour : r));
    check("aucune erreur JavaScript", erreurs.length === 0, erreurs);
    [mj, ...autres].forEach(s => s.close());
  } finally {
    await navigateur.close();
    await arreterServeur(srv, { brutal: true });
  }
  process.exit(bilan());
})().catch(arret);
