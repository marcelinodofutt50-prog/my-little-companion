/**
 * Desconto "à vista no Pix".
 *
 * A loja é só-Pix, então este desconto vale para toda compra dos planos de
 * login de entrada (7 e 30 dias). É aplicado sobre o valor BASE do plano,
 * ANTES de add-ons, cupom e cashback — e a MESMA função é usada no checkout
 * (src/lib/checkout.functions.ts) e na validação de preço do webhook
 * (src/lib/order-integrity.server.ts), senão o pagamento com desconto seria
 * recusado por divergência de valor e a licença não cairia.
 *
 * Módulo puro (sem imports) para poder rodar também no navegador (card de plano).
 */

/** Percentual do desconto à vista no Pix. */
export const PIX_DISCOUNT_PCT = 5;

/**
 * Quais planos recebem o desconto à vista no Pix.
 * Só os logins de entrada (7d e 30d). NÃO vale para:
 * - vitalício (tem a própria oferta de boas-vindas),
 * - renovação de servidor (custo de infraestrutura),
 * - upgrades, add-ons, código-fonte e parceiros.
 */
export function pixDiscountApplies(plan: { slug?: string | null }): boolean {
  const slug = String(plan?.slug ?? "").toLowerCase();
  return slug === "login-7d" || slug === "login-30d";
}

/** Arredonda para centavos (mesma conta do order-integrity). */
function money(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Aplica o desconto à vista no Pix sobre um valor base. */
export function applyPixDiscount(amount: number): number {
  return money(amount * (1 - PIX_DISCOUNT_PCT / 100));
}
