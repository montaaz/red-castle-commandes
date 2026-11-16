// Crée la base `redcastle`, applique le schéma et insère les données de démarrage.
//   npm run db:setup          → crée ce qui manque (ne touche pas aux données existantes)
//   npm run db:reset          → SUPPRIME toutes les tables puis recrée tout
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import pg from "pg";
import bcrypt from "bcryptjs";
import { POINTS, DEPARTMENTS, CATEGORY_ICON, CLOTHES } from "../db/seed-data.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(root, ".env.local");
const reset = process.argv.includes("--reset");
if (reset && !process.argv.includes("--yes") && process.env.npm_lifecycle_event !== "db:reset") {
  console.error("--reset SUPPRIME toutes les données. Relancez avec --reset --yes (ou « npm run db:reset »).");
  process.exit(2);
}

// Compte d'administration PostgreSQL : utilisé UNIQUEMENT ici, pour créer la base et le compte applicatif.
// Il n'est jamais écrit dans .env.local. Par défaut le compte local standard ; sinon : ADMIN_DATABASE_URL=… npm run db:setup
const ADMIN_URL = process.env.ADMIN_DATABASE_URL || "postgres://postgres:postgres@localhost:5432/postgres";
const APP_ROLE = "redcastle_app";

if (!existsSync(envPath)) {
  writeFileSync(
    envPath,
    [`DATABASE_URL=${ADMIN_URL.replace(/\/[^/]*$/, "/redcastle")}`, `JWT_SECRET=${randomBytes(48).toString("hex")}`, "APP_TIMEZONE=Africa/Tunis", ""].join("\n"),
    { mode: 0o600 },
  );
  console.log("✔ .env.local créé");
}
const env = Object.fromEntries(
  readFileSync(envPath, "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]),
);
const url = new URL(env.DATABASE_URL);
const dbName = url.pathname.slice(1);
if (!/^[a-z_][a-z0-9_]*$/.test(dbName)) throw new Error(`Nom de base invalide : ${dbName}`);

// 1) base de données
{
  let exists = false;
  try {
    const probe = new pg.Client({ connectionString: env.DATABASE_URL });
    await probe.connect();
    await probe.end();
    exists = true;
  } catch {
    /* la base n'existe pas encore (ou le compte n'y a pas accès) */
  }
  if (!exists) {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    const has = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
    if (!has.rowCount) {
      await admin.query(`CREATE DATABASE ${dbName}`);
      console.log(`✔ base "${dbName}" créée`);
    }
    await admin.end();
  }
}

// 2) schéma
const db = new pg.Client({ connectionString: env.DATABASE_URL });
await db.connect();
if (reset) {
  await db.query(
    "DROP TABLE IF EXISTS order_events, order_items, orders, department_articles, articles, users, departments, points CASCADE",
  );
  console.log("✔ tables supprimées (reset)");
}
await db.query(readFileSync(join(root, "db", "schema.sql"), "utf8"));
console.log("✔ schéma appliqué");

// Moindre privilège : si l'application se connecte encore avec un compte administrateur (superutilisateur),
// on crée un compte dédié, propriétaire de cette seule base, et .env.local est réécrit pour l'utiliser.
// Une faille dans l'application ne donne alors plus la main sur les autres bases du serveur.
{
  const me = (await db.query("SELECT current_user AS u, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su")).rows[0];
  if (me.su) {
    const password = randomBytes(24).toString("base64url");
    const exists = (await db.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [APP_ROLE])).rowCount;
    // le mot de passe est généré ici (base64url : pas de guillemet possible)
    await db.query(`${exists ? "ALTER" : "CREATE"} ROLE ${APP_ROLE} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${password}'`);
    await db.query(`ALTER DATABASE ${dbName} OWNER TO ${APP_ROLE}`);
    for (const t of (await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")).rows) await db.query(`ALTER TABLE public."${t.tablename}" OWNER TO ${APP_ROLE}`);
    for (const q of (await db.query("SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'")).rows) await db.query(`ALTER SEQUENCE public."${q.sequencename}" OWNER TO ${APP_ROLE}`).catch(() => {});
    await db.query(`REVOKE ALL ON DATABASE ${dbName} FROM PUBLIC`);
    await db.query(`GRANT ALL ON SCHEMA public TO ${APP_ROLE}`);
    const next = new URL(env.DATABASE_URL);
    next.username = APP_ROLE;
    next.password = password;
    writeFileSync(envPath, readFileSync(envPath, "utf8").replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=${next.toString()}`), { mode: 0o600 });
    console.log(`✔ compte applicatif « ${APP_ROLE} » créé (sans privilèges d'administration) — .env.local mis à jour`);
  }
}

// 3) données de démarrage (uniquement si la base est vide)
const { rows } = await db.query("SELECT count(*)::int AS n FROM users");
if (rows[0].n > 0) {
  console.log("ℹ données déjà présentes — seed ignoré");
  await db.end();
  process.exit(0);
}

const PASSWORD = "redcastle123";
const hash = await bcrypt.hash(PASSWORD, 10);
const one = async (sql, params) => (await db.query(sql, params)).rows[0];

await db.query("BEGIN");
try {
  const pt = {};
  for (const p of POINTS) {
    pt[p.key] = (
      await one("INSERT INTO points (name, kind, address, order_deadline) VALUES ($1,$2,$3,$4) RETURNING id", [p.name, p.kind, p.address, p.deadline])
    ).id;
  }
  const SALES = POINTS.filter((p) => p.kind === "VENTE");

  // départements : identiques dans chaque point de vente
  const dept = {};
  for (const p of SALES) {
    for (const [slug, name, icon] of DEPARTMENTS) {
      dept[`${p.key}:${slug}`] = (
        await one("INSERT INTO departments (point_id, name, icon) VALUES ($1,$2,$3) RETURNING id", [pt[p.key], name, icon])
      ).id;
    }
  }

  const user = async (full, username, role, pointKey, deptSlug, managerId) =>
    (
      await one(
        `INSERT INTO users (full_name, username, password_hash, role, point_id, department_id, manager_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [full, username, hash, role, pointKey ? pt[pointKey] : null, deptSlug ? dept[`${pointKey}:${deptSlug}`] : null, managerId ?? null],
      )
    ).id;

  await user("Direction Red Castle", "admin", "ADMIN");
  await user("Chef Cuisine Centrale", "cuisine", "KITCHEN", "centrale");
  for (const p of SALES) {
    const mgr = await user(`Manager ${p.label}`, `manager.${p.key}`, "MANAGER", p.key);
    for (const [slug, name] of DEPARTMENTS) await user(`${name} — ${p.label}`, `${slug}.${p.key}`, "EMPLOYEE", p.key, slug, mgr);
  }

  // articles : un même nom présent dans plusieurs départements = un seul article partagé
  const articleId = new Map();
  const link = async (id, slug) => {
    for (const p of SALES) {
      await db.query("INSERT INTO department_articles (department_id, article_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [dept[`${p.key}:${slug}`], id]);
    }
  };
  let nProducts = 0;
  for (const [slug, , , categories] of DEPARTMENTS) {
    for (const [category, names] of Object.entries(categories)) {
      for (const name of names) {
        let id = articleId.get(name);
        if (!id) {
          id = (
            await one("INSERT INTO articles (kind, category, name, unit, icon) VALUES ('PRODUIT',$1,$2,'unité',$3) RETURNING id", [category, name, CATEGORY_ICON[category] ?? "📦"])
          ).id;
          articleId.set(name, id);
          nProducts++;
        }
        await link(id, slug);
      }
    }
  }
  for (const [category, name, unit, sizes, icon, slugs] of CLOTHES) {
    const { id } = await one("INSERT INTO articles (kind, category, name, unit, sizes, icon) VALUES ('VETEMENT',$1,$2,$3,$4,$5) RETURNING id", [category, name, unit, sizes, icon]);
    for (const slug of slugs) await link(id, slug);
  }
  console.log(`✔ ${DEPARTMENTS.length} départements × ${SALES.length} points, ${nProducts} produits, ${CLOTHES.length} vêtements`);
  await db.query("COMMIT");
} catch (e) {
  await db.query("ROLLBACK");
  throw e;
}
await db.end();

console.log(`
✔ données Red Castle insérées. Mot de passe initial pour tous : ${PASSWORD}
   admin                          → Direction (tableau de bord temps réel)
   manager.aouina, manager.menzah → Managers
   cuisine                        → Cuisine Centrale
   employés : <département>.<point>  ex. froid.aouina, snack.menzah
   départements : ${DEPARTMENTS.map((d) => d[0]).join(", ")}
`);
