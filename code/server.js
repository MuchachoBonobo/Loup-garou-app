/**
 * server.js — LOUP-GAROU (démarrage et câblage)
 *
 * Ce fichier ne fait QUE le câblage : lecture du .env, Express, Socket.io, registre des
 * évènements reçus des écrans, reconnexion par prénom, reprise après plantage. Toute la
 * logique de jeu vit dans les modules (voir la Carte du code de HANDOFF.md).
 */

const path = require("path");

// === Chargement automatique du .env (lecteur minimal, sans dépendance) ===
// IMPORTANT : doit être AVANT tout require de module métier — lights.js lit
// process.env au moment du require. Permet de lancer simplement `node server.js`.
try {
  require("fs").readFileSync(path.join(__dirname, ".env"), "utf8")
    .split(/\r?\n/).forEach(line => {
      const m = line.match(/^\s*([^#=]+?)\s*=\s*(.*?)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
    });
} catch { /* pas de .env : le jeu tourne simplement sans les lumières */ }

const express = require("express");
const app  = express();
const http = require("http").createServer(app);
// Délais de détection d'un joueur parti : un téléphone dont l'écran se verrouille, ou
// un onglet que le navigateur met en veille, ne répond plus pendant un moment. Avec les
// valeurs par défaut (25 s + 20 s), ces joueurs étaient déclarés partis très vite ; on
// laisse 25 s + 60 s pour qu'un verrouillage bref passe sans déconnexion visible.
const io   = require("socket.io")(http, { pingInterval: 5000, pingTimeout: 60000 });

// Modules métier
const S         = require("./state");
const { state, isMJ, playerName, buildFullState, idActuel, joueursAvecRole, versMJ, entreeRegistre, remplacerIdentifiant } = S;
// Choix reçus des téléphones : un identifiant de joueur périmé (écran construit avant une
// reconnexion) est traduit vers le joueur actuel. Fonctionne aussi pour une liste.
const actuel = x => Array.isArray(x) ? x.map(idActuel) : idActuel(x);
const council   = require("./council");
const roles     = require("./roles");
const phases    = require("./phases");
const votes     = require("./votes");
const quete     = require("./quete");
const log       = require("./logger");
const snapshot  = require("./snapshot");
const lights    = require("./lights");
const soiree    = require("./soiree");
const { adresseDuJeu, horsDuWifiDuJeu } = require("./reseau");

// Injecte io dans l'état partagé (les modules utilisent state.io)
state.io = io;

// ===== SAUVEGARDE & PLANTAGE =====
// Au démarrage : si une sauvegarde existe (partie en cours avant un plantage), elle est mise
// en attente. Le premier MJ qui se connecte reçoit `crashRecoveryAvailable` et choisit
// (Reprendre / Ignorer).
(function bootRestore() {
  const snap = snapshot.loadSnapshot();
  if (snap && snap.phase && snap.phase !== "lobby") {
    state.pendingRestore = snap;
    log.warn('sauvegarde trouvée au démarrage', `savedAt=${snap.savedAt}`, `phase=${snap.phase}`, `players=${(snap.players || []).length}`);
  } else if (snap) {
    // Sauvegarde prise au salon : rien à reprendre
    snapshot.clearSnapshot();
  }
})();

// Sauvegarde périodique
snapshot.startPeriodicSave(state);

// Plantage : l'état est écrit dans un fichier, puis le serveur s'arrête
process.on('uncaughtException', (err) => {
  const file = snapshot.dumpCrash(state, err);
  log.error('ERREUR NON RATTRAPÉE', err.message, 'dump=' + (file || 'échec'));
  log.error(err.stack);
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  const file = snapshot.dumpCrash(state, err);
  log.error('PROMESSE REJETÉE NON TRAITÉE', err.message, 'dump=' + (file || 'échec'));
});

const PORT = parseInt(process.env.PORT) || 3000;
app.use(express.static(path.join(__dirname, "public")));

// Alias court pour l'URL du MJ : /mj → public/mj.html
app.get("/mj", (req, res) => res.sendFile(path.join(__dirname, "public", "mj.html")));

// Adresse des joueurs, affichée sous le QR code de mj.html (choix de l'adresse : reseau.js)
app.get("/api/ip", (req, res) => res.json({ ip: adresseDuJeu(), port: PORT }));

// QR code de connexion des joueurs, dessiné par le serveur (image SVG) : il s'affiche
// même sans Internet.
// ?theme=sombre → modules clairs sur fond sombre (petit QR du panneau MJ) ;
// sinon noir sur blanc (QR plein écran, le plus facile à scanner).
const QRCode = require("qrcode");
app.get("/api/qr.svg", async (req, res) => {
  const url = `http://${adresseDuJeu()}:${PORT}`;
  const sombre = req.query.theme === "sombre";
  try {
    const svg = await QRCode.toString(url, {
      type: "svg", errorCorrectionLevel: "M", margin: 1,
      color: sombre ? { dark: "#ffffffff", light: "#111111ff" } : { dark: "#0a0a0aff", light: "#ffffffff" }
    });
    res.set("Cache-Control", "no-store").type("image/svg+xml").send(svg);
  } catch (e) {
    log.warn("QR code impossible à générer", e && e.message);
    res.status(500).end();
  }
});

// Évènements acceptés pendant la pause (chat d'après-partie, MJ qui reprend, etc.)
const ALLOWED_DURING_PAUSE = new Set([
  "registerMJ", "register",
  "pauseGame", "resumeGame", "reset",
  "deadChatHistory", "deadChat",
  "visibilite",
  "mjLuminosite",   // le volume des lumières se règle aussi pendant la pause
]);

// ===== ÉTAT DES TÉLÉPHONES (pastilles de l'écran MJ) =====
// Pour chaque joueur humain : "ok" (connecté, page du jeu à l'écran), "veille" (écran
// éteint ou application quittée : la page n'est plus au premier plan), "perdu"
// (connexion coupée) ou "horsWifi" (voir surveillerWifi). Une coupure n'est signalée par une alerte qu'au bout de
// DELAI_ALERTE_DECONNEXION_MS : un rechargement de page ne dérange pas le MJ.
const DELAI_ALERTE_DECONNEXION_MS = 5000;
const alertesDeconnexion = {};   // prénom en minuscules → minuteur de l'alerte (ou du retrait du salon)
// Au salon, un téléphone qui décroche (écran verrouillé…) garde sa place 2 min, pastille rouge chez
// le MJ : il n'est pas parti (RETRAIT_SALON_MS : pour raccourcir ce délai dans les tests)
const DELAI_RETRAIT_SALON_MS = parseInt(process.env.RETRAIT_SALON_MS) || 2 * 60 * 1000;
function etatConnexions() {
  const etats = {};
  state.players.forEach(p => {
    if (p.isBot) return;
    etats[p.id] = p.horsWifi ? "horsWifi" : p.connecte === false ? "perdu" : p.ecranVisible === false ? "veille" : "ok";
  });
  return etats;
}
function envoyerConnexionsMJ() { versMJ("connexionsMJ", etatConnexions()); }

// ===== WI-FI DU JEU (Alexandre, 2026-12-28) =====
// La tablette : prévenue dès que l'appareil du jeu n'est plus sur « La nuit du village » (reseau.js),
// et de l'adresse du moment, pour le QR code.
// Les téléphones : une page fermée, un écran éteint ou une autre application se signalent d'abord
// (« visibilite »). Un téléphone coupé ou muet alors que sa page était à l'écran a donc, presque
// toujours, quitté le Wi-Fi (passé en 4G, trop loin). Chacun répond à un signal toutes les 5 s.
const SILENCE_MS = parseInt(process.env.SILENCE_MS) || 15000;
const estMuet = s => !!s && Date.now() - s.data.vuA > SILENCE_MS;
const etatReseau = () => ({ horsWifi: horsDuWifiDuJeu(), url: `http://${adresseDuJeu()}:${PORT}` });
let dernierReseau = etatReseau(), dernierTour = Date.now();
function surveillerWifi() {
  // Le jeu lui-même s'est figé un moment (tablette en veille) : le silence ne vient pas des téléphones
  const fige = Date.now() - dernierTour > 6000;
  dernierTour = Date.now();
  if (fige) io.sockets.sockets.forEach(s => { s.data.vuA = Date.now(); });
  const r = etatReseau();
  if (r.horsWifi !== dernierReseau.horsWifi || r.url !== dernierReseau.url) {
    log.warn("réseau du jeu", r.horsWifi ? "HORS du Wi-Fi du jeu" : "sur le Wi-Fi du jeu", r.url);
    dernierReseau = r;
    versMJ("reseauMJ", r);
  }
  let change = false;
  state.players.forEach(p => {
    if (p.isBot) return;
    const hors = p.ecranVisible !== false && (p.connecte === false
      ? !!p.coupeA && Date.now() - p.coupeA > DELAI_ALERTE_DECONNEXION_MS
      : estMuet(io.sockets.sockets.get(p.id)));
    if (hors === !!p.horsWifi) return;
    p.horsWifi = hors;
    change = true;
    if (hors) log.info("téléphone hors du Wi-Fi", p.name);
  });
  if (change) envoyerConnexionsMJ();
}
setInterval(surveillerWifi, 2000).unref();

// Prénom saisi par un joueur : 20 caractères au plus, sans les caractères du HTML
function nettoyerPrenom(nom) {
  return typeof nom === "string" ? nom.trim().slice(0, 20).replace(/[<>"'&]/g, '') : "";
}

// Le joueur retrouve sa place (liste des joueurs, registre des prénoms) sous sa nouvelle connexion.
// Son ancienne page, si elle est encore ouverte (QR code rescanné : un deuxième onglet), est
// débranchée : ses boutons ne marchaient plus. Regardée de nouveau, elle reprend la place.
function reprendrePlace(entree, p, id, telephone) {
  const ancienne = p && p.id !== id ? io.sockets.sockets.get(p.id) : null;
  if (p) {
    if (p.connecte === false && p.coupeA) log.info("joueur de retour", p.name, "après=" + Math.round((Date.now() - p.coupeA) / 1000) + "s");
    Object.assign(p, { id, connecte: true, ecranVisible: true, horsWifi: false, coupeA: null });
  }
  entree.id = entree.oldId = id;
  if (telephone) entree.telephone = telephone;
  if (ancienne) ancienne.disconnect(true);
}

// Un joueur quitte le salon (retiré par le MJ, robot retiré, téléphone parti avant la partie)
function retirerDuSalon(p) {
  state.players = state.players.filter(x => x !== p);
  delete state.playerRegistry[p.name.toLowerCase()];
  io.emit("players", state.players);
  envoyerConnexionsMJ();
}

io.on("connection", socket => {
  log.debug('connexion', socket.id);
  // Dernier signe de vie de ce téléphone (surveillerWifi)
  socket.data.vuA = Date.now();
  socket.conn.on("heartbeat", () => { socket.data.vuA = Date.now(); });
  // Pendant la pause, seuls les évènements de la liste passent (les autres sont ignorés)
  socket.use((packet, next) => {
    const eventName = packet[0];
    if (state.gamePaused && !ALLOWED_DURING_PAUSE.has(eventName)) return;
    // Victoire en attente du MJ : seuls son « Lancer la victoire » et les messages de la pause passent
    if (state.victoireEnAttente && !ALLOWED_DURING_PAUSE.has(eventName) && eventName !== "mjLancerVictoire") return;
    next();
  });

  // ===== PAUSE / NARRATION / PHASE (MJ) =====
  socket.on("pauseGame",     ()       => phases.handlePauseGame(socket));
  socket.on("resumeGame",    ()       => phases.handleResumeGame(socket));
  socket.on("setPhase",      p        => phases.handleSetPhase(socket, p));

  // ===== ENREGISTREMENT MJ =====
  socket.on("registerMJ", () => {
    log.info('MJ connecté', socket.id);
    // L'ancienne page du MJ (autre onglet, autre appareil) sait qu'elle n'a plus la main
    if (state.mjSocketId && state.mjSocketId !== socket.id) io.to(state.mjSocketId).emit("mjRemplace");
    state.mjSocketId = socket.id;
    socket.emit("rolesMJ", { roles: state.roles, players: state.players });
    socket.emit("connexionsMJ", etatConnexions());
    socket.emit("reseauMJ", etatReseau());
    socket.emit("soireeMJ", soiree.resume());
    // Le curseur 💡 : seulement si les lumières sont branchées, à la valeur du moment
    const lum = lights.status();
    socket.emit("lumieresMJ", { branchees: !!lum.configured, luminosite: lum.luminosite });
    socket.emit("mjReconnected", {
      phase: state.phase,
      mayor: state.mayor,
      election: votes.etatElection(),   // le village à lire, le vote ouvert ou non
      abdication: council.abdicationEnAttente(),
      deadPlayers: state.deadPlayers.map(id => ({ id, name: playerName(id), role: state.roles[id] })),
      lovers: state.lovers,
      gameStats: state.gameStats,
      nightTarget: state.nightTarget ? { id: state.nightTarget, name: playerName(state.nightTarget) } : null,
      etapeNuit: state.phase === "nightPause" && state.etapeNuitSuivante ? roles.etapeEnAttentePourMJ() : null,
      // État du vote du jour, pour griser les bons boutons d'une tablette rechargée
      voteEnCours:  state.phase === "day" && (!!state.voteTimer || !!(state.gamePaused && state.pausedVoteRemainingMs)),
      voteClos:     state.phase === "day" && (state.resolutionJourEnCours || state.dayResolutionPending),
      // Vote en cours (ou figé par la pause) : mode, durée et compte à rebours ; partie en pause :
      // « Reprendre » (sans cela, une tablette rechargée en pause n'avait plus de quoi relancer la partie)
      vote: (state.phase === "day" && (state.voteTimer || (state.gamePaused && state.pausedVoteRemainingMs)) && state.voteTimerEnd)
        ? { mode: state.voteMode, duration: state.voteDureeMs, endsAt: state.voteTimerEnd, serverNow: Date.now() } : null,
      pause: state.gamePaused ? { voteRemainingMs: state.pausedVoteRemainingMs } : null,
      victoireEnAttente: state.victoireEnAttente,
      nuitEnAttente: state.phase === "crepuscule",
      actionMJ: state.actionMJ ? { type: state.actionMJ, nom: playerName(state.actionMJ === "chasseur" ? state.currentChasseurShooter : state.dyingMayorId) } : null,
      matin: (state.phase === "day" && state.annonceMatinEnCours)
        ? { evenement: state.evenementAnnonce ? null : council.evenementPublic(state.activeCouncilEvent) } : null,
      activeCouncilEvent: (state.phase === "day" && state.evenementAnnonce) ? council.evenementPublic(state.activeCouncilEvent) : null,
      debat: votes.etatDebat(),   // tour de parole en cours
      idiotRevealed: !!state.idiotRevealed,   // il ne vote plus : la tablette ne l'attend pas
      depouillement: votes.etatDepouillement(),   // bulletins déjà ouverts, s'il est en cours
      revelation: votes.etatRevelation(),         // votes affichés après un vote caché, s'ils le sont encore
      quete: quete.vueMJ(),
    });
    if (state.tiebreakPending) socket.emit("tiebreakMJ", votes.egaliteEnCours());
    // Vote en cours : qui a déjà voté, et pour qui s'il est visible (Grand Jour, Sablier)
    if (state.phase === "day" && !state.depouillement && (state.voteSecret || Object.keys(state.votesDay).length)) votes.publierVotesDuJour();
    // Reprise après plantage : proposée au MJ si une sauvegarde est en attente
    if (state.pendingRestore) {
      socket.emit("crashRecoveryAvailable", {
        savedAt: state.pendingRestore.savedAt,
        phase: state.pendingRestore.phase,
        playerCount: (state.pendingRestore.players || []).length,
        mayorName: state.pendingRestore.mayor ? (state.pendingRestore.players || []).find(p => p.id === state.pendingRestore.mayor)?.name : null,
        dayCount: state.pendingRestore.gameStats?.dayCount || 0,
        nightCount: state.pendingRestore.gameStats?.nightCount || 0,
      });
    }
  });

  // Reprise après plantage — acceptée par le MJ
  socket.on("acceptCrashRecovery", () => {
    if (!isMJ(socket.id) || !state.pendingRestore) return;
    const snap = state.pendingRestore;
    log.warn('reprise après plantage ACCEPTÉE par le MJ', `phase=${snap.phase}`);
    snapshot.applySnapshot(state, snap);
    state.pendingRestore = null;
    // Après un redémarrage, aucun téléphone n'est encore revenu : pastilles rouges
    // jusqu'à ce que chacun se reconnecte avec son prénom.
    state.players.forEach(p => { if (!p.isBot) Object.assign(p, { connecte: false, coupeA: Date.now(), horsWifi: false }); });
    envoyerConnexionsMJ();
    // Diffuse l'état à tout le monde et invite les joueurs à se reconnecter par leur prénom
    io.emit("gameRestored", {
      phase: state.phase,
      message: "Partie restaurée après redémarrage du serveur. Reconnecte-toi avec ton prénom."
    });
    // Reprise en plein jour : setPhase("day") compte un jour de plus et repart de l'évènement
    // « pour demain » — sans ceci, le jour 2 devenait le jour 3 et l'évènement du jour était
    // perdu. On lui rend l'évènement, que le MJ réannonce.
    if (state.phase === "day") {
      if (state.gameStats.dayCount > 0) state.gameStats.dayCount--;
      if (state.activeCouncilEvent && !state.pendingCouncilEvent) {
        state.pendingCouncilEvent = state.activeCouncilEvent;
        state.activeCouncilEvent = null;
      }
      // Vote clos avant le plantage (dépouillement, verdict en cours) : il sera relancé, l'urne propre
      votes.annulerClotureApresPlantage();
    }
    // Re-appelle setPhase pour réinstaller proprement les timers (idempotent)
    phases.setPhase(state.phase);
  });

  // Reprise après plantage — refusée par le MJ
  socket.on("discardCrashRecovery", () => {
    if (!isMJ(socket.id) || !state.pendingRestore) return;
    log.info('reprise après plantage ÉCARTÉE par le MJ');
    state.pendingRestore = null;
    snapshot.clearSnapshot();
  });

  // ===== INSCRIPTION JOUEUR (avec gestion reconnexion) =====
  socket.on("register", (name, options) => {
    const trimmed = nettoyerPrenom(name);
    const key = trimmed.toLowerCase();
    if (!trimmed) return;
    // Numéro du téléphone, tiré au hasard par sa page : il reconnaît le même téléphone
    const telephone = options && typeof options.telephone === "string" ? options.telephone.slice(0, 40) : "";
    const inscrit = state.playerRegistry[key];
    const memeTelephone = !!telephone && !!inscrit && inscrit.telephone === telephone;
    // Page rouverte (QR code rescanné) : le téléphone propose le dernier prénom saisi sur lui, pour
    // reprendre sa place. Au salon, seulement si c'est bien la sienne et que son ancienne page est
    // coupée ; sinon « Rejoindre » reste (plusieurs onglets d'un même ordinateur, pour un essai).
    if (options && options.reprise && state.phase === "lobby") {
      const p = memeTelephone && state.players.find(x => x.name.toLowerCase() === key);
      if (!p || (p.connecte !== false && !estMuet(io.sockets.sockets.get(p.id)))) return;
    }

    // En partie : le joueur reprend sa place sous sa nouvelle connexion (page rechargée,
    // téléphone sorti de veille, autre téléphone)
    if (state.playerRegistry[key] && state.phase !== "lobby") {
      const entree = state.playerRegistry[key];
      const oldId = entree.oldId || "";
      const p = state.players.find(x => x.name.toLowerCase() === key);
      // Le joueur était-il signalé comme déconnecté ? (pour prévenir le MJ de son retour)
      const etaitPerdu = !!p && p.connecte === false;
      reprendrePlace(entree, p, socket.id, telephone);
      if (alertesDeconnexion[key]) { clearTimeout(alertesDeconnexion[key]); delete alertesDeconnexion[key]; }
      if (oldId && oldId !== socket.id) remplacerIdentifiant(oldId, socket.id, entree.role);
      io.emit("players", state.players);
      io.emit("deadPlayers", state.deadPlayers);
      io.emit("newMayor", state.mayor, { reconnexion: true });
      // L'écran du MJ repère les rôles par identifiant de connexion : sans cette mise à
      // jour, il affichait « ? » pour un joueur qui s'était reconnecté.
      versMJ("rolesMJUpdate", { roles: state.roles, players: state.players });
      versMJ("loversInfo", state.lovers);
      envoyerConnexionsMJ();
      if (etaitPerdu) versMJ("joueurRevenu", { name: playerName(socket.id) });
      // Les téléphones des loups, des sœurs et des amoureux mémorisent leurs partenaires par
      // identifiant : on leur renvoie la liste à jour, sinon un loup ne reconnaissait
      // plus son coéquipier reconnecté (et pouvait cliquer pour le dévorer).
      for (const [r, evenement] of [["Loup", "loupsMisAJour"], ["Sœurs", "soeursMisAJour"]]) {
        if (state.roles[socket.id] !== r) continue;
        const ids = joueursAvecRole(r);
        ids.filter(id => id !== socket.id).forEach(id => io.to(id).emit(evenement, ids));
      }
      if (state.lovers.includes(socket.id)) {
        const cupidons = joueursAvecRole("Cupidon");
        [...state.lovers, ...cupidons].filter(id => id !== socket.id).forEach(id => io.to(id).emit("loversInfo", state.lovers));
      }
      socket.emit("reconnected", buildFullState(socket.id));
      if (state.deadPlayers.includes(socket.id)) socket.emit("deadChatHistory", state.deadChatHistory);
      resynchroniserApresReconnexion(socket);
      return;
    }
    // Partie en cours, prénom inconnu : il attend la partie suivante. Inscrit maintenant, il
    // serait un joueur sans rôle, compté vivant pour la victoire et autorisé à voter.
    if (state.phase !== "lobby") {
      socket.emit("registerError", "Une partie est en cours : tu rejoindras la suivante.", { partieEnCours: true });
      versMJ("retardataire", { name: trimmed });
      return;
    }
    if (state.playerRegistry[key]) {
      const existing = state.players.find(p => p.name.toLowerCase() === key);
      // Prénom déjà pris par un autre téléphone, encore connecté. Le même téléphone reprend sa place :
      // coupé du Wi-Fi, il passait pour connecté pendant plus d'une minute et se voyait refuser son
      // propre prénom (deuxième soirée : cinq joueurs réinscrits sous un autre).
      const autre = existing && existing.id !== socket.id ? io.sockets.sockets.get(existing.id) : null;
      if (autre && !memeTelephone && !estMuet(autre)) {
        log.info("prénom refusé, déjà pris", trimmed);
        socket.emit("registerError", "Ce prénom est déjà pris.");
        return;
      }
      // Reconnexion au salon : le nouveau socket apprend qu'il est reconnu
      if (existing) {
        reprendrePlace(state.playerRegistry[key], existing, socket.id, telephone);
        if (alertesDeconnexion[key]) { clearTimeout(alertesDeconnexion[key]); delete alertesDeconnexion[key]; }
        io.emit("players", state.players);
        envoyerConnexionsMJ();
        socket.emit("reconnected", buildFullState(socket.id));
        return;
      }
      // Entrée orpheline
      delete state.playerRegistry[key];
    }
    const joueur = { id: socket.id, name: trimmed, photo: null, connecte: true, ecranVisible: true };
    state.players.push(joueur);
    state.playerRegistry[key] = { ...entreeRegistre(joueur), telephone };
    log.info('joueur inscrit', trimmed, 'total=' + state.players.length);
    io.emit("players", state.players);
    envoyerConnexionsMJ();
  });

  // La page du jeu passe au second plan (écran éteint, autre application) ou revient
  socket.on("visibilite", (visible, repondre) => {
    if (typeof repondre === "function") repondre();
    const p = state.players.find(x => x.id === socket.id);
    if (!p || p.isBot) return;
    const v = !!visible;
    if (p.ecranVisible === v) return;
    p.ecranVisible = v;
    envoyerConnexionsMJ();
  });

  // Le crayon du salon (Alexandre, 2026-12-28 : des joueurs voulaient changer de prénom entre deux
  // parties) : au salon seulement, jamais vers un prénom déjà pris
  socket.on("renommer", nom => {
    const nouveau = nettoyerPrenom(nom), p = state.players.find(x => x.id === socket.id);
    if (state.phase !== "lobby" || !nouveau || !p || p.isBot) return;
    const ancien = p.name, cle = nouveau.toLowerCase();
    if (cle !== ancien.toLowerCase() && state.playerRegistry[cle]) { socket.emit("renommerRefuse", "Ce prénom est déjà pris."); return; }
    const entree = state.playerRegistry[ancien.toLowerCase()] || entreeRegistre(p);
    delete state.playerRegistry[ancien.toLowerCase()];
    p.name = entree.name = nouveau;
    state.playerRegistry[cle] = entree;
    soiree.renommer(ancien, nouveau);
    log.info('joueur renommé', ancien, '→', nouveau);
    socket.emit("renomme", nouveau);
    io.emit("players", state.players);
    envoyerConnexionsMJ();
    versMJ("soireeMJ", soiree.resume());
  });

  // Sauvegarde la photo (base64) d'un joueur. Cappée à 30 KB pour limiter la bande passante.
  socket.on("setPhoto", photo => {
    if (typeof photo !== "string") return;
    if (!photo.startsWith("data:image/")) return;
    if (photo.length > 35000) {
      log.warn('photo refusée (trop lourde)', socket.id, 'octets=' + photo.length);
      return;
    }
    const me = state.players.find(p => p.id === socket.id);
    if (!me) return;
    me.photo = photo;
    const key = me.name.toLowerCase();
    if (state.playerRegistry[key]) state.playerRegistry[key].photo = photo;
    io.emit("players", state.players);
  });

  // ===== LANCEMENT DE LA PARTIE (« 🚀 Lancer la partie », « Relancer ») =====
  socket.on("assignRoles", config => phases.handleLancerPartie(socket, config));

  // ===== BOTS (mode entraînement) =====
  socket.on("addBot", () => {
    if (!isMJ(socket.id) || state.phase !== "lobby") return;
    state.botCounter++;
    const name = `🤖 Bot ${state.botCounter}`;
    const id   = `bot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const key  = name.toLowerCase();
    if (state.playerRegistry[key]) return;
    const bot = { id, name, isBot: true };
    state.players.push(bot);
    state.playerRegistry[key] = entreeRegistre(bot);
    io.emit("players", state.players);
  });

  // Le MJ retire un joueur entre deux parties (croix à côté de son nom, dans le salon).
  // Son téléphone est prévenu et oublie son prénom, pour ne pas revenir tout seul.
  socket.on("retirerJoueur", id => {
    if (!isMJ(socket.id) || state.phase !== "lobby") return;
    const p = state.players.find(x => x.id === id);
    if (!p) return;
    log.info('joueur retiré par le MJ', p.name);
    if (!p.isBot) io.to(id).emit("retireParMJ");
    retirerDuSalon(p);
  });

  // Le dernier robot ajouté quitte le salon
  socket.on("removeBot", () => {
    if (!isMJ(socket.id) || state.phase !== "lobby") return;
    const bot = [...state.players].reverse().find(p => p.isBot);
    if (bot) retirerDuSalon(bot);
  });

  // ===== MAIRE =====
  socket.on("voteMayor",     target => votes.handleVoteMayor(socket, actuel(target)));
  socket.on("mjOuvrirVoteMaire", () => votes.handleOuvrirVoteMaire(socket));
  socket.on("mjAutreVillage",    () => votes.handleAutreVillage(socket));
  socket.on("mjVillageClassique", () => votes.handleVillageClassique(socket));
  socket.on("lockMayorVote", ()     => votes.handleLockMayorVote(socket));
  socket.on("maireAuSort",   ()     => votes.handleMaireAuSort(socket));

  // ===== ÉGALITÉ TRANCHÉE PAR LE MAIRE =====
  socket.on("tiebreakChoice", targetId => votes.handleTiebreakChoice(socket, actuel(targetId)));

  // ===== TRANSMISSION D'ÉCHARPE =====
  socket.on("mayorTransferChoice", targetId => roles.handleMayorTransferChoice(socket, actuel(targetId)));

  // ===== RÔLES — ACTIONS DE NUIT =====
  socket.on("cupidChoice",     data     => roles.handleCupidChoice(socket, actuel(data)));
  socket.on("salvateurAction", targetId => roles.handleSalvateurAction(socket, actuel(targetId)));
  socket.on("mjEtapeSuivante",   ()  => roles.handleMJEtapeSuivante(socket));
  // Rythme du MJ : lancer la nuit, annoncer l'évènement, clore l'annonce du matin
  socket.on("mjLancerNuit",      ()  => roles.handleMJLancerNuit(socket));
  socket.on("mjOuvrirAction",    ()  => { if (isMJ(socket.id)) phases.ouvrirActionMJ(); });
  socket.on("mjLancerVictoire",  ()  => { if (isMJ(socket.id)) phases.lancerVictoire(); });
  socket.on("mjAnnoncerEvenement", () => { if (isMJ(socket.id)) council.annoncerEvenement(); });
  socket.on("mjFinAnnonceMatin", ()  => {
    if (!isMJ(socket.id) || state.phase !== "day" || state.quete) return;
    // Évènement pas encore annoncé : il l'est maintenant et reste à lire ; sinon sa carte se ferme avec celle des morts
    const vientDEtreAnnonce = council.annoncerEvenement();
    council.finAnnonceMatin(!vientDEtreAnnonce);
  });
  socket.on("mjCommencerTour",  ()  => votes.handleCommencerTour(socket));
  socket.on("mjParoleSuivante", ()  => votes.handleParoleSuivante(socket));
  socket.on("mjMainLevee",      id  => votes.handleMainLevee(socket, actuel(id)));
  socket.on("voteWolf",        id       => votes.handleVoteWolf(socket, actuel(id)));
  socket.on("lockWolfVotes",   ()       => votes.handleLockWolfVotes(socket));
  socket.on("seerChoice",      id       => roles.handleSeerChoice(socket, actuel(id)));
  socket.on("seerDone",        ()       => roles.handleSeerDone(socket));
  socket.on("petiteFilleChoice", ids    => roles.handlePetiteFilleChoice(socket, actuel(ids)));
  socket.on("petiteFilleDone",   ()     => roles.handlePetiteFilleDone(socket));
  socket.on("corbeauAction",   targetId => roles.handleCorbeauAction(socket, actuel(targetId)));
  socket.on("witchSave",       ()       => roles.handleWitchSave(socket));
  socket.on("witchKill",       id       => roles.handleWitchKill(socket, actuel(id)));
  socket.on("witchDone",       ()       => roles.handleWitchDone(socket));
  socket.on("resolveNight",    ()       => roles.handleResolveNight(socket));
  socket.on("chasseurAction",  targetId => roles.handleChasseurAction(socket, actuel(targetId)));

  // ===== VOTE JOUR =====
  socket.on("startVote",    () => votes.handleStartVote(socket));
  socket.on("voteDay",      id => votes.handleVoteDay(socket, actuel(id)));
  socket.on("lockDayVotes", () => votes.handleLockDayVotes(socket));
  socket.on("mjBulletinSuivant", () => votes.handleBulletinSuivant(socket));   // le Dépouillement
  socket.on("mjLuminosite", v => { if (isMJ(socket.id)) lights.luminosite(v); });   // le volume des lumières
  socket.on("skipDayVote",  () => votes.handleSkipDayVote(socket));

  // ===== CONSEIL DES MORTS =====
  socket.on("councilVote", eventId => council.handleCouncilVote(socket, eventId));
  socket.on("mayorAbdicationChoice", targetId => council.handleAbdicationChoice(socket, actuel(targetId)));
  socket.on("mjOuvrirAbdication", () => council.handleMJAbdication(socket));
  // Les Voix Étouffées — chat écrit du jour
  socket.on("silentDayChat",        payload => council.handleSilentDayChat(socket, payload));
  socket.on("silentDayChatHistory", ()      => council.handleSilentDayChatHistory(socket));

  // ===== QUÊTE DU PREMIER JOUR =====
  socket.on("mjQueteSuite",    etape => quete.handleSuite(socket, etape));
  socket.on("queteReponse",    mot   => quete.handleReponse(socket, mot));
  socket.on("queteRecompense", ids   => quete.handleRecompense(socket, actuel(ids)));

  // ===== CHAT DES MORTS =====
  // Les morts et le MJ pendant la partie ; tout le monde au salon, une fois la partie finie
  socket.on("deadChat", ({ text }) => {
    const isDeadPlayer = state.deadPlayers.includes(socket.id);
    const isMJSocket   = isMJ(socket.id);
    const isPostGame   = (state.phase === "lobby" && Object.keys(state.roles).length > 0);
    if (!isDeadPlayer && !isMJSocket && !isPostGame) return;
    if (typeof text !== "string") return;
    const cleanText = text.trim().slice(0, 200).replace(/[<>]/g, '');
    if (!cleanText) return;
    // L'Idiot mort parle comme un idiot : les autres lisent ses messages déformés, lui en clair
    const msg = isMJSocket ? { name: "[MJ]", text: cleanText, ts: Date.now() }
      : isPostGame ? { name: playerName(socket.id), text: cleanText, ts: Date.now() } : S.messageDeChat(socket.id, cleanText);
    state.deadChatHistory.push(msg);
    if (state.deadChatHistory.length > 100) state.deadChatHistory.shift();
    if (isPostGame) {
      io.emit("deadChatMsg", S.messagePour(msg, null));
    } else {
      state.deadPlayers.forEach(id => io.to(id).emit("deadChatMsg", S.messagePour(msg, id)));
      versMJ("deadChatMsg", S.messagePour(msg, null));
    }
  });

  socket.on("deadChatHistory", () => {
    if (state.deadPlayers.includes(socket.id) || isMJ(socket.id))
      socket.emit("deadChatHistory", state.deadChatHistory.map(m => S.messagePour(m, socket.id)));
  });

  // Première carte de nuit affichée sur un téléphone : la musique de nuit démarre chez le MJ
  socket.on("nightCardShown", () => {
    if (!state.mjSocketId || state.nightMusicPlayed || !['cupid', 'wolves', 'nightPause'].includes(state.phase)) return;
    state.nightMusicPlayed = true;
    versMJ("playNightMusic");
  });

  // ===== CLASSEMENT DE LA SOIRÉE =====
  // « Nouvelle soirée » (écran MJ) : le classement repart à zéro
  socket.on("nouvelleSoiree", () => {
    if (!isMJ(socket.id)) return;
    soiree.nouvelleSoiree();
    socket.emit("soireeMJ", soiree.resume());
  });

  // ===== RETOUR AU SALON =====
  socket.on("reset",      () => phases.handleReset(socket));
  // Reset complet (tests automatisés uniquement) : efface aussi la liste des joueurs
  socket.on("fullReset",  () => phases.handleReset(socket, false));

  // ===== DÉCONNEXION =====
  socket.on("disconnect", raison => {
    state.voteRateLimit.delete(socket.id);
    const p = state.players.find(x => x.id === socket.id);
    if (p) {
      log.info('joueur déconnecté', p.name, 'phase=' + state.phase, 'écran=' + (p.ecranVisible === false ? "éteint" : "allumé"), 'raison=' + raison);
      const key = p.name.toLowerCase();
      // Le joueur garde sa place, pastille rouge chez le MJ. En partie : alerte si la coupure dure
      // (un rechargement de page revient avant). Au salon : il en sort s'il n'est pas revenu à temps
      // (lancée entre-temps, la partie lui donne un rôle, qu'il retrouve à son retour).
      if (state.playerRegistry[key]) state.playerRegistry[key].oldId = socket.id;
      p.connecte = false;
      p.coupeA = Date.now();
      envoyerConnexionsMJ();
      if (alertesDeconnexion[key]) clearTimeout(alertesDeconnexion[key]);
      const auSalon = state.phase === "lobby";
      alertesDeconnexion[key] = setTimeout(() => {
        delete alertesDeconnexion[key];
        const q = state.players.find(x => x.name.toLowerCase() === key);
        if (!q || q.connecte !== false) return;
        if (auSalon && state.phase === "lobby") retirerDuSalon(q);
        // Page à l'écran au moment de la coupure : le bandeau du Wi-Fi le nomme déjà
        if (!auSalon && state.phase !== "lobby" && q.ecranVisible === false) versMJ("joueurPerdu", { name: q.name });
      }, auSalon ? DELAI_RETRAIT_SALON_MS : DELAI_ALERTE_DECONNEXION_MS);
    }
    if (state.mjSocketId === socket.id) { log.warn('MJ déconnecté'); state.mjSocketId = null; }
  });
});

// ===== RECONNEXION : REMISE À JOUR DES ÉCRANS =====
// Un joueur vient de changer d'identifiant (il a déjà reçu « reconnected »). S'il doit agir
// à l'étape en cours, il retrouve sa demande ; les autres écrans reçoivent ce qui dépend de
// son identifiant (votes, égalité, transmission d'écharpe, victime montrée à la Sorcière…).
// Les pages joueurs corrigent elles-mêmes leurs identifiants en mémoire (liste « players »).
function resynchroniserApresReconnexion(socket) {
  const id = socket.id, role = state.roles[id], vivant = !state.deadPlayers.includes(id);
  // Votes en cours
  if (state.phase === "mayorVote") votes.publierVotesDuMaire();
  if (state.phase === "wolves") votes.publierVotesDesLoups();
  if (state.phase === "day" && Object.keys(state.votesDay).length) votes.publierVotesDuJour();
  if (state.phase === "day") roles.annoncerCorbeau();
  // Vote secret : le joueur retrouve son propre vote ; dépouillement en cours : les bulletins déjà ouverts
  if (state.phase === "day" && state.voteSecret && state.votesDay[id]) socket.emit("monVoteJour", { cible: state.votesDay[id] });
  if (state.depouillement) socket.emit("depouillementEtat", votes.etatDepouillement());
  if (state.revelation) socket.emit("revelationVotes", votes.etatRevelation());
  if (state.quete) quete.envoyerA(id);
  // Égalité en attente d'arbitrage : panneaux du maire et du MJ reconstruits
  if (state.tiebreakPending && state.mayor && state.tiebreakCandidates.length) {
    const egalite = votes.egaliteEnCours();
    io.to(state.mayor).emit("tiebreakMayor", egalite);
    versMJ("tiebreakMJ", egalite);
  }
  // Étape de nuit en cours : le joueur qui doit agir retrouve sa demande (sinon la nuit
  // attendait jusqu'au filet de son étape)
  if (vivant && state.phase === "corbeau" && role === "Corbeau") socket.emit("corbeauTurn");
  if (vivant && state.phase === "salvateur" && role === "Salvateur") socket.emit("salvateurTurn", S.infosSalvateur());
  // Sœur reconnectée : son panneau revient, et son décompte reprend sur le temps restant
  if (vivant && state.phase === "sisters" && role === "Sœurs") {
    socket.emit("sistersTurn", { count: S.vivantsAvecRole("Sœurs").length });
    if (state.sistersTimerEnd) socket.emit("sistersTimerStart", { durationMs: Math.max(0, state.sistersTimerEnd - Date.now()) });
  }
  // La Sorcière s'est reconnectée, ou la victime des loups (la Sorcière reçoit son nouvel identifiant)
  if (state.phase === "witch" && ((vivant && role === "Sorcière") || state.nightTarget === id)) roles.informerSorciere();
  // Voyante ou Petite Fille reconnectée avant d'avoir confirmé : on lui remontre la réponse
  // (sans réponse en attente, la page de la Petite Fille rouvre seule le choix des 3 joueurs)
  if (state.phase === "seer" && role === "Voyante" && state.seerPendingResult) socket.emit("seerResult", state.seerPendingResult);
  if (state.phase === "petiteFille" && role === "PetiteFille" && state.petiteFillePendingResult) {
    socket.emit("petiteFilleResult", state.petiteFillePendingResult);
  }
  // Amoureux reconnecté pendant leur réveil : il revoit l'autre, avec le temps restant
  if (state.phase === "amoureux" && state.lovers.includes(id) && state.amoureuxFin) roles.montrerPartenaire(id);
  // Chasseur ou maire mourant dont l'action est ouverte (tout le monde sait qui transmet l'écharpe)
  if (state.phase === "chasseur" && state.currentChasseurShooter === id && !state.actionMJ) socket.emit("chasseurMustShoot", id);
  if (state.phase === "mayorTransfer" && !state.actionMJ) {
    if (state.dyingMayorId === id) io.emit("mayorMustTransfer", id);
    else socket.emit("mayorMustTransfer", state.dyingMayorId);
  }
  // Conseil des Morts en cours : le mort reconnecté retrouve les options et son choix (qu'il peut changer)
  if (state.councilOptions && !vivant) socket.emit("councilStart", { ...council.optionsDuConseil(), monVote: state.councilVotes[id] || null });
}

// ===== DÉMARRAGE =====
http.listen(PORT, () => {
  log.info('=== serveur démarré ===', 'port=' + PORT, 'ip=' + adresseDuJeu());
  console.log(`🐺 Serveur Loup-Garou démarré sur http://localhost:${PORT}`);
  console.log(`   IP locale : http://${adresseDuJeu()}:${PORT}`);
  console.log(`   MJ        : http://${adresseDuJeu()}:${PORT}/mj`);
});
