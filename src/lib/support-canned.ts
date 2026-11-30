/**
 * Respostas automáticas determinísticas do suporte (sem IA, sem custo de quota).
 * Cobrem dúvidas recorrentes: treinamento BTmob/login e o "network error" visual.
 */

/** Cliente perguntando como criar o app na BTmob ou como usar o login/painel. */
export function isTrainingQuestion(text: string): boolean {
  const t = (text || "").toLowerCase();
  const asksHow = /(como|onde|ensina|tutorial|passo\s*a\s*passo|aprender|consigo|faço|faco|fazer)/.test(t);
  const topic =
    /(criar|cria|gerar|gera|montar|fazer|faz)[^.!?]{0,40}(aplicativo|app|apk|btmob)/.test(t) ||
    /\bbtmob\b[^.!?]{0,40}(criar|cria|app|aplicativo|apk)/.test(t) ||
    /(usar|uso|usa|utilizar|utiliza|utilizo|mexer|funciona)[^.!?]{0,30}(login|painel|licen[çc]a|app|apk|btmob)/.test(t) ||
    /(login|painel|licen[çc]a)[^.!?]{0,30}(usar|usa|funciona|entrar|acessar)/.test(t);
  return asksHow && topic;
}

/**
 * Cliente reclamando de "network error" / "erro de internet" — é um aviso
 * puramente visual do app, não interfere no funcionamento.
 */
export function isVisualNetworkError(text: string): boolean {
  const t = (text || "").toLowerCase();
  return (
    /network\s*error/.test(t) ||
    /erro(r)?\s+(de\s+)?(internet|rede|conex[ãa]o)/.test(t) ||
    /(internet|rede|conex[ãa]o)[^.!?]{0,20}erro/.test(t)
  );
}

/**
 * Marcador (invisível ao texto) que faz o chat desenhar os botões da Central de
 * Treinamento. O front (SupportChat) remove o marcador e renderiza os botões.
 */
export const TRAINING_ACTION = "[shadow-action:training-center]";

/**
 * Cliente com dificuldade em preparar o ambiente / instalar a BTmob (ou AKL),
 * montar o app no desktop, ou perdido em "por onde começar". Mais amplo que
 * isTrainingQuestion: pega o desabafo ("não consigo", "tô perdido") também.
 */
export function isSetupDifficulty(text: string): boolean {
  const t = (text || "").toLowerCase();
  const struggle =
    /(n[ãa]o\s+(sei|consigo|consegui|entendi)|perdid|complicad|dif[íi]cil|confus|me\s+ajuda|travei|empaquei|do\s+zero|por\s+onde\s+come[çc])/.test(t);
  // Exige termo de PREPARO/INSTALAÇÃO (não só "btmob"/"akl", que também aparecem
  // em erro de login — esse caso fica com o fluxo de login/PIN ou com a IA).
  const setup =
    /(instal|configur|emulador|prepar|ambiente|\bdesktop\b|montar\s+(o\s+)?app|criar\s+(o\s+)?(app|aplicativo)|gerar\s+(o\s+)?apk)/.test(t);
  return struggle && setup;
}

/** Bloco amigável que chama a Central de Treinamento com botões (mini-curso). */
export function buildTrainingCenterCta(): string {
  return [
    "Pra você não ficar perdido, preparei o caminho completo: nossa **Central de Treinamento** ensina **do zero** — como preparar o ambiente no seu computador e instalar a BTmob do início ao fim, passo a passo, tipo um mini-curso. 🎓",
    "",
    "Clica no botão abaixo que eu te levo direto pro guia. Tá travado em alguma etapa específica? Me diz qual que eu destravo junto. ⚡",
    TRAINING_ACTION,
  ].join("\n");
}

export function buildTrainingReply(): string {
  return [
    "Verifiquei aqui: para aprender a criar o aplicativo na BTmob e usar o login, é só seguir nossa **Central de Treinamento**. 🎧",
    "",
    "Ela ensina **do zero**: preparar o ambiente no PC e instalar a BTmob do início ao fim, na ordem certa — pulou etapa, dá erro.",
    "",
    "Clica no botão abaixo pra abrir o mini-curso. Qual passo você está agora? Me fala que eu te destravo. ⚡",
    TRAINING_ACTION,
  ].join("\n");
}

