/**
 * Links oficiais da Shadow usados em vários lugares.
 * Trocou o grupo? Atualize só aqui e todo o site/painel acompanha.
 */
export const SHADOW_WHATSAPP_GROUP_URL = "https://chat.whatsapp.com/GqnZYiBJKfZCmUtcIq5rfK";

/** Bot oficial no Telegram que gera o teste grátis (24h) da Gangstar Remote. */
export const GANGSTAR_TELEGRAM_BOT_URL = "https://t.me/gangstar_remote_bot";

/** Mensagem de boas-vindas que o atendente envia ao cliente novo com o grupo. */
export function whatsappGroupWelcome(): string {
  return (
    "Seja muito bem-vindo(a) à Shadow! 🎉\n" +
    "Entra no nosso grupo oficial de clientes no WhatsApp pra ficar por dentro de novidades, promoções e avisos:\n" +
    SHADOW_WHATSAPP_GROUP_URL
  );
}
