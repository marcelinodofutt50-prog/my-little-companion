import { useEffect, useState } from "react";

/**
 * O bucket `tutorials` é privado. URLs "públicas" salvas no banco
 * (…/storage/v1/object/public/tutorials/<path>) não abrem sem token.
 * Aqui convertemos qualquer URL/caminho do bucket em uma URL assinada válida.
 */
export function extractTutorialPath(url?: string | null): string | null {
  if (!url) return null;
  const match = url.match(/\/storage\/v1\/object\/(?:public|sign)\/tutorials\/([^?]+)/);
  if (match) return decodeURIComponent(match[1]);
  // Caminho puro salvo diretamente (ex: "tutorials/123.mp4")
  if (!/^https?:\/\//i.test(url)) return url.replace(/^tutorials\//, "tutorials/");
  return null;
}

const cache = new Map<string, string>();

export async function resolveTutorialMedia(url?: string | null): Promise<string | null> {
  if (!url) return null;
  const path = extractTutorialPath(url);
  if (!path) return url; // YouTube ou host externo
  const cached = cache.get(path);
  if (cached) return cached;

  // O bucket é privado: só o servidor (service role) consegue assinar de forma confiável.
  try {
    const { signTutorialMedia } = await import("@/lib/public-tutorials.functions");
    const res = await signTutorialMedia({ data: { path } });
    if (res?.url) {
      cache.set(path, res.url);
      return res.url;
    }
  } catch (e) {
    console.warn("[tutorial-media] Assinatura no servidor falhou:", e);
  }

  // Fallback: tenta assinar no browser (funciona quando há policy de leitura)
  try {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data, error } = await supabase.storage.from("tutorials").createSignedUrl(path, 60 * 60 * 4);
    if (!error && data?.signedUrl) {
      cache.set(path, data.signedUrl);
      return data.signedUrl;
    }
    console.warn("[tutorial-media] Falha ao assinar mídia:", error?.message);
  } catch (e) {
    console.warn("[tutorial-media] Fallback de assinatura falhou:", e);
  }
  return url;
}

/** Hook que devolve a URL utilizável (assinada quando necessário). */
export function useTutorialMedia(url?: string | null): string | null {
  const [resolved, setResolved] = useState<string | null>(() =>
    url && !extractTutorialPath(url) ? url : null
  );

  useEffect(() => {
    let active = true;
    if (!url) {
      setResolved(null);
      return;
    }
    resolveTutorialMedia(url).then((next) => {
      if (active) setResolved(next);
    });
    return () => {
      active = false;
    };
  }, [url]);

  return resolved;
}

/* ------------------------------------------------------------------ */
/*  YouTube — parser único e robusto                                   */
/*                                                                     */
/*  Antes existiam DUAS lógicas diferentes de embed (uma no player     */
/*  público, outra no preview do admin). A pública só tratava          */
/*  `watch?v=ID` sem parâmetros extras e quebrava com youtu.be,        */
/*  /shorts/, /live/ e links com &list=/&t=/si=. Agora tudo passa      */
/*  por aqui.                                                          */
/* ------------------------------------------------------------------ */

const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Extrai o ID de 11 caracteres de qualquer formato de link do YouTube. */
export function getYoutubeId(input?: string | null): string | null {
  if (!input) return null;
  const raw = input.trim();
  if (!raw) return null;

  // Já é só o ID?
  if (YT_ID.test(raw)) return raw;

  // Tenta via URL (cobre a maioria dos casos com segurança).
  try {
    const u = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
    const host = u.hostname.replace(/^www\.|^m\.|^music\./, "");
    const parts = u.pathname.split("/").filter(Boolean);

    if (host === "youtu.be") {
      if (parts[0] && YT_ID.test(parts[0])) return parts[0];
    }
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      const v = u.searchParams.get("v");
      if (v && YT_ID.test(v)) return v;
      // /embed/ID, /shorts/ID, /live/ID, /v/ID
      const idx = parts.findIndex((p) => ["embed", "shorts", "live", "v"].includes(p));
      if (idx >= 0 && parts[idx + 1] && YT_ID.test(parts[idx + 1])) return parts[idx + 1];
      if (parts[0] && YT_ID.test(parts[0])) return parts[0];
    }
  } catch {
    /* ignora URL malformada e cai no regex abaixo */
  }

  // Último recurso: procura o ID em qualquer lugar da string.
  const m = raw.match(/(?:v=|\/embed\/|\/shorts\/|\/live\/|youtu\.be\/|\/v\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

/** Segundos de início a partir de ?t= / ?start= (aceita 90, 1m30s, 1h2m3s). */
function getYoutubeStart(input: string): number | null {
  try {
    const u = new URL(input.startsWith("http") ? input : `https://${input}`);
    const t = u.searchParams.get("start") ?? u.searchParams.get("t");
    if (!t) return null;
    if (/^\d+$/.test(t)) return parseInt(t, 10);
    const m = t.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/);
    if (!m) return null;
    const secs = (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0));
    return secs > 0 ? secs : null;
  } catch {
    return null;
  }
}

/** Monta a URL de embed válida, ou null se não for um link do YouTube. */
export function getYoutubeEmbedUrl(
  input?: string | null,
  opts: { autoplay?: boolean } = {}
): string | null {
  const id = getYoutubeId(input);
  if (!id) return null;
  const params = new URLSearchParams({ rel: "0", modestbranding: "1", playsinline: "1" });
  if (opts.autoplay) params.set("autoplay", "1");
  const start = input ? getYoutubeStart(input) : null;
  if (start) params.set("start", String(start));
  return `https://www.youtube.com/embed/${id}?${params.toString()}`;
}

/** Thumbnail do YouTube (fallback quando não há imagem enviada). */
export function getYoutubeThumbnail(input?: string | null): string | null {
  const id = getYoutubeId(input);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
}
