import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

// Compatibility with db/manual_sales.sql until managed types include this table.
// This only describes the schema; it grants no access and creates no entitlements.
type ManualSaleRow = {
  id: string;
  user_id: string;
  amount: number;
  label: string;
  source: string;
  note: string | null;
  created_by: string | null;
  created_at: string;
};

type ManualSalesDatabase = Omit<Database, "public"> & {
  public: Omit<Database["public"], "Tables"> & {
    Tables: Database["public"]["Tables"] & {
      manual_sales: {
        Row: ManualSaleRow;
        Insert: Pick<ManualSaleRow, "user_id" | "amount" | "label"> &
          Partial<Omit<ManualSaleRow, "user_id" | "amount" | "label">>;
        Update: Partial<ManualSaleRow>;
        Relationships: [];
      };
    };
  };
};

export function manualSalesClient(client: SupabaseClient<Database>) {
  return client as unknown as SupabaseClient<ManualSalesDatabase>;
}