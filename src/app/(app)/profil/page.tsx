"use client";
import { useCallback, useState } from "react";
import { KeyRound, ScanFace, ShieldCheck, Trash2 } from "lucide-react";
import { gql } from "@/lib/client";
import { useApp } from "@/components/app-context";
import { FaceCapture } from "@/components/face-capture";
import { ErrorBox, Modal, PageHeader, Spinner } from "@/components/ui";
import { ROLE_LABEL } from "@/lib/format";

export default function ProfilPage() {
  const { me, toast } = useApp();
  const [hasFace, setHasFace] = useState(me.hasFace);
  const [enrolling, setEnrolling] = useState(false);
  const [facePw, setFacePw] = useState("");
  const [faceReady, setFaceReady] = useState(false); // mot de passe saisi → la caméra peut démarrer
  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const [pwError, setPwError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onFace = useCallback(
    async (descriptor: number[]) => {
      try {
        await gql(`mutation($d: [Float!]!, $p: String!) { enrollFace(descriptor: $d, password: $p) }`, { d: descriptor, p: facePw });
        setHasFace(true);
        toast({ tone: "success", title: "Face ID activé", body: "Vous pouvez maintenant vous connecter avec votre visage sur cet appareil." });
        setTimeout(() => setEnrolling(false), 900);
        return true;
      } catch (e) {
        toast({ tone: "error", title: "Enregistrement impossible", body: (e as Error).message });
        setFaceReady(false);
        setFacePw("");
        return true;
      }
    },
    [toast, facePw],
  );

  const removeFace = async () => {
    try {
      await gql(`mutation($id: Int!) { removeFace(userId: $id) }`, { id: me.id });
      setHasFace(false);
      toast({ tone: "success", title: "Face ID désactivé", body: "Votre empreinte faciale a été supprimée." });
    } catch (e) {
      toast({ tone: "error", title: "Action impossible", body: (e as Error).message });
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    if (pw.next !== pw.confirm) return setPwError("Les deux nouveaux mots de passe ne sont pas identiques.");
    setSaving(true);
    try {
      await gql(`mutation($c: String!, $n: String!) { changePassword(current: $c, next: $n) }`, { c: pw.current, n: pw.next });
      setPw({ current: "", next: "", confirm: "" });
      toast({ tone: "success", title: "Mot de passe modifié", body: "Reconnectez-vous avec le nouveau mot de passe." });
      setTimeout(() => (window.location.href = "/login"), 1400);
    } catch (err) {
      setPwError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader eyebrow="Mon compte" title={me.fullName} />
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card-gold p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-xl border border-gold-400/40 bg-crimson-600/30"><ScanFace className="size-6 text-gold-200" /></span>
            <div>
              <p className="eyebrow">Connexion rapide</p>
              <h2 className="font-display text-2xl font-semibold">Face ID</h2>
            </div>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-cream/80">
            Connectez-vous d&apos;un regard, sans taper de mot de passe. Aucune photo n&apos;est conservée : seule une empreinte numérique de votre visage est enregistrée, et vous pouvez la supprimer à tout moment.
          </p>
          {hasFace ? (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-2 rounded-full border border-emerald-400/40 bg-emerald-400/10 px-3 py-1.5 text-sm font-semibold text-emerald-300"><ShieldCheck className="size-4" /> Activé</span>
              <button className="btn-ghost" onClick={() => { setFacePw(""); setFaceReady(false); setEnrolling(true); }}>Refaire l&apos;enregistrement</button>
              <button className="btn-danger" onClick={removeFace}><Trash2 className="size-4" /> Supprimer</button>
            </div>
          ) : (
            <button className="btn-primary mt-5" onClick={() => { setFacePw(""); setFaceReady(false); setEnrolling(true); }}><ScanFace className="size-4" /> Activer Face ID</button>
          )}
        </section>

        <section className="card p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-12 place-items-center rounded-xl border border-white/10 bg-ink-800"><KeyRound className="size-6 text-gold-300" /></span>
            <div>
              <p className="eyebrow">{ROLE_LABEL[me.role]} · {me.username}</p>
              <h2 className="font-display text-2xl font-semibold">Mot de passe</h2>
            </div>
          </div>
          <form onSubmit={changePassword} className="mt-4 space-y-3">
            <div><label className="label" htmlFor="c">Mot de passe actuel</label><input id="c" type="password" className="input" required autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label className="label" htmlFor="n">Nouveau</label><input id="n" type="password" className="input" required minLength={8} autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></div>
              <div><label className="label" htmlFor="n2">Confirmation</label><input id="n2" type="password" className="input" required minLength={8} autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></div>
            </div>
            {pwError && <ErrorBox message={pwError} />}
            <button className="btn-ghost" disabled={saving}>{saving && <Spinner />} Changer le mot de passe</button>
          </form>
        </section>
      </div>

      <Modal open={enrolling} onClose={() => setEnrolling(false)} title="Enregistrer mon visage" eyebrow="Face ID" size="sm">
        {enrolling && !faceReady && (
          <form onSubmit={(e) => { e.preventDefault(); if (facePw) setFaceReady(true); }} className="space-y-4">
            <p className="text-sm text-mute">Pour enregistrer un visage, confirmez d&apos;abord votre mot de passe.</p>
            <div><label className="label" htmlFor="face-pw">Votre mot de passe</label><input id="face-pw" type="password" className="input" required autoFocus autoComplete="current-password" value={facePw} onChange={(e) => setFacePw(e.target.value)} /></div>
            <button className="btn-primary w-full">Continuer</button>
          </form>
        )}
        {enrolling && faceReady && <FaceCapture onDescriptor={onFace} idleHint="Regardez la caméra, visage bien éclairé" />}
      </Modal>
    </>
  );
}
