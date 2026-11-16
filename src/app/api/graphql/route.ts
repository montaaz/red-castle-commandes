import { GraphQLError, Kind, type ASTNode, type ValidationContext } from "graphql";
import { createSchema, createYoga } from "graphql-yoga";
import { typeDefs } from "@/graphql/typeDefs";
import { resolvers, type Ctx } from "@/graphql/resolvers";
import { readBody, sameOrigin, tokenFromCookieHeader, userFromToken } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60; // secondes — au-delà, le flux temps réel est rouvert automatiquement par le navigateur

const PROD = process.env.NODE_ENV === "production";
const MAX_DEPTH = 8; // la requête légitime la plus profonde en fait 4
const MAX_FIELDS = 220; // la plus large (tableau de bord) en compte ~60
const MAX_BODY = 200_000; // octets
const MAX_SAME_FIELD = 3; // l'application ne demande jamais deux fois le même champ au même endroit

/** Refuse les requêtes démesurées (imbrication, alias répétés) avant toute exécution, et l'introspection en production. */
function costLimit(context: ValidationContext) {
  let fields = 0;
  let depth = 0;
  let failed = false;
  const stop = (message: string, node: ASTNode) => {
    if (failed) return;
    failed = true;
    context.reportError(new GraphQLError(message, { nodes: [node], extensions: { code: "QUERY_TOO_COMPLEX" } }));
  };
  return {
    // Répéter le même champ sous des alias différents multiplie le travail du serveur sans raison légitime.
    SelectionSet(node: ASTNode & { selections: readonly { kind: string; name?: { value: string } }[] }) {
      const seen = new Map<string, number>();
      for (const sel of node.selections) {
        if (sel.kind !== Kind.FIELD || !sel.name) continue;
        const n = (seen.get(sel.name.value) ?? 0) + 1;
        seen.set(sel.name.value, n);
        if (n > MAX_SAME_FIELD) return stop("Requête refusée : le même champ est demandé trop de fois.", node);
      }
    },
    Field: {
      enter(node: ASTNode & { name: { value: string } }) {
        if (PROD && (node.name.value === "__schema" || node.name.value === "__type")) stop("Introspection désactivée.", node);
        if (++fields > MAX_FIELDS) stop("Requête trop volumineuse.", node);
        if (node.kind === Kind.FIELD && ++depth > MAX_DEPTH) stop("Requête trop imbriquée.", node);
      },
      leave() {
        depth--;
      },
    },
  };
}

const yoga = createYoga<object, Ctx>({
  schema: createSchema<Ctx>({ typeDefs, resolvers: resolvers as never }),
  graphqlEndpoint: "/api/graphql",
  logging: "warn",
  graphiql: !PROD,
  batching: false,
  cors: false, // aucune autre origine ne doit pouvoir lire l'API avec la session de l'utilisateur
  fetchAPI: { Response },
  plugins: [{ onValidate: ({ addValidationRule }: { addValidationRule: (rule: unknown) => void }) => addValidationRule(costLimit) }],
  context: async ({ request }) => ({
    user: await userFromToken(tokenFromCookieHeader(request.headers.get("cookie"))),
    cache: new Map(),
  }),
});

const deny = (status: number, message: string) => Response.json({ errors: [{ message }] }, { status });

const handle = async (request: Request) => {
  // Toute requête venue d'une autre origine est refusée, lecture comprise (GET, flux temps réel).
  if (!sameOrigin(request)) return deny(403, "Origine refusée.");
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (request.method === "POST") {
    // corps lu avec un compteur d'octets : la limite tient même sans Content-Length (envoi par morceaux)
    const body = await readBody(request, MAX_BODY);
    if (body == null) return deny(413, "Requête refusée (trop volumineuse ou illisible).");
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    headers.delete("transfer-encoding");
    return yoga.handleRequest(new Request(request.url, { method: "POST", headers, body }), {});
  }
  return yoga.handleRequest(request, {});
};

export { handle as GET, handle as POST, handle as OPTIONS };
