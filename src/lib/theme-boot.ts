/** Script exécuté avant l'affichage : applique le thème choisi sans flash (verre sombre par défaut). */
export const THEME_BOOT = `try{document.documentElement.dataset.theme=localStorage.getItem("rc_theme2")==="light"?"light":"dark"}catch(e){document.documentElement.dataset.theme="dark"}`;
