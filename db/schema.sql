-- Red Castle — schéma PostgreSQL. Tous les identifiants sont SERIAL.

CREATE TABLE IF NOT EXISTS points (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL UNIQUE,
  kind           TEXT NOT NULL CHECK (kind IN ('VENTE', 'CENTRALE')),
  address        TEXT,
  order_deadline TIME NOT NULL DEFAULT '15:00',
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS departments (
  id         SERIAL PRIMARY KEY,
  point_id   INTEGER NOT NULL REFERENCES points(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  icon       TEXT NOT NULL DEFAULT '🏷️',
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (point_id, name)
);

CREATE TABLE IF NOT EXISTS users (
  id              SERIAL PRIMARY KEY,
  full_name       TEXT NOT NULL,
  username        TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('ADMIN', 'MANAGER', 'EMPLOYEE', 'KITCHEN')),
  point_id        INTEGER REFERENCES points(id) ON DELETE SET NULL,
  department_id   INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  manager_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  face_descriptor DOUBLE PRECISION[],
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS articles (
  id         SERIAL PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('VETEMENT', 'PRODUIT')),
  category   TEXT NOT NULL DEFAULT 'Divers',
  name       TEXT NOT NULL,
  unit       TEXT NOT NULL DEFAULT 'pièce',
  sizes      TEXT[] NOT NULL DEFAULT '{}',
  icon       TEXT NOT NULL DEFAULT '📦',
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (kind, name)
);

-- Liste configurée par les managers : quels articles chaque département peut commander.
CREATE TABLE IF NOT EXISTS department_articles (
  id            SERIAL PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  article_id    INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  max_qty       NUMERIC(10,2),
  UNIQUE (department_id, article_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id            SERIAL PRIMARY KEY,
  code          TEXT UNIQUE,
  kind          TEXT NOT NULL CHECK (kind IN ('VETEMENT', 'PRODUIT')),
  point_id      INTEGER NOT NULL REFERENCES points(id),
  department_id INTEGER NOT NULL REFERENCES departments(id),
  created_by    INTEGER NOT NULL REFERENCES users(id),
  status        TEXT NOT NULL DEFAULT 'EN_ATTENTE'
                CHECK (status IN ('EN_ATTENTE', 'VALIDEE', 'ACCEPTEE', 'EN_LIVRAISON', 'RECUE', 'REFUSEE')),
  note          TEXT,
  is_late       BOOLEAN NOT NULL DEFAULT FALSE,
  reject_reason TEXT,
  validated_by  INTEGER REFERENCES users(id),
  validated_at  TIMESTAMPTZ,
  accepted_by   INTEGER REFERENCES users(id),
  accepted_at   TIMESTAMPTZ,
  shipped_by    INTEGER REFERENCES users(id),
  shipped_at    TIMESTAMPTZ,
  received_by   INTEGER REFERENCES users(id),
  received_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status);
CREATE INDEX IF NOT EXISTS orders_point_created_idx ON orders (point_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_dept_created_idx ON orders (department_id, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id            SERIAL PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  article_id    INTEGER NOT NULL REFERENCES articles(id),
  size          TEXT,
  qty_requested NUMERIC(10,2) NOT NULL CHECK (qty_requested > 0),
  qty_validated NUMERIC(10,2),
  qty_received  NUMERIC(10,2)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);

-- Journal de traçabilité : chaque action laisse une trace.
CREATE TABLE IF NOT EXISTS order_events (
  id         SERIAL PRIMARY KEY,
  order_id   INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  point_id   INTEGER REFERENCES points(id) ON DELETE SET NULL,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  message    TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_events_created_idx ON order_events (created_at DESC);
CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events (order_id);

-- Sessions : changer de mot de passe (ou désactiver un compte) invalide tous les jetons déjà émis.
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;

-- Index pour les tableaux de bord et les listes quand le volume grandit.
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders (created_at DESC);
CREATE INDEX IF NOT EXISTS orders_received_idx ON orders (received_at DESC) WHERE received_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_status_point_idx ON orders (status, point_id);
CREATE INDEX IF NOT EXISTS order_items_article_idx ON order_items (article_id);
CREATE INDEX IF NOT EXISTS order_events_point_created_idx ON order_events (point_id, created_at DESC);
CREATE INDEX IF NOT EXISTS users_point_idx ON users (point_id);
CREATE INDEX IF NOT EXISTS users_department_idx ON users (department_id);
CREATE INDEX IF NOT EXISTS department_articles_dept_idx ON department_articles (department_id);

-- Mot de passe provisoire (compte créé ou réinitialisé par quelqu'un d'autre) : changement exigé à la connexion.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

-- Diffusion des événements sans commande (suppression) : à quel département ils se rapportent,
-- et si la cuisine avait le droit de voir la commande concernée.
ALTER TABLE order_events ADD COLUMN IF NOT EXISTS department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL;
ALTER TABLE order_events ADD COLUMN IF NOT EXISTS kitchen BOOLEAN NOT NULL DEFAULT TRUE;

-- ───────── Stock de la Cuisine Centrale ─────────
-- Article de stock : matière première (escalope…) ou produit fini. `article_id` relie un produit fini au catalogue :
-- quand une commande part en livraison, la quantité livrée est retirée du stock automatiquement.
CREATE TABLE IF NOT EXISTS stock_items (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  unit       TEXT NOT NULL DEFAULT 'kg',
  article_id INTEGER UNIQUE REFERENCES articles(id) ON DELETE SET NULL,
  quantity   NUMERIC(14,3) NOT NULL DEFAULT 0,
  min_qty    NUMERIC(14,3) NOT NULL DEFAULT 0,
  avg_cost   NUMERIC(14,3) NOT NULL DEFAULT 0,   -- coût moyen pondéré, par unité
  last_price NUMERIC(14,3),
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Facture d'achat : chaque ligne fait entrer la quantité en stock.
CREATE TABLE IF NOT EXISTS invoices (
  id           SERIAL PRIMARY KEY,
  number       TEXT NOT NULL,
  supplier     TEXT NOT NULL,
  invoice_date DATE NOT NULL,
  note         TEXT,
  total        NUMERIC(14,3) NOT NULL DEFAULT 0,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (supplier, number)
);
CREATE TABLE IF NOT EXISTS invoice_lines (
  id            SERIAL PRIMARY KEY,
  invoice_id    INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  stock_item_id INTEGER NOT NULL REFERENCES stock_items(id),
  qty           NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  unit_price    NUMERIC(14,3) NOT NULL CHECK (unit_price >= 0)
);
CREATE INDEX IF NOT EXISTS invoices_date_idx ON invoices (invoice_date DESC);

-- Recette de transformation : 1 unité de l'article d'entrée donne `ratio` unités de l'article de sortie.
CREATE TABLE IF NOT EXISTS recipes (
  id             SERIAL PRIMARY KEY,
  input_item_id  INTEGER NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
  output_item_id INTEGER NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
  ratio          NUMERIC(14,3) NOT NULL CHECK (ratio > 0),
  UNIQUE (input_item_id, output_item_id),
  CHECK (input_item_id <> output_item_id)
);

-- Journal du stock : toute entrée ou sortie, avec le solde après mouvement.
CREATE TABLE IF NOT EXISTS stock_movements (
  id            SERIAL PRIMARY KEY,
  stock_item_id INTEGER NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('FACTURE', 'ANNULATION', 'TRANSFO_SORTIE', 'TRANSFO_ENTREE', 'LIVRAISON', 'INVENTAIRE')),
  qty           NUMERIC(14,3) NOT NULL,           -- signé : + entrée, − sortie
  balance_after NUMERIC(14,3) NOT NULL,
  unit_cost     NUMERIC(14,3),
  move_date     DATE NOT NULL,
  invoice_id    INTEGER REFERENCES invoices(id) ON DELETE SET NULL,
  order_id      INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  note          TEXT,
  actor_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_movements_item_idx ON stock_movements (stock_item_id, id DESC);

-- Un article de stock (ex. escalope, en kg) sert à plusieurs articles du catalogue, chacun avec son rendement :
-- `per_unit` = nombre d'unités de l'article du catalogue obtenues avec 1 unité de stock (12 brochettes = 1 kg).
-- À la livraison, la quantité livrée ÷ per_unit sort du stock.
CREATE TABLE IF NOT EXISTS stock_item_articles (
  id            SERIAL PRIMARY KEY,
  stock_item_id INTEGER NOT NULL REFERENCES stock_items(id) ON DELETE CASCADE,
  article_id    INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
  per_unit      NUMERIC(14,3) NOT NULL DEFAULT 1 CHECK (per_unit > 0),
  UNIQUE (stock_item_id, article_id)
);
CREATE INDEX IF NOT EXISTS stock_item_articles_article_idx ON stock_item_articles (article_id);
-- reprise de l'ancien lien unique (1 pour 1)
INSERT INTO stock_item_articles (stock_item_id, article_id, per_unit)
  SELECT id, article_id, 1 FROM stock_items WHERE article_id IS NOT NULL ON CONFLICT DO NOTHING;
UPDATE stock_items SET article_id = NULL WHERE article_id IS NOT NULL;

-- Copie chiffrée du mot de passe (voir src/lib/vault.ts) : la direction et les managers peuvent le retrouver.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_enc TEXT;

-- ───────── Réclamations ─────────
-- Un employé, un manager ou la cuisine écrit directement à la direction, qui accepte ou refuse en répondant.
CREATE TABLE IF NOT EXISTS complaints (
  id            SERIAL PRIMARY KEY,
  code          TEXT UNIQUE,                       -- REC-AAMMJJ-0001
  author_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  point_id      INTEGER REFERENCES points(id) ON DELETE SET NULL,
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  order_id      INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  category      TEXT NOT NULL CHECK (category IN ('LIVRAISON','QUALITE','QUANTITE','MATERIEL','EQUIPE','AUTRE')),
  priority      TEXT NOT NULL DEFAULT 'NORMALE' CHECK (priority IN ('NORMALE','URGENTE')),
  subject       TEXT NOT NULL,
  message       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'EN_ATTENTE' CHECK (status IN ('EN_ATTENTE','ACCEPTEE','REFUSEE')),
  response      TEXT,
  answered_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  answered_at   TIMESTAMPTZ,
  seen_at       TIMESTAMPTZ,                       -- l'auteur a lu la réponse
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS complaints_author_idx ON complaints (author_id, created_at DESC);
CREATE INDEX IF NOT EXISTS complaints_status_idx ON complaints (status, created_at DESC);
-- Événement adressé à une seule personne (l'auteur d'une réclamation) en plus de la direction.
ALTER TABLE order_events ADD COLUMN IF NOT EXISTS target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- ───────── Rappels WhatsApp de la commande du jour ─────────
-- Chaque personne peut avoir son numéro WhatsApp et sa propre heure limite (sinon celle de son point de vente).
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT;            -- chiffres seulement, indicatif compris (216…)
ALTER TABLE users ADD COLUMN IF NOT EXISTS order_deadline TIME;
-- Un rappel par personne, par jour et par type : message à l'heure limite, message vocal dix minutes après.
-- Les lignes « TEST » sont des essais demandés depuis l'écran Équipe. Le service scripts/whatsapp-reminders.mjs les envoie.
CREATE TABLE IF NOT EXISTS order_reminders (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day        DATE NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('MESSAGE','VOICE','TEST')),
  status     TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','FAILED')),
  error      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at    TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS order_reminders_once_idx ON order_reminders (user_id, day, kind) WHERE kind <> 'TEST';
CREATE INDEX IF NOT EXISTS order_reminders_pending_idx ON order_reminders (status) WHERE status = 'PENDING';
-- État de services annexes (ex. le service WhatsApp signale qu'il tourne).
CREATE TABLE IF NOT EXISTS app_state (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Nouvel essai après un échec d'envoi (3 tentatives au plus) ; essai « avec message vocal » depuis l'écran Équipe.
ALTER TABLE order_reminders ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_reminders ADD COLUMN IF NOT EXISTS voice BOOLEAN NOT NULL DEFAULT FALSE;

-- ───────── Départements de la Cuisine Centrale ─────────
-- La Cuisine Centrale a ses propres départements (lignes de `departments` rattachées au point CENTRALE).
-- Chaque article du catalogue est préparé par l'un d'eux : les lignes d'une commande se répartissent ainsi entre eux.
ALTER TABLE articles ADD COLUMN IF NOT EXISTS kitchen_department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS articles_kitchen_dept_idx ON articles (kitchen_department_id);
