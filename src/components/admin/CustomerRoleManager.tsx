import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Loader2, ShieldCheck, Crown, Star, UserCog } from "lucide-react";
import {
  adminListRoles,
  adminSetRole,
  adminListSupporterBadges,
  adminSetSupporterBadge,
} from "@/lib/admin.functions";
import { fetchMyRole } from "@/lib/roles";
import { ROLE_LABEL, ROLE_DESC, type Role } from "@/lib/permissions";
import { useStepUpMfa } from "@/components/StepUpMfaDialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Controle de cargo (user_roles) e selos (creator/apoiador) de um cliente,
 * direto na ficha. Só aparece para Admin — a troca de cargo é destrutiva e o
 * servidor exige 2FA fresco (adminSetRole → assertFreshMfa), tratado aqui pelo
 * step-up. Dar/tirar selo exige apenas Admin.
 */
const ROLE_OPTIONS: Role[] = ["user", "moderator", "support", "admin"];

export function CustomerRoleManager({ userId }: { userId: string }) {
  const listRolesFn = useServerFn(adminListRoles);
  const setRoleFn = useServerFn(adminSetRole);
  const listBadgesFn = useServerFn(adminListSupporterBadges);
  const setBadgeFn = useServerFn(adminSetSupporterBadge);
  const { runWithStepUp, dialog } = useStepUpMfa();

  const [viewerAdmin, setViewerAdmin] = useState<boolean | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [badges, setBadges] = useState<{ creator: boolean; apoiador: boolean }>({ creator: false, apoiador: false });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const reqId = useRef(0);

  useEffect(() => {
    const req = ++reqId.current;
    let alive = true;
    setLoading(true);
    (async () => {
      const r = await fetchMyRole();
      if (!alive || req !== reqId.current) return;
      const admin = r === "admin";
      setViewerAdmin(admin);
      if (!admin) {
        setLoading(false);
        return;
      }
      try {
        const [roles, bdgs]: any = await Promise.all([listRolesFn(), listBadgesFn()]);
        if (!alive || req !== reqId.current) return;
        const mine = (roles ?? []).filter((x: any) => x.user_id === userId).map((x: any) => String(x.role));
        const resolved: Role = mine.includes("admin")
          ? "admin"
          : mine.includes("support")
            ? "support"
            : mine.includes("moderator")
              ? "moderator"
              : "user";
        setRole(resolved);
        const mineB = (bdgs ?? [])
          .filter((x: any) => x.user_id === userId)
          .map((x: any) => String(x.plan || "").toLowerCase());
        setBadges({
          creator: mineB.some((p: string) => p.includes("creator")),
          apoiador: mineB.some((p: string) => p.includes("apoiador")),
        });
      } catch {
        /* mantém o que tiver; os botões ainda funcionam */
      } finally {
        if (alive && req === reqId.current) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [userId]);

  if (viewerAdmin === false) return null; // só Admin gerencia cargo
  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/40 p-3 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando cargo…
      </div>
    );
  }

  async function changeRole(next: Role) {
    if (next === role || busy) return;
    if (!confirm(`Mudar o cargo deste cliente para "${ROLE_LABEL[next]}"?${next === "admin" ? "\n\nAdmin tem acesso TOTAL (financeiro, equipe e sistema)." : ""}`)) return;
    setBusy("role");
    try {
      await runWithStepUp(() => setRoleFn({ data: { userId, role: next } }));
      setRole(next);
      toast.success(`Cargo alterado para ${ROLE_LABEL[next]}.`);
    } catch (e: any) {
      toast.error(e?.message ?? "Não foi possível alterar o cargo.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleBadge(kind: "creator" | "apoiador") {
    if (busy) return;
    const has = badges[kind];
    setBusy(kind);
    try {
      await setBadgeFn({ data: { userId, kind, action: has ? "revoke" : "grant" } });
      setBadges((b) => ({ ...b, [kind]: !has }));
      toast.success(has ? "Selo removido." : "Selo concedido.");
    } catch (e: any) {
      toast.error(e?.message ?? "Não foi possível alterar o selo.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-primary/25 bg-primary/5 p-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
        <UserCog className="h-4 w-4" /> Cargo & permissões
      </div>

      <div>
        <p className="mb-1.5 text-[11px] text-muted-foreground">
          Cargo atual: <span className="font-semibold text-foreground">{role ? ROLE_LABEL[role] : "—"}</span>
        </p>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {ROLE_OPTIONS.map((opt) => {
            const on = role === opt;
            return (
              <button
                key={opt}
                type="button"
                disabled={!!busy}
                onClick={() => void changeRole(opt)}
                title={ROLE_DESC[opt]}
                className={cn(
                  "rounded-lg border px-2 py-2 text-left text-[11px] font-semibold transition disabled:opacity-50",
                  on
                    ? "border-primary bg-primary/15 text-primary shadow-sm"
                    : "border-border/60 bg-card/50 text-muted-foreground hover:border-primary/40 hover:text-foreground",
                )}
              >
                <span className="flex items-center gap-1">
                  {busy === "role" && on ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  {ROLE_LABEL[opt]}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[10px] text-muted-foreground">
          Trocar cargo pede confirmação com 2FA. Tudo fica na auditoria da equipe.
        </p>
      </div>

      <div>
        <p className="mb-1.5 text-[11px] text-muted-foreground">Selos</p>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void toggleBadge("creator")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-50",
              badges.creator
                ? "border-violet/50 bg-violet/15 text-violet-foreground"
                : "border-border/60 bg-card/50 text-muted-foreground hover:border-violet/40 hover:text-foreground",
            )}
          >
            {busy === "creator" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Crown className="h-3.5 w-3.5" />}
            Creator {badges.creator ? "✓" : ""}
          </button>
          <button
            type="button"
            disabled={!!busy}
            onClick={() => void toggleBadge("apoiador")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-50",
              badges.apoiador
                ? "border-amber-500/50 bg-amber-500/15 text-amber-500"
                : "border-border/60 bg-card/50 text-muted-foreground hover:border-amber-500/40 hover:text-foreground",
            )}
          >
            {busy === "apoiador" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Star className="h-3.5 w-3.5" />}
            Apoiador {badges.apoiador ? "✓" : ""}
          </button>
        </div>
      </div>

      {dialog}
    </div>
  );
}
