import { createServerFn } from '@tanstack/react-start';
import { z } from 'zod';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';

/**
 * Acesso ao painel da Gangstar (/painel). Só quem tem linha em gangstar_access
 * entra. A escrita é feita pelo admin; a leitura, pelo próprio cliente.
 */

/** Fail closed: access to the banking-monitoring/bypass product is unavailable. */
export const myGangstarAccess = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .handler(async () => ({ hasAccess: false }));

/** Admin libera ou remove o acesso Gangstar de um cliente. */
export const adminSetGangstarAccess = createServerFn({ method: 'POST' })
  .middleware([requireSupabaseAuth])
  .inputValidator((v: unknown) => z.object({ userId: z.string().uuid(), enabled: z.boolean(), note: z.string().trim().max(200).optional() }).parse(v))
  .handler(async ({ context }): Promise<{ ok: boolean; enabled: boolean }> => {
    const { assertStaff } = await import('@/lib/admin-helpers.server');
    await assertStaff(context);
    throw new Error('Este recurso está indisponível.');
  });

/** Staff consulta se um cliente tem acesso (para a ficha / menu de ações). */
export const adminGetGangstarAccess = createServerFn({ method: 'GET' })
  .middleware([requireSupabaseAuth])
  .inputValidator((v: unknown) => z.object({ userId: z.string().uuid() }).parse(v))
  .handler(async ({ context }) => {
    const { assertStaff } = await import('@/lib/admin-helpers.server');
    await assertStaff(context);
    return { hasAccess: false };
  });
