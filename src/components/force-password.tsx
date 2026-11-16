"use client";
import { useState } from "react";
import { KeyRound, LogOut } from "lucide-react";
import { gql } from "@/lib/client";

/** Affiché à la place de l'application tant que le mot de passe provisoire n'a pas été remplacé. */
export function ForcePassword({ name }: { name: string }) {
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (pw.next !== pw.confirm) return setError("Les deux nouveaux mots de passe ne sont pas identiques.");
    setBusy(true);
    try {
      await gql(`mutation($c: String!, $n: String!) { changePassword(current: $c, next: $n) }`, { c: pw.current, n: pw.next });
      window.location.href = "/login";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  };
  return (
    <div className="grid min-h-dvh place-items-center p-4">
      <form onSubmit={submit} className="card w-full max-w-md space-y-4 p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <span className="fill-crimson grid size-12 place-items-center rounded-2xl"><KeyRound className="size-6" /></span>
          <div>
            <p className="eyebrow">Première connexion</p>
            <h1 className="text-2xl font-bold text-cream">Choisissez votre mot de passe</h1>
          </div>
        </div>
        <p className="text-sm text-mute">Bonjour {name}. Le mot de passe que l&apos;on vous a donné est provisoire : remplacez-le par un mot de passe connu de vous seul pour continuer.</p>
        <div><label className="label" htmlFor="fp-c">Mot de passe provisoire</label><input id="fp-c" type="password" className="input" required autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></div>
        <div><label className="label" htmlFor="fp-n">Nouveau mot de passe (8 caractères minimum)</label><input id="fp-n" type="password" className="input" required minLength={8} autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></div>
        <div><label className="label" htmlFor="fp-n2">Confirmation</label><input id="fp-n2" type="password" className="input" required minLength={8} autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></div>
        {error && <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>}
        <button className="btn-primary w-full !min-h-12" disabled={busy}>Enregistrer et me reconnecter</button>
        <button type="button" className="btn-ghost w-full" onClick={logout}><LogOut className="size-4" /> Se déconnecter</button>
      </form>
    </div>
  );
}
