// villages.js — Le village de l'élection du maire (Alexandre, 2026-12-15) : à chaque partie, un
// village tiré au sort et une question, que le MJ lit à voix haute. Les candidats répondent tous à
// la même question ; le maire est celui qui a le mieux défendu ce village-là.
//
// La phrase ne va qu'à la tablette du MJ, jamais aux téléphones ; le nom n'y arrive qu'avec la carte
// du maire élu (Alexandre, 2026-12-17).
// Textes choisis par Alexandre (27 gardés sur 30). `nom` commence par « Village » : la carte du
// maire élu dit « Maire du village des radins ».

const { fisherYates } = require('./state');

const VILLAGES = [
  { nom: "Village des radins", phrase: "Ici, on souffle les bougies pour économiser la cire. Comment organisez-vous la fête du village sans dépenser un sou ?" },
  { nom: "Village à l'italienne", phrase: "Ici, tout se règle à table, en parlant fort et avec les mains. Le curé et le boulanger sont fâchés : comment les réconciliez-vous ?" },
  { nom: "Village en ruine", phrase: "Le toit de l'église est dans la rivière, et la rivière est dans la mairie. Par quoi commencez-vous ?" },
  { nom: "Village des superstitieux", phrase: "Un chat noir a traversé la place ce matin, et plus personne ne sort. Que décidez-vous ?" },
  { nom: "Village des jaloux", phrase: "Le village d'à côté a une plus belle fontaine que nous. Quel est votre plan ?" },
  { nom: "Village des beaufs", phrase: "Le barbecue est allumé toute l'année et les claquettes sont obligatoires le dimanche. Quel est votre premier grand projet ?" },
  { nom: "Village des râleurs", phrase: "Trop chaud, trop froid, trop de maires : rien ne va jamais. Proposez une idée dont personne ne se plaindra." },
  { nom: "Village des commères", phrase: "Tout le monde sait tout sur tout le monde. Quelle rumeur court sur vous, et que répondez-vous ?" },
  { nom: "Village des trouillards", phrase: "Ici, on dort sous son lit. Comment rassurez-vous le village ce soir ?" },
  { nom: "Village des flemmards", phrase: "Ici, tout le monde a la flemme, même vous. Comment fait-on la moisson sans que personne se lève ?" },
  { nom: "Village des snobs", phrase: "Prouvez que vous avez assez de classe pour nous diriger." },
  { nom: "Village des menteurs", phrase: "Ici, dire la vérité est très mal vu. Racontez-nous votre plus grand exploit." },
  { nom: "Village des gourmands", phrase: "Il reste une seule tarte pour tout l'hiver. Qui la mange, et comment l'annoncez-vous aux autres ?" },
  { nom: "Village des têtes en l'air", phrase: "On a perdu la clé de l'église, la cloche, et le curé. Comment retrouvez-vous tout ça ?" },
  { nom: "Village des pressés", phrase: "Personne n'a le temps. Convainquez-nous en une seule phrase." },
  { nom: "Village des endormis", phrase: "Le dernier évènement, c'était une brouette renversée, il y a six ans. Comment réveillez-vous le village ?" },
  { nom: "Village coupé en deux", phrase: "Ceux d'en haut ne supportent plus ceux d'en bas. D'où venez-vous, et que dites-vous aux autres ?" },
  { nom: "Village des inventeurs", phrase: "Notre dernière machine a emporté le toit de l'école. Quelle est la prochaine ?" },
  { nom: "Village des nostalgiques", phrase: "Ici, tout était mieux avant. Que remettez-vous comme au bon vieux temps ?" },
  { nom: "Village des mauvais perdants", phrase: "On a perdu la course de cochons pour la dixième fois. Comment gagnons-nous l'an prochain ?" },
  { nom: "Village des ronfleurs", phrase: "La nuit, ça ronfle si fort que les murs tremblent. Quelle loi proposez-vous ?" },
  { nom: "Village du bout du monde", phrase: "Le dernier visiteur est venu il y a huit ans, et il s'était trompé de route. Comment attirez-vous du monde ?" },
  { nom: "Village des romantiques", phrase: "Tout le monde soupire à sa fenêtre, et personne ne se déclare. Comment formez-vous des couples avant l'été ?" },
  { nom: "Village des belles-mères", phrase: "Elles ont un avis sur tout, et surtout sur vous. Comment vous faites-vous accepter ?" },
  { nom: "Village des voleurs de poules", phrase: "Il en manque une chaque matin, et tout le monde a des plumes sur le manteau. Comment menez-vous l'enquête ?" },
  { nom: "Village des marchands", phrase: "Ici, tout se vend, même la pluie. Vendez-nous quelque chose dont personne n'a besoin." },
  { nom: "Village sans maire", phrase: "Les quatre derniers sont partis en courant. Pourquoi resteriez-vous ?" },
];

// « 🏡 Village classique » : ni thème ni question, le MJ mène les discours à sa façon (Alexandre,
// 2026-12-17 : une première partie sans trop de nouveautés)
const VILLAGE_CLASSIQUE = { nom: "Village classique", phrase: "" };

// Les villages pas encore sortis, déjà mélangés. Vide : on remélange tout. Ce paquet dure autant
// que le serveur, pas qu'une partie : aucun village ne revient dans la soirée avant les 27.
let paquet = [];
function tirerVillage() {
  if (!paquet.length) paquet = fisherYates(VILLAGES);
  return paquet.pop();
}

module.exports = { VILLAGES, VILLAGE_CLASSIQUE, tirerVillage };
