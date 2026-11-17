import type { MetadataRoute } from "next";

/** Rend l'application installable (iPhone, Android, PC) avec le logo Red Castle. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Red Castle — Commandes",
    short_name: "Red Castle",
    description: "Commandes des points de vente vers la Cuisine Centrale, en temps réel.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    lang: "fr",
    background_color: "#ffffff",
    theme_color: "#18130f",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
