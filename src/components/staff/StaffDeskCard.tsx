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
    <section className="mb-6 rounded-2xl border border-primary/30 bg-card/50 p-4">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-semibold"><Headset className="h-4 w-4 text-primary" />Central da equipe</span>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-4 flex flex-col gap-3 md:flex-row">
          {/* Navegação lateral: no desktop fica de lado (coluna estreita); no mobile
              vira uma faixa horizontal rolável no topo, pra não cortar em celular. */}
          <nav className="flex gap-1 overflow-x-auto rounded-lg bg-muted/30 p-1 md:w-44 md:shrink-0 md:flex-col md:overflow-visible">
            {tabs.map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => setTab(id)}
                className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs transition-colors md:w-full ${tab === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted/50"}`}>
                <Icon className="h-3.5 w-3.5 shrink-0" />{label}
              </button>
            ))}
          </nav>
          <div className="min-w-0 flex-1">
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
