import { useEffect } from "react";

/**
 * Correção do bug conhecido do Radix: ao fechar um Select/Dialog/Dropdown
 * durante um re-render pesado, o `pointer-events: none` que o Radix aplica no
 * <body> às vezes fica preso e TRAVA todos os cliques da página. Isso afeta
 * qualquer tela com esses overlays (painéis admin, diálogos, etc.), não só o
 * suporte.
 *
 * `clearStuckPointerEvents` só limpa quando o body está "none" E não há nenhum
 * overlay Radix realmente aberto no DOM, então nunca quebra um dropdown aberto.
 */
export function clearStuckPointerEvents() {
  if (typeof document === "undefined") return;
  if (document.body.style.pointerEvents !== "none") return;
  const openOverlay = document.querySelector(
    '[data-radix-popper-content-wrapper],[data-state="open"][role="dialog"],[data-state="open"][role="listbox"],[data-state="open"][role="menu"]',
  );
  if (!openOverlay) document.body.style.pointerEvents = "";
}

/** Reforço temporal: tenta destravar logo após o re-render e de novo um pouco
 *  depois, cobrindo o caso em que não há uma mutação final pro observer. */
export function scheduleClearStuckPointerEvents() {
  if (typeof window === "undefined") return;
  requestAnimationFrame(clearStuckPointerEvents);
  window.setTimeout(clearStuckPointerEvents, 150);
}

/**
 * Monta UMA vez no root do app. Vigia o style do <body> e, como rede de
 * segurança, revalida após cada interação de ponteiro. Destrava o clique em
 * toda a aplicação sem precisar de guard por painel.
 */
export function useRadixPointerEventsGuard() {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const obs = new MutationObserver(() => clearStuckPointerEvents());
    obs.observe(document.body, { attributes: true, attributeFilter: ["style"] });
    const onPointerUp = () => scheduleClearStuckPointerEvents();
    window.addEventListener("pointerup", onPointerUp, true);
    return () => {
      obs.disconnect();
      window.removeEventListener("pointerup", onPointerUp, true);
      document.body.style.pointerEvents = "";
    };
  }, []);
}