export function buildVisualErrorReply(): string {
  return [
    "Entendi! Um aviso importante sobre o **\"network error\"** 🛡️",
    "",
    "No app da BTmob, esse aviso **nem sempre é problema de internet ou do servidor** — ele aparece como mensagem genérica para vários erros. Por exemplo: se você digitou **um dígito errado no usuário ou na senha**, em vez de \"senha incorreta\" o app mostra **network error**. Ele não interfere no funcionamento quando está tudo certo.",
    "",
    "**Se for ao entrar com o acesso:**",
    "1. Confira letra por letra o usuário e a senha (use o botão **Copiar** do painel em vez de digitar).",
    "2. Ainda não entrou? Use o botão **Reparar acesso** no seu painel — ele confere e recria seu login em segundos.",
    "",
    "**Se for na hora de gerar o APK:** confira se não esqueceu nada:",
    "• todas as **permissões** marcadas (incluindo as caixinhas do lado);",
    "• a **imagem/ícone** do aplicativo selecionada;",
    "• a **etiqueta (tag/nome)** do aplicativo preenchida.",
    "Faltando qualquer um desses, o app mostra network error.",
    "",
    "Lembrando: alguns **celulares e algumas conexões** simplesmente não são compatíveis com a BTmob — nesse caso não é falha do nosso servidor. 📱",
    "",
    "Conferiu tudo e o erro continua? Me manda um print que eu verifico. ⚡",
  ].join("\n");
}

/* ------------------------------------------------------------------ *
 * Verificação de login com PIN de segurança
 * ------------------------------------------------------------------ */

/** Marcador invisível ao cliente que identifica o pedido de PIN já enviado. */
/* Caracteres invisíveis: identificam a mensagem sem poluir o chat. */
export const PIN_REQUEST_MARKER = "\u200b\u2060\u200b";

/** Cliente relatando problema de login/acesso ao painel ou à licença. */
export function isLoginAccessIssue(text: string): boolean {
  const t = (text || "").toLowerCase();
  if (isTrainingQuestion(t)) return false;
  // Dificuldade de instalar/preparar o ambiente não é problema de login: cede a
  // vez pro fluxo de treinamento (senão pediria PIN de verificação à toa).
  if (isSetupDifficulty(t)) return false;
  const problem =
    /(n[ãa]o|nao|sem)\s+(consigo|consegue|to|tô|estou|est[aá]|d[aá]|deu)/.test(t) ||
    /(erro|invalid|inv[áa]lid|expirou|venceu|vencid|bloque|negad|problema|bug|falha|n[ãa]o funciona|nao funciona)/.test(t);
  const topic =
    /(login|logar|entrar|acessar|acesso|senha|conta|usu[áa]rio|painel|licen[çc]a|btmob|yaarsa)/.test(t);
  return problem && topic;
}

/** Extrai um PIN no formato ABCD-2345 (ou 8 caracteres colados) da mensagem. */
export function extractPin(text: string): string | null {
  const t = (text || "").toUpperCase();
  const m = t.match(/\b([A-Z0-9]{4})[-\s]?([A-Z0-9]{4})\b/);
  if (!m) return null;
  const pin = `${m[1]}${m[2]}`;
  if (!/[A-Z]/.test(pin) && !/[0-9]/.test(pin)) return null;
  return pin;
}

export function buildPinRequest(): string {
  return [
    `${PIN_REQUEST_MARKER}Quer que nossa equipe **verifique o seu login** agora? 🛡️`,
    "",
    "1. Abra o **Shadow Pass** (ou o cantinho aqui do chat) e copie seu **PIN de segurança**.",
    "2. Envie o PIN aqui nesta conversa.",
    "3. Assim que recebermos, o PIN é **queimado na hora** e um novo é gerado pra você.",
    "",
    "Só com o PIN a equipe consegue ver os dados do seu acesso e continuar o reparo. Pode enviar? ⚡",
  ].join("\n");
}

export function buildPinAcceptedReply(): string {
  return [
    "PIN confirmado ✅ Já **revoguei esse PIN** e gerei um novo pra você no Shadow Pass.",
    "",
    "A equipe está liberada para conferir os dados do seu login e seguir com o reparo.",
    "",
    "Fica aqui um instante que já te retorno. 🎧",
  ].join("\n");
}

export function buildPinRejectedReply(): string {
  return [
    "Esse PIN não confere ou já foi usado (ele muda a cada consulta). 🛡️",
    "",
    "1. Abra o **Shadow Pass** ou o cantinho do chat.",
    "2. Toque em **Mostrar** e copie o PIN atual.",
    "3. Envie ele aqui de novo.",
  ].join("\n");
}

export const WEEKEND_NOTICE_MARKER = "[[weekend-notice]]";

/** Sábado ou domingo no horário de Brasília. */
export function isWeekendInSaoPaulo(now: Date = new Date()): boolean {
  const day = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    weekday: "short",
  }).format(now);
  return day === "Sat" || day === "Sun";
}

/** Data (AAAA-MM-DD) no horário de Brasília, pra avisar só uma vez por dia. */
export function saoPauloDayKey(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(now);
}

export function buildWeekendNotice(now: Date = new Date()): string {
  return [
    `${WEEKEND_NOTICE_MARKER}${saoPauloDayKey(now)}`,
    "Oi! Recebemos sua mensagem 👋",
    "",
    "Hoje é **fim de semana** e nesses dias a equipe **não tem horário fixo** de atendimento —",
    "respondemos assim que alguém estiver disponível, pode ser a qualquer momento.",
    "",
    "Pode deixar tudo escrito aqui (com prints, se ajudar) que respondemos na sequência. ⚡",
  ].join("\n");
}
