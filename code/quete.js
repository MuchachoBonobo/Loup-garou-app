// quete.js — La quête du premier jour : Les Messagers muets (Alexandre, 2026-12-16).
//
// Une option cochée par le MJ au salon. Le premier matin, elle remplace le débat et le vote :
// personne n'est éliminé, et le maire gagne peut-être une récompense, tirée au sort et annoncée
// avant. Deux par deux, tous en même temps, on fait deviner un mot à son partenaire sans parler,
// puis on échange les rôles. Un groupe réussit si ses deux mots passent.
//  - Nombre impair : un groupe de trois. Deux y miment, le troisième observe toujours. Il y a donc
//    deux observateurs à chaque manche : tous les deux doivent trouver.
//  - Deux loups ne sont jamais ensemble : chacun peut faire rater un groupe. Le MJ ne le dit pas
//    (Alexandre, 2026-12-16), sinon deux partenaires se sauraient du même côté.
//  - La quête échoue quand il y a autant de groupes ratés que de loups en vie.
//  - Un groupe raté ne dit pas qui s'est trompé, ni à quelle manche (seul « Raté » s'affiche).
//  - Le maire reçoit la récompense même s'il est loup : il peut mentir.
//
// Une étape du jour, pas une phase : la partie reste en « day », le vote et le débat sont fermés tant
// que state.quete existe. Les joueurs y sont désignés par leur prénom (il survit aux reconnexions).
// Non sauvegardée : après un plantage, le matin recommence et le MJ relance la quête.
//
// Étapes : annonce → groupes → lecture → mime → choix → echange → lecture → mime → choix → resultat →
// recompense → fin. Le MJ fait avancer celles qui n'ont pas de minuteur (handleSuite) ; `lecture` (celui
// qui va mimer lit son mot), `mime` (le mot a disparu, il ne voit que le temps) et `choix` sont
// chronométrées ; `choix` s'arrête dès que tous les observateurs ont répondu.

const { state, alivePlayers, vivantsSauf, vivantsAvecRole, playerName, fisherYates, auHasard, isMJ, versMJ, resetActivity } = require('./state');
const { tirerMot } = require('./mots');
const lights  = require('./lights');
const council = require('./council');
const roles   = require('./roles');
const phases  = require('./phases');
const log     = require('./logger');

// (variables d'environnement : pour raccourcir les tests)
const LECTURE_MS    = parseInt(process.env.QUETE_LECTURE_MS) || 8000;
const MIME_MS       = parseInt(process.env.QUETE_MIME_MS) || 20000;
const CHOIX_MS      = parseInt(process.env.QUETE_CHOIX_MS) || 20000;   // 10 s jusqu'au 2027-01-01 : bien trop court
const RECOMPENSE_MS = parseInt(process.env.QUETE_RECOMPENSE_MS) || 60000;
const VIVANTS_MIN   = 4;   // au moins deux groupes
const DUREES = { lecture: LECTURE_MS, mime: MIME_MS, choix: CHOIX_MS, recompense: RECOMPENSE_MS };

const TITRE  = "Les Messagers muets";
const PHRASE = "Le village se méfie des oreilles indiscrètes. Plus un mot : faites-vous comprendre avec les mains.";
// Les récompenses : `nombre` de joueurs que le maire désigne, parmi lui compris ou non
const RECOMPENSES = {
  enquete:    { titre: "🔎 L'enquête",    regle: "Le maire désigne 3 joueurs et apprend s'il y a au moins un loup parmi eux.", nombre: 3 },
  regard:     { titre: "👁️ Le regard",    regle: "Le maire désigne 2 joueurs et voit le rôle de l'un des deux, au hasard.",    nombre: 2 },
  protection: { titre: "🛡️ La protection", regle: "Le maire protège un joueur des loups la nuit prochaine, lui compris.",       nombre: 1, luiCompris: true },
};

