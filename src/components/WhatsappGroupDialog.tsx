import { useEffect, useRef, useState } from "react";
import { Megaphone, MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";

/** Link oficial do grupo. Trocou o grupo? Atualize aqui e suba a VERSION. */
const WHATSAPP_URL = "https://chat.whatsapp.com/GqnZYiBJKfZCmUtcIq5rfK";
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
    supabase.auth.getUser().then(({ data }) => {
      const uid = data.user?.id;
      if (!uid) return;
      const key = `sd_wa_group_${VERSION}_${uid}`;
      dismissKey.current = key;
      const alreadyDismissed = localStorage.getItem(key) === "1";
      const securitySeen = localStorage.getItem(`sd_sec_ack_${uid}`) === "1";
      // Espera o aviso de segurança do primeiro acesso; aí mostra na vez seguinte.
      if (alreadyDismissed || !securitySeen) return;
      const t = setTimeout(() => setOpen(true), 700);
      return () => clearTimeout(t);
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
      <DialogContent className="max-w-md border-emerald-500/40 text-center">
        <div className="flex flex-col items-center gap-4 py-2">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-500/50 bg-emerald-500/10 shadow-[0_0_30px_-8px] shadow-emerald-500/50">
            <MessageCircle className="h-8 w-8 text-emerald-400" />
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
            <Megaphone className="h-3 w-3" /> Comunicado oficial
          </span>

          <h2 className="font-display text-2xl font-bold leading-tight">
            Entre no grupo do WhatsApp da Shadow!
          </h2>

          <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">
            Grupo de <strong className="text-foreground">networking</strong>, focado em notícias e
            <strong className="text-foreground"> aberto ao público</strong>. A ideia é ajudar todo mundo que
            está começando a trampar — trocar ideia, tirar dúvidas e crescer junto. Chega mais! 🚀
          </p>

          <div className="mt-1 flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
            <Button
              onClick={join}
              className="w-full bg-emerald-600 font-semibold text-white hover:bg-emerald-600/90 sm:w-auto"
            >
              <Send className="mr-2 h-4 w-4" /> Entrar no grupo do WhatsApp
            </Button>
            <Button variant="outline" onClick={dismiss} className="w-full sm:w-auto">
              OK
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
