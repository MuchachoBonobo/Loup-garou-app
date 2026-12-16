// mots.js — Les mots de la quête « Les Messagers muets » (Alexandre, 2026-12-16 : « il faut une bonne
// réserve de mots »). Une famille = six mots qui se miment presque pareil, assis et avec les mains :
// l'un est à faire deviner, les six sont proposés à celui qui regarde. Chaque groupe a sa famille à
// chaque manche. Un mot n'est que dans une famille (vérifié par tests/quete.js).

const { fisherYates } = require('./state');

const FAMILLES = [
  // Animaux
  ["Hibou", "Corbeau", "Chauve-souris", "Coq", "Papillon", "Cigogne"],
  ["Abeille", "Moustique", "Mouche", "Araignée", "Fourmi", "Coccinelle"],
  ["Vache", "Chèvre", "Mouton", "Cochon", "Âne", "Cheval"],
  ["Loup", "Ours", "Renard", "Sanglier", "Cerf", "Écureuil"],
  ["Lapin", "Souris", "Chat", "Castor", "Hérisson", "Taupe"],
  ["Serpent", "Escargot", "Ver de terre", "Lézard", "Tortue", "Grenouille"],
  ["Poisson", "Crabe", "Crocodile", "Pieuvre", "Baleine", "Requin"],
  ["Canard", "Poule", "Cygne", "Dindon", "Paon", "Pigeon"],
  ["Singe", "Éléphant", "Girafe", "Lion", "Autruche", "Kangourou"],
  // Métiers
  ["Forgeron", "Bûcheron", "Boucher", "Sculpteur", "Charpentier", "Batteur"],
  ["Boulanger", "Potier", "Pizzaïolo", "Masseur", "Lavandière", "Crêpier"],
  ["Couturière", "Cordonnier", "Tisserand", "Chirurgien", "Brodeuse", "Tricoteuse"],
  ["Écrivain", "Peintre", "Dessinateur", "Maître d'école", "Comptable", "Facteur"],
  ["Jardinier", "Fossoyeur", "Semeur", "Faucheur", "Laboureur", "Cueilleur"],
  ["Pêcheur", "Sonneur de cloches", "Cavalier", "Archer", "Marionnettiste", "Rameur"],
  ["Curé", "Juge", "Maire", "Chef d'orchestre", "Soldat", "Crieur public"],
  ["Médecin", "Dentiste", "Coiffeur", "Barbier", "Maquilleuse", "Vétérinaire"],
  ["Serveur", "Cuisinier", "Barman", "Vigneron", "Laitière", "Caissière"],
  ["Jongleur", "Acrobate", "Clown", "Magicien", "Dompteur", "Cracheur de feu"],
  ["Cambrioleur", "Prisonnier", "Gendarme", "Tricheur", "Pirate", "Espion"],
  // Musique et fête
  ["Violon", "Guitare", "Harpe", "Contrebasse", "Accordéon", "Piano"],
  ["Flûte", "Trompette", "Trombone", "Harmonica", "Cornemuse", "Cor de chasse"],
  ["Tambour", "Triangle", "Cymbales", "Tambourin", "Castagnettes", "Grelots"],
  ["Valse", "Tango", "Flamenco", "French cancan", "Danse du ventre", "Danse des canards"],
  ["Applaudir", "Huer", "Siffler", "Voter", "Faire la révérence", "Trinquer"],
  ["Mariage", "Baptême", "Enterrement", "Prière", "Confession", "Couronnement"],
  // La vie de tous les jours
  ["Se laver les mains", "Se brosser les dents", "Se peigner", "Se raser", "Prendre une douche", "Se parfumer"],
  ["Enfiler un pantalon", "Mettre des gants", "Nouer un foulard", "Lacer ses bottes", "Boutonner sa chemise", "Mettre un collant"],
  ["Balayer", "Repasser", "Laver les vitres", "Étendre le linge", "Frotter le sol", "Faire la vaisselle"],
  ["Dormir", "Bâiller", "S'étirer", "Ronfler", "Faire un cauchemar", "Se réveiller"],
  ["Éplucher une carotte", "Couper du pain", "Casser un œuf", "Râper du fromage", "Remuer la soupe", "Faire sauter une crêpe"],
  ["Ouvrir une porte", "Ouvrir une fenêtre", "Ouvrir un coffre", "Ouvrir une bouteille", "Ouvrir un livre", "Ouvrir une lettre"],
  ["Nager", "Boxer", "Grimper", "Skier", "Courir", "Soulever des poids"],
  // À table
  ["Pomme", "Épi de maïs", "Spaghettis", "Cuisse de poulet", "Huître", "Soupe"],
  ["Citron", "Banane", "Cerise", "Noix", "Orange", "Pastèque"],
  ["Oignon", "Piment", "Ail", "Moutarde", "Vinaigre", "Fromage qui pue"],
  ["Sucette", "Barbe à papa", "Caramel mou", "Glace", "Galette des rois", "Chewing-gum"],
  ["Vin", "Tisane", "Bière", "Potion magique", "Champagne", "Chocolat chaud"],
  // Objets
  ["Marteau", "Scie", "Hache", "Tournevis", "Pelle", "Rabot"],
  ["Épée", "Arc", "Lance-pierre", "Arbalète", "Bouclier", "Canon"],
  ["Couronne", "Chapeau", "Casque", "Perruque", "Capuche", "Serre-tête"],
  ["Bague", "Collier", "Boucles d'oreilles", "Bracelet", "Montre", "Broche"],
  ["Moustache", "Barbe", "Lunettes", "Monocle", "Masque", "Cache-œil"],
  ["Bougie", "Allumette", "Feu de camp", "Torche", "Lanterne", "Cheminée"],
  ["Longue-vue", "Jumelles", "Loupe", "Miroir", "Trou de serrure", "Boule de cristal"],
  ["Moulin à café", "Clé", "Tire-bouchon", "Toupie", "Robinet", "Manivelle"],
  ["Salière", "Maracas", "Hochet", "Tapis", "Éventail", "Clochette"],
  ["Ballon", "Bulles de savon", "Sifflet", "Pissenlit", "Sarbacane", "Soupe trop chaude"],
  ["Brouette", "Charrue", "Landau", "Tondeuse", "Rocher", "Armoire"],
  ["Valise", "Seau d'eau", "Sac de farine", "Panier", "Plateau", "Fagot de bois"],
  ["Baguette magique", "Balai volant", "Poupée vaudou", "Tapis volant", "Lampe magique", "Chaudron"],
  // Jeux, déplacements
  ["Cartes", "Dés", "Échecs", "Billes", "Dominos", "Fléchettes"],
  ["Pétanque", "Bowling", "Boule de neige", "Javelot", "Ricochets", "Filet de pêche"],
  ["Yo-yo", "Cerf-volant", "Poupée", "Corde à sauter", "Bilboquet", "Cerceau"],
  ["Échelle", "Escalier", "Balançoire", "Corde", "Toboggan", "Trampoline"],
  ["Vélo", "Moto", "Voiture", "Barque", "Traîneau", "Charrette"],
  // Le temps, les émotions, le corps
  ["Pluie", "Neige", "Vent", "Orage", "Canicule", "Brouillard"],
  ["Colère", "Peur", "Tristesse", "Jalousie", "Honte", "Dégoût"],
  ["Joie", "Amour", "Surprise", "Fierté", "Soulagement", "Gourmandise"],
  ["Mal aux dents", "Mal de tête", "Mal au ventre", "Mal au dos", "Rhume", "Torticolis"],
  ["Piqûre de guêpe", "Puces", "Coup de soleil", "Frissons", "Chatouilles", "Crampe"],
  ["Secret", "Cri", "Chanson", "Discours", "Dispute", "Bisou"],
  // Personnages et légendes
  ["Vampire", "Fantôme", "Loup-garou", "Sorcière", "Zombie", "Dragon"],
  ["Chaperon rouge", "Blanche-Neige", "Pinocchio", "Cendrillon", "Petit Poucet", "Chat botté"],
  ["Roi", "Reine", "Chevalier", "Bouffon", "Bourreau", "Mousquetaire"],
  ["Bébé", "Grand-mère", "Ivrogne", "Somnambule", "Géant", "Homme invisible"],
  ["Rose", "Tournesol", "Marguerite", "Ortie", "Cactus", "Champignon"],
];

// Les familles pas encore sorties, déjà mélangées. Vide : on remélange tout. Comme les villages, ce
// paquet dure autant que le serveur : aucune famille ne revient dans la soirée avant les autres.
let paquet = [];
// Un mot à faire deviner : { bon, choix } (les six mots de sa famille, mélangés)
function tirerMot() {
  if (!paquet.length) paquet = fisherYates(FAMILLES);
  const choix = fisherYates(paquet.pop());
  return { bon: choix[Math.floor(Math.random() * choix.length)], choix };
}

module.exports = { FAMILLES, tirerMot };