// Récompenses imposées, dans l'ordre, pour les tests (QUETE_RECOMPENSES="protection,enquete")
const imposees = (process.env.QUETE_RECOMPENSES || "").split(",").filter(r => RECOMPENSES[r]);

// Première nuit d'une partie avec quête : pas de vote le lendemain, donc le Corbeau dort (Alexandre)
function corbeauDort() { return state.queteActive && council.annonceMatinParMJ() && state.gameStats.dayCount === 0; }
// La quête a lieu : option cochée, premier jour mené par le MJ, assez de vivants, un maire pour la récompense
function aLieu() {
  return state.queteActive && council.annonceMatinParMJ() && state.gameStats.dayCount === 1
    && alivePlayers().length >= VIVANTS_MIN && !!state.mayor && !state.deadPlayers.includes(state.mayor);
}
// Entrée dans le jour (phases.setPhase) : la quête attend que le MJ l'annonce
function preparer() {
  if (!aLieu()) return;
  state.quete = { etape: "annonce", manche: 0, finA: null, restantMs: null, groupes: [], recompense: imposees.shift() || auHasard(Object.keys(RECOMPENSES)), gagnee: null, reponse: null };
  log.info('quête préparée', 'récompense=' + state.quete.recompense);
  publierMJ();
}

// ===== LES GROUPES ET LES MOTS =====
function formerGroupes() {
  const loups = vivantsAvecRole("Loup").map(playerName);
  const deuxLoups = g => g.noms.filter(n => loups.includes(n)).length > 1;
  // On retire au sort tant que deux loups sont ensemble : il y a presque toujours moins de loups que
  // de groupes, quelques tirages suffisent. (La limite : plus de loups que de groupes, un couple
  // loup + villageois prolonge alors la partie.)
  let groupes, essais = 0;
  do {
    const noms = fisherYates(alivePlayers().map(p => p.name));
    groupes = [];
    while (noms.length) groupes.push({ noms: noms.splice(0, noms.length === 3 ? 3 : 2), manches: [], reussi: null });
  } while (groupes.some(deuxLoups) && ++essais < 500);
  return groupes;
}
// Une manche : celui qui mime est le premier du groupe, puis le deuxième ; tous les autres observent
function preparerManche(groupe, manche) {
  const mime = groupe.noms[manche - 1];
  groupe.manches.push({ mime, observateurs: groupe.noms.filter(n => n !== mime), ...tirerMot(), reponses: {} });
}
const mancheEnCours = g => g.manches[state.quete.manche - 1];
const groupeDe = nom => state.quete.groupes.find(g => g.noms.includes(nom));
const aReussi = g => g.manches.every(m => m.observateurs.every(n => m.reponses[n] === m.bon));

// ===== DÉROULÉ =====
function allerA(etape) {
  const q = state.quete;
  clearTimeout(state.queteTimeout); state.queteTimeout = null;
  q.etape = etape; q.restantMs = null;
  q.finA = DUREES[etape] ? Date.now() + DUREES[etape] : null;
  resetActivity();
  log.info('quête', etape + (q.manche ? " manche " + q.manche : ""));
  armer();
  publier();
  jouerRobots();
}
function armer() {
  const q = state.quete;
  if (q.finA) state.queteTimeout = setTimeout(finDuTemps, Math.max(0, q.finA - Date.now()));
}
function finDuTemps() {
  state.queteTimeout = null;
  const q = state.quete;
  if (!q || state.phase !== "day" || state.gamePaused) return;
  if (q.etape === "lecture") allerA("mime");
  else if (q.etape === "mime") allerA("choix");
  else if (q.etape === "choix") finDeManche();
  else if (q.etape === "recompense") allerA("fin");   // le maire n'a pas choisi : récompense perdue
}
function commencerManche(manche) {
  state.quete.manche = manche;
  state.quete.groupes.forEach(g => preparerManche(g, manche));
  allerA("lecture");
}
function finDeManche() {
  const q = state.quete;
  if (q.manche === 1) return allerA("echange");
  q.groupes.forEach(g => { g.reussi = aReussi(g); });
  const rates = q.groupes.filter(g => !g.reussi).length, loups = vivantsAvecRole("Loup").length;
  q.gagnee = rates < Math.max(1, loups);
  log.info('quête', q.gagnee ? "gagnée" : "perdue", `${rates} groupe(s) raté(s), ${loups} loup(s)`);
  if (q.gagnee) { versMJ("soundPlay", "church_bell"); lights.flash("flash.bell", "church_bell"); }
  allerA("resultat");
}
// Fin de la quête : la nuit commence, sans vote. Le premier vote du village sera celui du lendemain
// (l'Ange y garde sa chance).
function terminer() {
  clearTimeout(state.queteTimeout); state.queteTimeout = null;
  state.quete = null;
  council.finAnnonceMatin(true);
  roles.startNightSequence();
}

