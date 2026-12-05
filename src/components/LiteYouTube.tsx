import { useState } from "react";
import { Play } from "lucide-react";

/**
 * Player leve do YouTube (facade).
 *
 * Em vez de montar o iframe do YouTube (que baixa ~1-2MB do player e trava o
 * scroll quando há vários na página), mostra só a thumbnail + botão de play.
 * O iframe de verdade só é criado quando o cliente clica.
 */
export function LiteYouTube({ id, title }: { id: string; title: string }) {
  const [active, setActive] = useState(false);

  if (active) {
    return (
      <iframe
        className="h-full w-full"
        src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
        title={title}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setActive(true)}
      aria-label={`Reproduzir vídeo: ${title}`}
      className="group relative flex h-full w-full items-center justify-center overflow-hidden"
    >
      <img
        src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`}
        alt={title}
        loading="lazy"
        decoding="async"
        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
      />
      <span className="absolute inset-0 bg-black/25 transition-colors group-hover:bg-black/15" />
      <span className="relative flex h-16 w-16 items-center justify-center rounded-full bg-red-600/90 shadow-lg ring-4 ring-white/10 transition-transform duration-200 group-hover:scale-110">
        <Play className="h-7 w-7 translate-x-0.5 fill-white text-white" />
      </span>
    </button>
  );
}
