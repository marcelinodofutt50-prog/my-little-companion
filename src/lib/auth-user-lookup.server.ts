/**
 * Resolve o id do usuário de auth a partir do e-mail.
 *
 * Usa a tabela `profiles` (profiles.id = auth.users.id, relação 1:1 garantida
 * por trigger no cadastro), que é confiável independentemente do tamanho da
 * base. Isto conserta o bug em que `admin.listUsers({page:1, perPage:200})` não
 * encontrava contas novas depois que a base passou de 200 usuários.
 *
 * Fallback: pagina `admin.listUsers` caso o profile ainda não exista no
 * momento da consulta.
 */
export async function resolveAuthUserIdByEmail(rawEmail: string): Promise<string | null> {
  const email = rawEmail.trim().toLowerCase();
  if (!email.includes("@")) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

  const { data: prof } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .ilike("email", email)
    .limit(1)
    .maybeSingle();
  if (prof?.id) return prof.id as string;

  for (let page = 1; page <= 15; page++) {
    const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) break;
    const u = data.users.find((x: any) => (x.email ?? "").toLowerCase() === email);
    if (u) return u.id;
    if (data.users.length < 200) break;
  }
  return null;
}
