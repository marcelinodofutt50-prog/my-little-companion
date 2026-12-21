import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { adminFindUsers } from "@/lib/admin.functions";
import { AdminCustomer360 } from "@/components/AdminCustomer360";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { supportErrorMessage } from "@/lib/support-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Search, Loader2, Users } from "lucide-react";

/**
 * Busca de cliente + ficha completa (comprovantes, licenças, registros) para a
 * equipe, dentro da Central. A busca (adminFindUsers) e a ficha (adminCustomer360)
 * são assertStaff, então todo staff — inclusive Suporte — consegue usar.
 */
export function StaffCustomerLookup() {
  const findUsers = useServerFn(adminFindUsers);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<any[]>([]);
  const [touched, setTouched] = useState(false);
  const [selected, setSelected] = useState<{ userId: string; label: string } | null>(null);

  const run = async () => {
    const q = query.trim();
    if (q.length < 2) {
      toast.error("Digite ao menos 2 letras para buscar.");
      return;
    }
    setBusy(true);
    setTouched(true);
    try {
      const res: any = await findUsers({ data: { query: q } });
      setRows(Array.isArray(res) ? res : (res?.users ?? []));
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível buscar o cliente."));
      setRows([]);
    } finally {
      setBusy(false);
    }
  };

  if (selected) {
    return (
      <div className="space-y-3">
        <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
          <ArrowLeft className="mr-1 h-4 w-4" /> Voltar à busca
        </Button>
        <p className="text-sm text-muted-foreground">
          Ficha de <span className="font-semibold text-foreground">{selected.label}</span>
        </p>
        <ErrorBoundary name="LookupCustomer360">
          <AdminCustomer360 userId={selected.userId} onClose={() => setSelected(null)} />
        </ErrorBoundary>
      </div>
    );
  }

  return (
    <div>
      <div className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void run()}
          placeholder="E-mail, nome ou login do BTmob"
        />
        <Button onClick={() => void run()} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        </Button>
      </div>
      <div className="mt-3 space-y-1">
        {!touched && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Users className="h-4 w-4" /> Busque um cliente para abrir a ficha completa dele.
          </p>
        )}
        {touched && !busy && rows.length === 0 && (
          <p className="text-xs text-muted-foreground">Nenhum cliente encontrado.</p>
        )}
        {rows.map((u) => {
          const label = u.email || u.display_name || u.full_name || u.id;
          return (
            <button
              key={u.id}
              onClick={() => setSelected({ userId: u.id, label })}
              className="flex w-full items-center justify-between rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-accent"
            >
              <span className="min-w-0 truncate">
                <span className="font-medium text-foreground">{u.display_name || u.full_name || label}</span>
                {u.email && <span className="text-muted-foreground"> · {u.email}</span>}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">Abrir ficha</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
