# Red Castle — Commandes

Application interne : les points de vente (L'Aouina, Menzah 5) passent leurs commandes par département,
le manager valide, la Cuisine Centrale accepte, imprime le bon de livraison et expédie, le manager réceptionne.
Tout est tracé et diffusé en temps réel.

**Stack** : Next.js 16 (App Router) · Tailwind CSS 4 · GraphQL (graphql-yoga, abonnements SSE) · PostgreSQL (ids `SERIAL`, `LISTEN/NOTIFY` pour le temps réel).

## Démarrage

```bash
npm install          # copie aussi les modèles Face ID dans public/
npm run db:setup     # crée la base `redcastle`, le schéma, les données de départ et .env.local
npm run dev          # http://localhost:3000
```

Production : `npm run build && npm start`.

## Comptes de départ (mot de passe : `redcastle123` — à changer)

| Identifiant | Rôle |
|---|---|
| `admin` | Direction — tableau de bord temps réel, tout voir, tout configurer |
| `manager.aouina`, `manager.menzah` | Managers — valident, réceptionnent, gèrent employés et listes |
| `cuisine` | Cuisine Centrale — accepte, prépare, imprime le bon, expédie |
| `froid.aouina`, `chaud.aouina`, `sandwich.aouina`, `four.aouina`, `rang.aouina`, `plonge.aouina`, `menage.aouina`, `dessert.aouina`, `caisse.aouina`, `snack.aouina` (idem `.menzah`) | Employés par département |

## Red Castle Live (direction)

Page `/live`, réservée à l'admin : scène 3D temps réel (three.js) des deux restaurants et de la Cuisine Centrale.
Balises d'état par département, caisses en cuisine, camionnettes en livraison, sons par événement, annonces vocales
(bouton mégaphone), rotation automatique, plein écran, bouton « démo » qui rejoue un parcours sans rien enregistrer.
Sans carte graphique, la scène passe seule en mode allégé ; `?gfx=low` ou `?gfx=high` force le mode.

Partout sur le tableau de bord et le Live, un clic sur un chiffre ouvre les commandes concernées, avec
« Partager en PDF » (fichier `commandes-….pdf`, partage natif sur téléphone, téléchargement sinon).

## Thème et Face ID

- **Thème « verre »** : panneaux de verre fumé sur une photo floutée (sombre par défaut ; l'icône soleil/lune, dans la fiche
  utilisateur en bas de la barre latérale, donne la variante claire).
  L'arrière-plan est `public/fond.jpg` (image générée d'un salon flou). Pour une vraie photo du restaurant,
  remplacez ce fichier (`.jpg`, `.webp` ou `.png`) : aucune modification de code. Tout le style est dans `src/app/globals.css`.
- **Face ID** : chacun gère le sien dans « Profil » ; l'admin gère celui de tous, le manager celui de ses employés,
  depuis « Équipe » (icône visage sur chaque fiche). Un même visage ne peut pas être enregistré sur deux comptes.

## Déploiement sur Vercel

1. Importer le dépôt GitHub dans Vercel (Framework : Next.js, réglages par défaut).
2. Variables d'environnement : `DATABASE_URL`, `JWT_SECRET`, `APP_TIMEZONE` (voir `.env.example`).
3. Le serveur PostgreSQL doit accepter les connexions venant d'Internet pour le compte applicatif (Vercel n'a pas d'adresse fixe).

Limites propres à l'hébergement sans serveur : le flux temps réel est coupé toutes les 60 s puis rouvert automatiquement ;
la limite d'essais de connexion est comptée par instance ; chaque instance ouvre jusqu'à 3 connexions à la base.

## Tests et sécurité

`npm test` lance la suite automatique (≈ 100 contrôles) contre l'application en marche ; `npm test -- --load` ajoute le test de charge,
`BASE=https://… npm test` vise une autre adresse. Elle crée ses propres comptes `test.*` et supprime tout ce qu'elle a créé.
Elle couvre : connexion et anti force brute, contrôle d'accès par rôle et par restaurant, parcours complet d'une commande,
injections, requêtes forgées (CSRF) ou démesurées, invalidation des sessions.

Avant une mise en service réelle : changer tous les mots de passe (`redcastle123`), utiliser un compte PostgreSQL dédié
(pas `postgres`), lancer `npm run build && npm start` (jamais `npm run dev`), servir en HTTPS avec un vrai certificat,
et mettre en place une sauvegarde de la base.

## Données

Départements et articles viennent du « bon de commande interne » papier de Red Castle Aouina
(`db/seed-data.mjs`) : 10 départements, 197 produits, désignations en français et en arabe comme sur le bon.
Les vêtements de ce fichier sont des exemples (le bon n'en contient pas).

## Parcours d'une commande

`À valider` → `Validée` → `En préparation` → `En livraison` → `Reçue` (ou `Refusée`).
Chaque étape enregistre qui, quand, et les ajustements / écarts de quantité (page « Traçabilité »).

## Configuration (`.env.local`)

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Connexion PostgreSQL |
| `JWT_SECRET` | Secret de session (généré par `db:setup`) |
| `APP_TIMEZONE` | Fuseau pour l'heure limite (défaut `Africa/Tunis`) |

## À savoir

- **Adresse sécurisée (HTTPS)** : `npm run https` (à côté de `npm run dev` ou `npm start`) ouvre `https://<ip>:3443`.
  Elle est nécessaire sur téléphone et tablette pour **envoyer le PDF d'une commande** (WhatsApp, e-mail…) et pour **Face ID**.
  Le certificat est local : à la première visite, le navigateur affiche un avertissement à accepter une fois.
  En production, préférez un vrai nom de domaine avec un certificat reconnu.
- **Face ID est un confort, pas une preuve forte** : pas de détection de « vivant » (une photo peut tromper la caméra).
  Seule une empreinte numérique est stockée, jamais d'image. Seuils dans `src/app/api/auth/face/route.ts`.
- **Heure limite** : réglable par point (page « Structure »). Elle concerne la commande quotidienne de *produits*.
- `npm run db:demo` ajoute des commandes et des noms **fictifs** pour tester.
- `npm run db:reset` **supprime toutes les données** et recrée la base de départ.
