// Données réelles Red Castle, reprises du « bon de commande interne » papier (RED CASTLE AOUINA, 19/10/2025).
// Un département du bon = un département de l'application ; chaque colonne du bon = une catégorie.
// Les désignations (français / arabe) sont celles du bon. Le bon n'indique pas d'unité → « unité » par défaut,
// modifiable article par article dans « Catalogue ».

export const POINTS = [
  { key: "aouina", name: "Red Castle L'Aouina", kind: "VENTE", address: "L'Aouina, Tunis", deadline: "15:00", label: "L'Aouina" },
  { key: "menzah", name: "Red Castle Menzah 5", kind: "VENTE", address: "El Menzah 5, Ariana", deadline: "15:30", label: "Menzah 5" },
  { key: "centrale", name: "Cuisine Centrale", kind: "CENTRALE", address: "Dépôt & cuisine centrale", deadline: "17:00", label: "Cuisine Centrale" },
];

export const CATEGORY_ICON = {
  "Préparations froides": "🥣",
  "Légumes & salades": "🥬",
  "Légumes": "🥬",
  "Épicerie": "🫙",
  "Épices & épicerie": "🧂",
  "Emballages": "🥡",
  "Sauces": "🥫",
  "Viandes": "🥩",
  "Fruits secs": "🥜",
  "Fromages": "🧀",
  "Divers": "📦",
  "Préparations four": "🫓",
  "Salle": "🍽️",
  "Entretien": "🧴",
  "Pâtisserie orientale": "🍮",
  "Boissons & café": "☕",
  "Sodas": "🥤",
  "Eaux": "💧",
  "Fruits": "🍍",
  "Fournitures caisse": "🧾",
  "Hygiène": "🧤",
  "Viandes & grillades": "🍢",
  "Snack": "🥟",
};