// Le bouton du MJ. `vue` : l'étape que sa tablette montrait (un double toucher ne saute pas d'étape)
function handleSuite(socket, vue) {
  const q = state.quete;
  if (!isMJ(socket.id) || !q || state.gamePaused || vue !== q.etape) return;
  if (q.etape === "annonce") {
    council.finAnnonceMatin(true);   // les téléphones referment la carte des morts
    q.groupes = formerGroupes();
    allerA("groupes");
  }
  else if (q.etape === "groupes") commencerManche(1);
  else if (q.etape === "echange") commencerManche(2);
  else if (q.etape === "resultat" && q.gagnee) allerA("recompense");
  else if (q.etape === "resultat" || q.etape === "fin") terminer();
}

// Un observateur choisit un mot : sa réponse est définitive
function handleReponse(socket, mot) {
  const q = state.quete, nom = playerName(socket.id);
  if (!q || q.etape !== "choix" || state.deadPlayers.includes(socket.id)) return;
  const g = groupeDe(nom), m = g && mancheEnCours(g);
  if (!m || !m.observateurs.includes(nom) || m.reponses[nom] || !m.choix.includes(mot)) return;
  m.reponses[nom] = mot;
  const tous = q.groupes.every(x => mancheEnCours(x).observateurs.every(n => mancheEnCours(x).reponses[n]));
  if (tous) finDeManche(); else { envoyerA(socket.id); publierMJ(); }
}

// ===== LA RÉCOMPENSE DU MAIRE =====
function handleRecompense(socket, ids) {
  const q = state.quete;
  if (!q || q.etape !== "recompense" || socket.id !== state.mayor) return;
  const r = RECOMPENSES[q.recompense];
  const permis = (r.luiCompris ? alivePlayers() : vivantsSauf(socket.id)).map(p => p.id);
  if (!Array.isArray(ids) || ids.length !== r.nombre || new Set(ids).size !== r.nombre || !ids.every(id => permis.includes(id))) return;
  if (q.recompense === "enquete") q.reponse = { noms: ids.map(playerName), auMoinsUnLoup: ids.some(id => state.roles[id] === "Loup") };
  if (q.recompense === "regard") { const id = auHasard(ids); q.reponse = { noms: [playerName(id)], role: state.roles[id] }; }
  if (q.recompense === "protection") { state.protectionQuete = ids[0]; q.reponse = { noms: ids.map(playerName) }; }
  log.info('quête : récompense', q.recompense);
  allerA("fin");
}

// ===== CE QUE CHAQUE ÉCRAN REÇOIT =====
const temps = q => ({ dureeMs: DUREES[q.etape] || null, restantMs: q.finA === null ? null : q.restantMs !== null ? q.restantMs : Math.max(0, q.finA - Date.now()), enPause: q.restantMs !== null });

// Les étapes d'une manche
const enManche = q => ["lecture", "mime", "choix"].includes(q.etape);

