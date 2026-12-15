import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { adminListReceiptsForUser, adminGetReceiptForUserDownload } from "@/lib/purchase-evidence.functions";
import { Loader2, ExternalLink, Receipt } from "lucide-react";
import { toast } from "sonner";

const SOURCE_LABEL: Record<string, string> = {
  support: "Equipe / suporte",
  customer: "Enviado pelo cliente",
  mercadopago: "Mercado Pago",
};

/**
 * Aba "Comprovantes" da ficha: lista os purchase_evidence do cliente (anexados
 * pela equipe ou vindos do chat). O arquivo abre por link assinado de curta
 * duração via getPurchaseEvidenceDownload (que registra a consulta).
 */
export function CustomerReceipts({ userId }: { userId: string }) {
  const list = useServerFn(adminListReceiptsForUser);
  const download = useServerFn(adminGetReceiptForUserDownload);
  const [rows, setRows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [openingId, setOpeningId] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    list({ data: { userId } })
      .then((r: any) => { if (alive) setRows(r?.rows ?? []); })
      .catch(() => { if (alive) toast.error("Não foi possível carregar os comprovantes."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [userId, list]);

  const open = async (id: string) => {
    setOpeningId(id);
    try {
      const r: any = await download({ data: { userId, id, inline: true } });
      if (r?.url) window.open(r.url, "_blank", "noopener,noreferrer");
      else toast.error("Este comprovante não tem arquivo anexado.");
    } catch (e: any) {
      toast.error(e?.message ?? "Não foi possível abrir o comprovante.");
    } finally {
      setOpeningId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-8 text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        Nenhum comprovante anexado a este cliente ainda.
      </p>
    );
  }

  return (
    <div className="grid gap-2">
      {rows.map((r) => (
        <div key={r.id} className="flex items-center gap-3 rounded-lg border border-border p-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border bg-muted/40 text-muted-foreground">
            <Receipt className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground">
              {r.filename || r.payer_name || "Comprovante"}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {SOURCE_LABEL[r.source] ?? r.source}
              {" · "}
              {new Date(r.created_at).toLocaleString("pt-BR")}
              {r.amount
                ? ` · ${new Intl.NumberFormat("pt-BR", { style: "currency", currency: r.currency || "BRL" }).format(r.amount)}`
                : ""}
            </p>
          </div>
          {r.has_file ? (
            <button
              type="button"
              onClick={() => void open(r.id)}
              disabled={openingId !== null}
              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-muted/50 disabled:opacity-50"
            >
              {openingId === r.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ExternalLink className="h-3.5 w-3.5" />}
              Abrir
            </button>
          ) : (
            <span className="shrink-0 text-[11px] text-muted-foreground">sem arquivo</span>
          )}
        </div>
      ))}
    </div>
  );
}