// [slug (identifiant de connexion), nom, icône, { catégorie: [articles] }]
export const DEPARTMENTS = [
  ["froid", "Comptoir Froid", "🥗", {
    "Préparations froides": ["Sauce à l'ail", "Hommous", "حمص بتراف", "Tapenade", "Baba ghanouj", "Mtabbal", "Mhammara", "عصير قارص", "Champignons"],
    "Légumes & salades": ["فجل", "جرجير", "نعناع أخضر", "بتراف مسلوق", "حمص مسلوق", "Salade verte", "Coleslow", "تبولة", "ورق عنب"],
    "Épicerie": ["جوزة", "Acide citrique", "Harissa", "زيت زيتون", "زيت سمسم", "Maïs", "طحينة", "دبس رمان"],
    "Emballages": ["Barquette 80", "Barquette 250", "Barquette 500", "Barquette 750", "Barquette à 1"],
  }],
  ["chaud", "Comptoir Chaud", "🍲", {
    "Légumes": ["خس رؤوس", "طماطم كعب", "قارص", "خيار", "معدنوس", "Oignons", "ثوم"],
    "Sauces": ["Sauce suprême", "Ketchup"],
    "Épices & épicerie": ["رايب", "هروس", "ملح", "فلفل اكحل", "كمون", "سماق", "بهارات بطاطا", "فول"],
    "Viandes": ["لحمة فريكة"],
    "Emballages": ["Barquette à 2", "Barquette alum.", "Papier aluminium", "Papier cellophane", "Sac de regroup.", "Couverts plastique", "مغارف بلاستيك", "Pochette frite"],
    "Fruits secs": ["فستق", "لوز", "بندق", "كاجو"],
  }],
  ["sandwich", "Comptoir Sandwich", "🥙", {
    "Légumes": ["Laitue sdw", "Tomate sdw", "Oignons sdw", "معدنوس مقصوص", "مخل لفت"],
    "Sauces": ["Sauce chawarma", "Sauce à l'ail", "Taratour", "Harissa", "Harissa arbi"],
    "Fromages": ["Cheddar", "Gruyère"],
    "Emballages": ["Dosette ketchup", "Dosette mayo.", "Barquette 30", "Sac plastique", "Papier sdw", "Pochette plat"],
    "Divers": ["سمن نباتي", "Gaz"],
  }],
  ["four", "Four", "🔥", {
    "Préparations four": ["لحمة بالصينية", "صفيحة لحمة", "صفيحة جبنة", "صفيحة دجاج"],
    "Épicerie": ["زعتر", "فارينة", "خميرة", "سكر", "سينوج", "Œuf"],
    "Fromages": ["Mozzarella"],
    "Légumes": ["فلفل اخضر حلو"],
    "Emballages": ["Box pizza", "Pochette pain"],
  }],
  ["rang", "Chef de Rang", "🤵", {
    "Salle": ["خل ابيض", "Paille", "Papier serviette", "Cure-dents"],
  }],
  ["plonge", "Plonge", "🧽", {
    "Entretien": ["Sac poub. MED", "Sac poubelle BIG", "Dégraissant", "Omo"],
  }],
  ["menage", "Ménage", "🧹", {
    "Entretien": ["Savon à main", "Ajax vitre", "Papier toilette", "Papier distribut."],
  }],
  ["dessert", "Dessert", "🍰", {
    "Pâtisserie orientale": ["كنافة", "جبن كنافة", "شوش ورد", "ماء زهر", "Crème chantilly", "Noisettes", "هيل", "فستقية", "حلاوة جبن", "محلاية فستق", "محلاية بوفريوة", "شحور"],
    "Boissons & café": ["سمن حيواني", "Lait", "Café", "Thé", "Citronnade", "Bouteille ayran", "Bouteille jus", "Lotus", "Goblet café", "Goblet trans. 50cl", "رايب"],
    "Sodas": ["Coca", "Coca zero", "Fanta", "Apla", "Orangina", "Boga cidre", "Boga lim", "Schweppes citr.", "Schweppes agr.", "Schweppes tonic", "Sprite"],
    "Eaux": ["Eau 1L", "Eau 0.5L", "Eau 6L", "Eau garci"],
    "Fruits": ["Ananas", "Mangue", "N. de coco", "Fruits rouges"],
  }],
  ["caisse", "Caisse", "💳", {
    "Fournitures caisse": ["Roul. de caisse", "Rouleaux TPE", "Gants", "Bonbons", "Ram papier", "Carnet"],
    "Entretien": ["Dinol", "Javel", "Mouaater", "Diptox", "Désinfectant table", "Air fraiche", "Serpillère", "Cachemire m.fibr.", "Cachemire", "Éponge", "Jax métallique", "Essuie-tout jumbo"],
    "Hygiène": ["Cache barbe", "Coiff", "Devant plastique"],
  }],
  ["snack", "Snack | Grillade", "🍢", {
    "Viandes & grillades": ["Kabeb viande", "Kabeb poulet", "Sejek", "Crispy", "Chich taouk", "Poulet grillé", "Cuisse de poulet", "Maajouka", "Côtelettes d'agn."],
    "Snack": ["Poulet suprême", "Sambousek from.", "Sambousek viand.", "Sambousek poulet", "Kebba frite", "Kebba grillée", "Kebba labaneya", "Chich barak", "Falafel"],
    "Épicerie": ["Frite", "Petit pois جابانة", "Crème liquide", "Coriandre كزبر", "S. demi-glace", "Cheveux d'ange", "Riz", "Beurre", "Huile", "Lentilles عدس", "Frika", "Amidon"],
  }],
];

// Vêtements : ABSENTS du bon papier — exemples à remplacer par la vraie liste des tenues.
const S = ["S", "M", "L", "XL", "XXL"];
const KITCHEN = ["froid", "chaud", "sandwich", "four", "dessert", "snack"];
const ALL = DEPARTMENTS.map((d) => d[0]);
export const CLOTHES = [
  ["Cuisine", "Veste de cuisine", "pièce", S, "🥼", KITCHEN],
  ["Cuisine", "Pantalon de cuisine", "pièce", S, "👖", [...KITCHEN, "plonge"]],
  ["Cuisine", "Tablier", "pièce", ["Unique"], "🎽", ALL],
  ["Cuisine", "Toque", "pièce", ["Unique"], "👨‍🍳", KITCHEN],
  ["Salle", "Chemise de service", "pièce", S, "👔", ["rang", "caisse"]],
  ["Salle", "Gilet Red Castle", "pièce", S, "🦺", ["rang", "caisse"]],
  ["Salle", "Polo Red Castle", "pièce", S, "👕", ALL],
  ["Sécurité", "Chaussures de sécurité", "paire", ["38", "39", "40", "41", "42", "43", "44", "45"], "🥾", [...KITCHEN, "plonge", "menage"]],
];
