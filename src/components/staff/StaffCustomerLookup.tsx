import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { adminFindUsers, adminListUsers } from "@/lib/admin.functions";
import { AdminCustomer360 } from "@/components/AdminCustomer360";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { supportErrorMessage } from "@/lib/support-error";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, Search, Loader2, Users, X } from "lucide-react";

/**
 * Gestão de clientes da Central: ao abrir já lista os clientes mais recentes
 * (sem precisar buscar), com busca por e-mail/nome/login do BTmob por cima.
 * Clicar abre a ficha completa (AdminCustomer360), onde o Admin também controla
 * cargo e selos. Busca e ficha são assertStaff, então todo staff usa; o controle
 * de cargo dentro da ficha só aparece para Admin.
 */
function CustomerRow({ u, onOpen }: { u: any; onOpen: () => void }) {
  const label = u.email || u.display_name || u.full_name || u.id;
  return (
    <button
      onClick={onOpen}
      className="flex w-full items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-left text-sm transition hover:border-primary/40 hover:bg-accent"
    >
      <span className="min-w-0 truncate">
        <span className="font-medium text-foreground">{u.display_name || u.full_name || label}</span>
        {u.email && u.email !== (u.display_name || u.full_name) && (
          <span className="text-muted-foreground"> · {u.email}</span>
        )}
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">Abrir ficha</span>
    </button>
  );
}

export function StaffCustomerLookup() {
  const findUsers = useServerFn(adminFindUsers);
  const listUsers = useServerFn(adminListUsers);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<any[]>([]);
  const [searched, setSearched] = useState(false);
  const [selected, setSelected] = useState<{ userId: string; label: string } | null>(null);

  // Lista padrão: clientes mais recentes, carregada ao abrir a aba.
  const [recent, setRecent] = useState<any[] | null>(null);
  const [recentError, setRecentError] = useState(false);

  const loadRecent = async () => {
    setRecentError(false);
    setRecent(null);
    try {
      const res: any = await listUsers({ data: {} });
      setRecent(Array.isArray(res) ? res : (res?.users ?? []));
    } catch {
      setRecentError(true);
      setRecent([]);
    }
  };

  useEffect(() => {
    void loadRecent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async () => {
    const q = query.trim();
    if (q.length < 2) {
      toast.error("Digite ao menos 2 letras para buscar.");
      return;
    }
    setBusy(true);
    setSearched(true);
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

  const clearSearch = () => {
    setQuery("");
    setSearched(false);
    setRows([]);
  };

  if (selected) {
    return (
      <div className="space-y-3">
        <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
          <ArrowLeft className="mr-1 h-4 w-4" /> Voltar à lista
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

  const showingSearch = searched;
  const list = showingSearch ? rows : (recent ?? []);

  return (
    <div>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void run()}
            placeholder="E-mail, nome ou login do BTmob"
            className="pr-8"
          />
          {query && (
            <button
              type="button"
              onClick={clearSearch}
              aria-label="Limpar busca"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <Button onClick={() => void run()} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
        </Button>
      </div>

      <div className="mt-3 flex items-center justify-between">
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Users className="h-3.5 w-3.5" />
          {showingSearch
            ? `Resultados da busca${busy ? "…" : ` (${rows.length})`}`
            : recent === null
              ? "Carregando clientes…"
              : `Clientes recentes (${recent.length})`}
        </p>
        {showingSearch && (
          <button
            type="button"
            onClick={clearSearch}
            className="text-[11px] font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Ver recentes
          </button>
        )}
      </div>

      <div className="mt-2 space-y-1">
        {!showingSearch && recent === null && (
          <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Carregando lista de clientes…
          </div>
        )}
        {!showingSearch && recentError && (
          <div className="flex flex-wrap items-center gap-2 py-4 text-xs text-muted-foreground">
            Não foi possível carregar a lista.
            <Button size="sm" variant="outline" onClick={() => void loadRecent()}>
              Tentar novamente
            </Button>
          </div>
        )}
        {showingSearch && !busy && rows.length === 0 && (
          <p className="py-4 text-xs text-muted-foreground">Nenhum cliente encontrado para "{query.trim()}".</p>
        )}
        {list.map((u) => (
          <CustomerRow key={u.id} u={u} onOpen={() => setSelected({ userId: u.id, label: u.email || u.display_name || u.full_name || u.id })} />
        ))}
      </div>
    </div>
  );
}
