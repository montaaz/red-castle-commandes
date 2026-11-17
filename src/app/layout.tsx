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
  applicationName: "Red Castle",
  icons: { icon: [{ url: "/icons/favicon.png", type: "image/png" }, { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }], apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }] },
  appleWebApp: { capable: true, title: "Red Castle", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false, date: false, address: false, email: false },
};

// Certains navigateurs (Brave sur iPhone : portefeuille crypto intégré) injectent leur propre script, qui plante
// sur les pages en HTTP. Ce n'est pas une erreur de l'application : on l'écarte avant qu'elle ne remonte.
// Installation : enregistre le service worker (production uniquement, pour ne pas gêner le développement).
const REGISTER_SW = process.env.NODE_ENV === "production" ? `if("serviceWorker" in navigator)addEventListener("load",function(){navigator.serviceWorker.register("/sw.js").catch(function(){})});` : "";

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
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT + ";" + IGNORE_INJECTED_ERRORS + REGISTER_SW }} />
      </head>
      <body className="min-h-dvh" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
