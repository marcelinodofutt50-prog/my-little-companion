import { lazy, Suspense, useEffect, useState } from "react";
import { Loader2, Headset, ChevronDown, MessageSquare, Users, BarChart3, Download, ScrollText, Tag } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";

const AdminSupportPanel = lazy(() => import("@/components/support/AdminSupportPanel").then((m) => ({ default: m.AdminSupportPanel })));
const AdminApkPanel = lazy(() => import("@/components/AdminApkPanel").then((m) => ({ default: m.AdminApkPanel })));
const SupportStatsPanel = lazy(() => import("@/components/support/SupportStatsPanel").then((m) => ({ default: m.SupportStatsPanel })));
const SupportStaffMetrics = lazy(() => import("@/components/support/SupportStaffMetrics").then((m) => ({ default: m.SupportStaffMetrics })));
const PlanPricingPanel = lazy(() => import("@/components/support/PlanPricingPanel").then((m) => ({ default: m.PlanPricingPanel })));
const AdminPurchaseEvidence = lazy(() => import("@/components/admin/AdminPurchaseEvidence").then((m) => ({ default: m.AdminPurchaseEvidence })));
const StaffCustomerLookup = lazy(() => import("@/components/staff/StaffCustomerLookup").then((m) => ({ default: m.StaffCustomerLookup })));

type Tab = "chat" | "clientes" | "stats" | "apk" | "receipts" | "pricing";

/** Central da equipe dentro do painel do cliente: só aparece para admin/suporte/moderação. */
export function StaffDeskCard() {
  const [isStaff, setIsStaff] = useState(false);
  // Já aberta por padrão: o admin/suporte vê a central assim que entra no painel,
  // sem precisar clicar pra expandir.
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<Tab>("chat");
  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: ok } = await supabase.rpc("is_staff", { _user_id: data.user.id });
      setIsStaff(!!ok);
    });
  }, []);
  if (!isStaff) return null;
  const tabs: [Tab, string, typeof Headset][] = [
    ["chat", "Chat", MessageSquare],
    ["clientes", "Clientes", Users],
    ["stats", "Métricas", BarChart3],
    ["apk", "APKs", Download],
    ["receipts", "Comprovantes", ScrollText],
    ["pricing", "Preços", Tag],
  ];
  return (
    <section className="mb-6 overflow-hidden rounded-2xl border border-primary/20 bg-gradient-to-b from-card/75 to-card/40 p-4 shadow-xl shadow-black/30 ring-1 ring-white/5">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between gap-3 text-left">
        <span className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/35 to-primary/10 text-primary ring-1 ring-primary/30 shadow-lg shadow-primary/20">
            <Headset className="h-5 w-5" />
          </span>
          <span className="flex flex-col">
            <span className="text-base font-bold leading-tight">Central da equipe</span>
            <span className="text-[11px] text-muted-foreground">Atendimento, clientes e licenças</span>
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-4 flex flex-col gap-4 border-t border-border/30 pt-4 md:flex-row">
          {/* Navegação lateral: no desktop fica de lado (coluna estreita); no mobile
              vira uma faixa horizontal rolável no topo, pra não cortar em celular. */}
          <nav className="flex gap-1 overflow-x-auto rounded-xl border border-border/40 bg-background/30 p-2 md:w-52 md:shrink-0 md:flex-col md:overflow-visible">
            {tabs.map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => setTab(id)}
                className={`group flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2.5 text-xs font-semibold transition-all md:w-full ${tab === id ? "bg-gradient-to-r from-primary to-primary/80 text-primary-foreground shadow-md shadow-primary/30" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}>
                <Icon className={`h-4 w-4 shrink-0 ${tab === id ? "" : "opacity-70 group-hover:opacity-100"}`} />{label}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1 md:border-l md:border-border/30 md:pl-4">
            <Suspense fallback={<div className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</div>}>
              {tab === "chat" && <AdminSupportPanel />}
              {tab === "clientes" && <StaffCustomerLookup />}
              {tab === "stats" && (
                <div className="space-y-4">
                  <SupportStaffMetrics />
                  <SupportStatsPanel />
                </div>
              )}
              {tab === "apk" && <AdminApkPanel />}
              {tab === "receipts" && <AdminPurchaseEvidence />}
              {tab === "pricing" && <PlanPricingPanel />}
            </Suspense>
          </div>
        </div>
      )}
    </section>
  );
}
