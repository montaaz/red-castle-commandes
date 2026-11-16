import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import "./globals.css";
import { THEME_BOOT } from "@/lib/theme-boot";

const body = Manrope({ subsets: ["latin"], weight: ["500", "600", "700", "800"], variable: "--ff-body" });

export const metadata: Metadata = {
  title: "Red Castle — Commandes",
  description: "Commandes des points de vente vers la Cuisine Centrale, en temps réel.",
  // iOS transforme sinon les codes de commande et les dates en liens (téléphone, calendrier),
  // ce qui modifie la page avant que React ne démarre.
  formatDetection: { telephone: false, date: false, address: false, email: false },
};

// Certains navigateurs (Brave sur iPhone : portefeuille crypto intégré) injectent leur propre script, qui plante
// sur les pages en HTTP. Ce n'est pas une erreur de l'application : on l'écarte avant qu'elle ne remonte.
const IGNORE_INJECTED_ERRORS = `window.addEventListener("error",function(e){if(/window\\.ethereum|ethereum\\.selectedAddress/.test(String(e&&e.message))){e.stopImmediatePropagation();e.preventDefault()}},true);`;
export const viewport: Viewport = { themeColor: "#2a211d", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning : navigateurs et gestionnaires de mots de passe ajoutent leurs attributs sur <html>/<body>
    <html lang="fr" data-theme="dark" className={body.variable} suppressHydrationWarning>
      <head>
        {/* L'application a ses propres thèmes clair et sombre : on demande aux « modes nuit » des navigateurs
            (Brave, extension Dark Reader) de ne pas réécrire la page — ils modifiaient les icônes avant le démarrage
            de React (erreur d'hydratation) et dénaturaient les couleurs. */}
        <meta name="darkreader-lock" />
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT + ";" + IGNORE_INJECTED_ERRORS }} />
      </head>
      <body className="min-h-dvh" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
