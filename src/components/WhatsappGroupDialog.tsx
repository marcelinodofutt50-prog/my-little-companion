import { useEffect, useRef, useState } from "react";
import { Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { SHADOW_WHATSAPP_GROUP_URL } from "@/lib/shadow-links";

/** Logo oficial do WhatsApp (glifo single-color, herda a cor via currentColor). */
function WhatsAppGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.71.306 1.263.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.885-9.885 9.885M20.52 3.449C18.24 1.245 15.24 0 12.045 0 5.463 0 .104 5.359.101 11.892c0 2.096.549 4.142 1.595 5.945L0 24l6.335-1.652a11.882 11.882 0 005.723 1.459h.005c6.585 0 11.946-5.359 11.949-11.893a11.821 11.821 0 00-3.495-8.464" />
    </svg>
  );
}

/** Link oficial do grupo (centralizado em shadow-links). Suba a VERSION para re-anunciar. */
const WHATSAPP_URL = SHADOW_WHATSAPP_GROUP_URL;
/** Suba a versão pra re-anunciar o grupo pra todo mundo de novo. */
const VERSION = "v1";

/**
 * Comunicado de entrada no painel: convida pro grupo de WhatsApp da Shadow.
 * Aparece uma vez por pessoa (lembrado no localStorage por usuário + versão).
 * Só abre depois que o aviso de segurança já foi visto, pra não empilhar dois
 * modais no primeiro acesso.
 */
export function WhatsappGroupDialog() {
  const [open, setOpen] = useState(false);
  const checked = useRef(false);
  const dismissKey = useRef<string | null>(null);

  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    supabase.auth.getUser().then(async ({ data }) => {
      const uid = data.user?.id;
      if (!uid) return;
      // O comunicado é só para clientes. Staff (admin/moderador/suporte) não vê.
      try {
        const { data: staff } = await supabase.rpc("is_staff", { _user_id: uid });
        if (staff) return;
      } catch { /* se a checagem falhar, trata como cliente */ }
      const key = `sd_wa_group_${VERSION}_${uid}`;
      dismissKey.current = key;
      const alreadyDismissed = localStorage.getItem(key) === "1";
      const securitySeen = localStorage.getItem(`sd_sec_ack_${uid}`) === "1";
      // Espera o aviso de segurança do primeiro acesso; aí mostra na vez seguinte.
      if (alreadyDismissed || !securitySeen) return;
      setTimeout(() => setOpen(true), 700);
    }).catch(() => {});
  }, []);

  const dismiss = () => {
    if (dismissKey.current) {
      try { localStorage.setItem(dismissKey.current, "1"); } catch { /* opcional */ }
    }
    setOpen(false);
  };

  const join = () => {
    try { window.open(WHATSAPP_URL, "_blank", "noopener,noreferrer"); } catch { /* bloqueado */ }
    dismiss();
  };

  // Mesma proteção do SecurityWelcomeDialog: evita o body travado em
  // pointer-events:none se o Radix desmontar com o modal aberto.
  useEffect(() => {
    if (open) return;
    document.body.style.pointerEvents = "";
  }, [open]);
  useEffect(() => () => { document.body.style.pointerEvents = ""; }, []);

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) dismiss(); }}>
      <DialogContent className="max-w-md overflow-hidden border-emerald-500/30 p-0 text-center">
        {/* Faixa superior com o brilho da marca */}
        <div className="relative px-6 pb-2 pt-8">
          <div className="pointer-events-none absolute left-1/2 top-0 h-28 w-28 -translate-x-1/2 rounded-full bg-emerald-500/25 blur-3xl" />
          <div className="relative mx-auto flex h-[72px] w-[72px] items-center justify-center rounded-full bg-gradient-to-b from-[#2bdd6f] to-[#17a44c] shadow-[0_10px_34px_-8px_rgba(37,211,102,0.75)] ring-4 ring-emerald-500/15">
            <WhatsAppGlyph className="h-9 w-9 text-white drop-shadow-sm" />
          </div>
        </div>

        <div className="flex flex-col items-center gap-3.5 px-7 pb-7">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-emerald-300">
            <Megaphone className="h-3 w-3" /> Comunicado oficial
          </span>

          <h2 className="font-display text-[1.65rem] font-bold leading-tight tracking-tight">
            Grupo oficial da Shadow<br className="hidden sm:block" /> no WhatsApp
          </h2>

          <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
            Comunidade de <strong className="text-foreground">networking</strong>, focada em notícias e
            <strong className="text-foreground"> aberta ao público</strong>. Aqui a gente ajuda quem está
            começando a trampar — troca ideia, tira dúvidas e cresce junto.
          </p>

          <div className="mt-2 flex w-full flex-col gap-2.5">
            <Button
              onClick={join}
              size="lg"
              className="w-full gap-2.5 bg-gradient-to-b from-[#2bdd6f] to-[#17a44c] text-[15px] font-semibold text-white shadow-[0_8px_24px_-10px_rgba(37,211,102,0.9)] transition hover:brightness-110"
            >
              <WhatsAppGlyph className="h-[18px] w-[18px]" /> Entrar no grupo
            </Button>
            <button
              type="button"
              onClick={dismiss}
              className="mx-auto text-xs font-medium text-muted-foreground transition hover:text-foreground"
            >
              Agora não
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
