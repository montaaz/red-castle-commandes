"use client";
import { useCallback, useState } from "react";
import { Castle, KeyRound, ScanFace, ArrowRight, Store, ChefHat, Truck } from "lucide-react";
import { FaceCapture } from "@/components/face-capture";
import { Spinner, ThemeToggle, PasswordInput } from "@/components/ui";

export function LoginForm() {
  const [mode, setMode] = useState<"password" | "face">("password");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [welcome, setWelcome] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "Connexion impossible.");
      window.location.href = "/";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const onFace = useCallback(async (descriptor: number[]) => {
    setError(null);
    try {
      const res = await fetch("/api/auth/face", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ descriptor }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || "Visage non reconnu.");
        return false;
      }
      setWelcome(json.name);
      setTimeout(() => (window.location.href = "/"), 700);
      return true;
    } catch {
      setError("Le serveur ne répond pas.");
      return false;
    }
  }, []);

  return (
    <div className="grid grid-cols-1 min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      {/* panneau de marque */}
      <section className="relative hidden overflow-hidden border-r border-gold-500/20 lg:flex lg:flex-col lg:justify-between lg:p-14">
        <div className="absolute inset-0 bg-[radial-gradient(900px_600px_at_20%_10%,rgb(200_16_46/0.35),transparent_60%),radial-gradient(700px_500px_at_90%_100%,rgb(184_148_74/0.18),transparent_60%)]" />
        <div className="absolute inset-0 opacity-[0.07] [background-image:repeating-linear-gradient(45deg,#d1b06c_0_1px,transparent_1px_22px)]" />
        <div className="relative flex items-center gap-4">
          <span className="grid size-14 place-items-center rounded-2xl border border-gold-400/60 fill-crimson-deep shadow-[0_12px_40px_-8px_rgb(200_16_46/0.8)]">
            <Castle className="size-8 text-onbrand-gold" />
          </span>
          <span className="eyebrow">Maison Red Castle</span>
        </div>
        <div className="relative">
          <h1 className="font-display text-7xl leading-[0.95] font-bold tracking-tight text-cream">
            Red
            <br />
            <span className="text-gold-shine">Castle</span>
          </h1>
          <div className="gold-rule my-8 max-w-sm" />
          <p className="max-w-md text-lg leading-relaxed text-cream/90">
            Des points de vente à la Cuisine Centrale : chaque commande suivie, validée et livrée — en temps réel.
          </p>
          <ul className="mt-10 space-y-4 text-sm text-cream/80">
            {[
              [Store, "L'Aouina & Menzah 5 commandent par département"],
              [ChefHat, "La Cuisine Centrale accepte et prépare"],
              [Truck, "Bon de livraison, réception, traçabilité complète"],
            ].map(([Icon, text], i) => {
              const I = Icon as typeof Store;
              return (
                <li key={i} className="flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-lg border border-gold-500/30 bg-white/4">
                    <I className="size-4 text-gold-300" />
                  </span>
                  {text as string}
                </li>
              );
            })}
          </ul>
        </div>
        <p className="relative text-xs text-mute">© Red Castle · Système interne de commandes</p>
      </section>

      {/* connexion */}
      <section className="relative flex items-center justify-center px-5 py-10">
        <div className="absolute top-4 right-4"><ThemeToggle /></div>
        <div className="card animate-rise w-full max-w-md p-6 sm:p-8">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="grid size-12 place-items-center rounded-xl border border-gold-400/50 fill-crimson-deep">
              <Castle className="size-6 text-onbrand-gold" />
            </span>
            <span className="font-display text-3xl font-bold tracking-wide">RED CASTLE</span>
          </div>
          <p className="eyebrow mb-2">Espace équipe</p>
          <h2 className="h-display mb-6">Bienvenue</h2>

          <div className="mb-6 grid grid-cols-2 gap-1 seg rounded-full p-1" role="tablist" aria-label="Méthode de connexion">
            {(
              [
                ["password", "Identifiant", KeyRound],
                ["face", "Face ID", ScanFace],
              ] as const
            ).map(([m, label, Icon]) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => {
                  setMode(m);
                  setError(null);
                }}
                className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full text-sm font-semibold transition ${
                  mode === m ? "seg-active" : "text-mute hover:text-cream"
                }`}
              >
                <Icon className="size-4" /> {label}
              </button>
            ))}
          </div>

          <div>
            {mode === "password" ? (
              <form onSubmit={submit} className="space-y-4" suppressHydrationWarning>
                <div>
                  <label htmlFor="u" className="label">Identifiant</label>
                  <input id="u" suppressHydrationWarning className="input" autoComplete="username" autoCapitalize="none" autoFocus required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="ex. froid.aouina" />
                </div>
                <div>
                  <label htmlFor="p" className="label">Mot de passe</label>
                  <PasswordInput id="p" suppressHydrationWarning autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
                </div>
                {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
                <button className="btn-primary w-full !min-h-12" disabled={busy}>
                  {busy ? <Spinner className="!text-onbrand" /> : <>Se connecter <ArrowRight className="size-4" /></>}
                </button>
              </form>
            ) : welcome ? (
              <div className="py-10 text-center">
                <ScanFace className="mx-auto size-14 text-emerald-400" />
                <p className="mt-4 font-display text-3xl font-semibold">Bonjour, {welcome}</p>
                <p className="mt-1 text-sm text-mute">Ouverture de votre espace…</p>
              </div>
            ) : (
              <div>
                <FaceCapture onDescriptor={onFace} />
                {error && <p role="alert" className="mt-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-center text-sm text-rose-200">{error}</p>}
                <p className="mt-4 text-center text-xs text-mute">
                  Face ID s&apos;active depuis <b className="text-cream/80">Profil &amp; Face ID</b> après une première connexion par mot de passe.
                </p>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
