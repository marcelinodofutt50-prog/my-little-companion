export type PlanCategory = "license" | "server" | "source" | "addon";
export type Plan = {
  slug: string;
  name: string;
  description: string;
  price_brl: number;
  days: number | null;
  category: PlanCategory;
  active: boolean;
  sort_order: number;
};

export function formatBrl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// ============ Version tiers ============
export type VersionTier = "weekly" | "monthly_457" | "lifetime_46" | "upgrade";

export type TierFeatures = {
  version: string;
  bypass_play_protect: boolean;
  free_updates: boolean;
  priority_support: boolean;
  full_features: boolean;
};

export function tierFromPlanSlug(slug: string | null | undefined): VersionTier {
  if (!slug) return "monthly_457";
  const s = slug.toLowerCase();
  if (s.includes("lifetime") || s.includes("vitalicio") || s.includes("cloak") || s.includes("bypass") || s.includes("kraken-lifetime")) return "lifetime_46";
  if (s.includes("7d") || s.includes("week") || s === "trial") return "weekly";
  return "monthly_457";
}

export function getTierFeatures(tier: VersionTier): TierFeatures {
  switch (tier) {
    case "lifetime_46":
      return { version: "Shadow 4.6+", bypass_play_protect: true, free_updates: true, priority_support: true, full_features: true };
    case "monthly_457":
      return { version: "Shadow 4.5.7", bypass_play_protect: true, free_updates: false, priority_support: false, full_features: true };
    case "weekly":
      return { version: "Shadow 4.5.5", bypass_play_protect: false, free_updates: false, priority_support: false, full_features: false };
    case "upgrade":
      return { version: "Upgrade v4.6", bypass_play_protect: true, free_updates: true, priority_support: true, full_features: true };
  }
}

export function tierLabel(tier: VersionTier): string {
  return tier === "lifetime_46" ? "VITALÍCIO · 4.6" : tier === "monthly_457" ? "MENSAL · 4.5.7" : tier === "upgrade" ? "UPGRADE · 4.6" : "SEMANAL · 4.5.5";
}

export function tierAccent(tier: VersionTier): "neon" | "cyan" | "violet" {
  return tier === "lifetime_46" ? "violet" : tier === "monthly_457" ? "neon" : tier === "upgrade" ? "violet" : "cyan";
}

export function serverFeeFor(isLegacy: boolean, override?: number | null): number {
  if (override && override > 0) return Number(override);
  // User specified: Servidor para mensal custa 450, vitalicio no dia 20
  if (isLegacy) return 250;
  return 450;
}

// Posição relativa de cada tier (quanto maior, mais versões libera). Espelha o
// mesmo ranqueamento usado no servidor (updates.functions.ts) para o painel
// poder filtrar os updates publicados pelo tier da licença, no cliente.
export const tierRank: Record<VersionTier, number> = { weekly: 0, monthly_457: 1, lifetime_46: 2, upgrade: 2 };

// Downloads catalog filtered by tier
export type DownloadFile = { label: string; url: string; latest?: boolean; note?: string };
export function downloadsForTier(tier: VersionTier): DownloadFile[] {
  const shadow455 = { label: "Shadow 4.5.5", url: "https://www.mediafire.com/file/2gliqqrenn1x6ul/shadow+4.5.7.rar/file", note: "básico" };
  const shadow457 = { label: "Shadow 4.5.7", url: "https://www.mediafire.com/file/2gliqqrenn1x6ul/shadow+4.5.7.rar/file" };
  const shadow46 = { label: "Shadow 4.6 (latest)", url: "https://www.mediafire.com/file/7lrde75obvokj1u/shadow+4.6.rar/file", latest: true };
  if (tier === "lifetime_46") return [shadow46, shadow457];
  if (tier === "monthly_457") return [shadow457];
  return [shadow455];
}
