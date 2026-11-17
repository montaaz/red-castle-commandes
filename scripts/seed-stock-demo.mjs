// Données FICTIVES pour voir le stock de la Cuisine Centrale fonctionner : articles, factures, recette, transformation.
//   npm run db:demo-stock        (l'application doit être lancée ; refuse si le stock n'est pas vide)
// Tout passe par l'application elle-même (compte « cuisine ») : les quantités et les coûts sont donc calculés comme en vrai.
const BASE = (process.env.BASE || "http://localhost:3000").replace(/\/$/, "");
const PASSWORD = process.env.DEMO_PASSWORD || "redcastle123";

const login = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "cuisine", password: PASSWORD }) });
const cookie = (login.headers.getSetCookie?.() ?? []).find((c) => c.startsWith("rc_session="))?.split(";")[0];
if (!cookie) { console.error("Connexion impossible avec le compte « cuisine ». L'application est-elle lancée ?"); process.exit(1); }
const gql = async (query, variables) => {
  const r = await fetch(`${BASE}/api/graphql`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ query, variables }) });
  const j = await r.json();
  if (j.errors) throw new Error(j.errors[0].message);
  return j.data;
};

const { stockItems, articles } = await gql(`{ stockItems { id } articles { id name } }`);
if (stockItems.length) { console.log("✖ Le stock contient déjà des articles : rien n'a été ajouté."); process.exit(1); }
const art = (name) => articles.find((a) => a.name === name)?.id;
const day = (ago) => new Date(Date.now() - ago * 86400000).toLocaleDateString("fr-CA", { timeZone: "Africa/Tunis" });

// article de stock → unité, seuil d'alerte, articles du catalogue obtenus avec 1 unité
const ITEMS = [
  ["Escalope de poulet", "kg", 20, { "Chich taouk": 12, "Kabeb poulet": 10, "Poulet suprême": 6, Crispy: 8 }],
  ["Viande hachée", "kg", 15, { "Kabeb viande": 10, Sejek: 14, "Sambousek viand.": 25 }],
  ["Cuisse de poulet (crue)", "kg", 10, { "Cuisse de poulet": 4 }],
  ["Pomme de terre", "kg", 50, { Frite: 2 }],
  ["Pois chiche", "kg", 10, { Hommous: 3, Falafel: 30 }],
  ["Mozzarella (bloc)", "kg", 8, { Mozzarella: 1 }],
  ["Huile de friture", "L", 20, { Huile: 1 }],
  ["Riz long", "kg", 25, { Riz: 1 }],
  ["Javel (bidon 5 L)", "bidon", 6, { Javel: 1 }],
  ["Ail frais", "kg", 3, {}],
  ["Sauce à l'ail (préparée)", "L", 10, { "Sauce à l'ail": 1 }],
];
const id = {};
for (const [name, unit, minQty, links] of ITEMS) {
  const l = Object.entries(links).filter(([n]) => art(n)).map(([n, perUnit]) => ({ articleId: art(n), perUnit }));
  id[name] = (await gql(`mutation($i: StockItemInput!) { saveStockItem(input: $i) { id } }`, { i: { name, unit, minQty, links: l } })).saveStockItem.id;
}

// factures d'achat sur les 12 derniers jours : [jours, fournisseur, numéro, [article, quantité, prix unitaire]…]
const INVOICES = [
  [12, "Volailles du Nord", "VN-2291", ["Escalope de poulet", 40, 17.8], ["Cuisse de poulet (crue)", 25, 9.5]],
  [11, "Boucherie El Baraka", "FB-0457", ["Viande hachée", 30, 31.5]],
  [9, "Marché de gros Bir El Kassâa", "MG-11842", ["Pomme de terre", 150, 1.25], ["Ail frais", 8, 14], ["Pois chiche", 25, 6.4]],
  [7, "Épicerie Centrale", "EC-3310", ["Huile de friture", 60, 4.95], ["Riz long", 50, 3.6], ["Mozzarella (bloc)", 6, 27.5], ["Javel (bidon 5 L)", 4, 8.2]],
  [3, "Volailles du Nord", "VN-2340", ["Escalope de poulet", 35, 18.6]],
  [1, "Boucherie El Baraka", "FB-0471", ["Viande hachée", 12, 32.9]],
];
for (const [ago, supplier, number, ...lines] of INVOICES) {
  await gql(`mutation($i: InvoiceInput!) { saveInvoice(input: $i) { id } }`, { i: { supplier, number, date: day(ago), lines: lines.map(([n, qty, unitPrice]) => ({ stockItemId: id[n], qty, unitPrice })) } });
}

// recette + transformations : l'ail devient de la sauce, compté comme un stock à part
const recipe = (await gql(`mutation($i: Int!, $o: Int!) { saveRecipe(inputItemId: $i, outputItemId: $o, ratio: 6) { id } }`, { i: id["Ail frais"], o: id["Sauce à l'ail (préparée)"] })).saveRecipe.id;
await gql(`mutation($r: Int!, $d: String!) { transformStock(recipeId: $r, inputQty: 3, outputQty: 17.5, date: $d) }`, { r: recipe, d: day(6) });
await gql(`mutation($r: Int!, $d: String!) { transformStock(recipeId: $r, inputQty: 2.5, outputQty: 15, date: $d) }`, { r: recipe, d: day(2) });

// inventaire : une perte constatée
await gql(`mutation($i: Int!) { adjustStock(itemId: $i, quantity: 138, note: "Pommes de terre abîmées jetées") { id } }`, { i: id["Pomme de terre"] });

console.log(`✔ Stock de démonstration créé : ${ITEMS.length} articles, ${INVOICES.length} factures, 1 recette, 2 transformations, 1 inventaire.`);
console.log("  Mozzarella et Javel sont sous leur seuil (alerte). Expédiez une commande pour voir la sortie de stock automatique.");