// Un téléphone : son groupe, son rôle dans la manche ; le mot ne part qu'à celui qui va le mimer, le
// temps de le lire
function vuePour(id) {
  const q = state.quete, nom = playerName(id), g = q && groupeDe(nom);
  if (!g || state.deadPlayers.includes(id)) return null;
  const vue = { etape: q.etape, partenaires: g.noms.filter(n => n !== nom), ...temps(q) };
  if (enManche(q)) {
    const m = mancheEnCours(g);
    vue.mime = m.mime;
    vue.jeMime = m.mime === nom;
    if (q.etape === "lecture" && vue.jeMime) vue.mot = m.bon;
    if (q.etape === "choix" && !vue.jeMime) { vue.choix = m.choix; vue.reponse = m.reponses[nom] || null; }
  }
  if (q.gagnee !== null) vue.reussi = g.reussi;
  if (id === state.mayor && (q.etape === "recompense" || (q.etape === "fin" && q.reponse))) {
    vue.recompense = { type: q.recompense, nombre: RECOMPENSES[q.recompense].nombre, luiCompris: !!RECOMPENSES[q.recompense].luiCompris, reponse: q.reponse };
  }
  return vue;
}
// La tablette : tout, sauf les mots (elle est parfois à la vue de la table)
function vueMJ() {
  const q = state.quete;
  if (!q) return null;
  const m = enManche(q) ? mancheEnCours : null;
  return {
    etape: q.etape, manche: q.manche, titre: TITRE, phrase: PHRASE, ...temps(q),
    recompense: { type: q.recompense, titre: RECOMPENSES[q.recompense].titre, regle: RECOMPENSES[q.recompense].regle },
    groupes: q.groupes.map(g => ({ noms: g.noms, reussi: g.reussi, mime: m ? m(g).mime : null, repondu: m ? Object.keys(m(g).reponses) : [] })),
    gagnee: q.gagnee, reponse: q.reponse, maire: playerName(state.mayor),
  };
}
function envoyerA(id) { state.io.to(id).emit("quete", vuePour(id)); }
function publierMJ() { versMJ("queteMJ", vueMJ()); }
function publier() {
  alivePlayers().filter(p => !p.isBot).forEach(p => envoyerA(p.id));
  publierMJ();
}

// ===== PAUSE =====
function suspendre() {
  const q = state.quete;
  if (!q || !q.finA || q.restantMs !== null) return;
  q.restantMs = Math.max(0, q.finA - Date.now());
  publier();   // les décomptes se figent
}
function reprendre() {
  const q = state.quete;
  if (!q) return;
  if (q.restantMs !== null) { q.finA = Date.now() + q.restantMs; q.restantMs = null; armer(); }
  publier();
  jouerRobots();
}

// ===== ROBOTS (entraînement) =====
// Ils trouvent trois fois sur quatre, un loup une fois sur deux ; le maire robot choisit au hasard
function jouerRobots() {
  const q = state.quete;
  if (q.etape === "choix") {
    q.groupes.forEach(g => mancheEnCours(g).observateurs.forEach(nom => {
      const bot = state.players.find(p => p.name === nom && p.isBot), m = mancheEnCours(g);
      if (!bot || m.reponses[nom]) return;
      const trouve = Math.random() < (state.roles[bot.id] === "Loup" ? 0.5 : 0.75);
      phases.scheduleBot(() => {
        if (state.quete === q && mancheEnCours(g) === m) handleReponse({ id: bot.id }, trouve ? m.bon : auHasard(m.choix.filter(x => x !== m.bon)));
      });
    }));
  }
  const maire = state.players.find(p => p.id === state.mayor);
  if (q.etape === "recompense" && maire && maire.isBot) {
    phases.scheduleBot(() => handleRecompense({ id: maire.id }, fisherYates(vivantsSauf(maire.id)).slice(0, RECOMPENSES[q.recompense].nombre).map(p => p.id)));
  }
}

// IMPORTANT : on MUTE module.exports (dépendance en cycle avec phases.js et roles.js)
Object.assign(module.exports, {
  RECOMPENSES, corbeauDort, formerGroupes, preparer, terminer, suspendre, reprendre, envoyerA, vueMJ,
  handleSuite, handleReponse, handleRecompense,
});
