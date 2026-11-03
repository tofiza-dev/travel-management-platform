"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, X, Clapperboard } from "lucide-react";
import { TUTORIALS, type Tutorial } from "@/lib/content/tutorials";

/** How far the pointer must travel before a press counts as a drag, not a click. */
const DRAG_THRESHOLD = 6;

/**
 * Video guides, straight under the hero: just the thumbnails, which already
 * carry their own titles.
 *
 * The rail is native horizontal scroll with snap points, so touch, trackpad
 * and keyboard swipe it for free. A mouse cannot swipe natively, so it gets
 * drag-to-scroll on top. Three cards fill the row on desktop (two on tablets), and on a phone one
 * card shows with the next one peeking in to say "there is more".
 *
 * The YouTube player is only mounted while the dialog is open: three idle
 * iframes would cost more than the rest of the homepage put together.
 */
export default function TutorialVideos() {
  const railRef = useRef<HTMLDivElement>(null);
  const drag = useRef({ active: false, moved: false, startX: 0, startScroll: 0 });
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);
  const [playing, setPlaying] = useState<Tutorial | null>(null);

  const updateEdges = useCallback(() => {
    const rail = railRef.current;
    if (!rail) return;
    setAtStart(rail.scrollLeft <= 4);
    setAtEnd(rail.scrollLeft + rail.clientWidth >= rail.scrollWidth - 4);
  }, []);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    updateEdges();
    rail.addEventListener("scroll", updateEdges, { passive: true });
    window.addEventListener("resize", updateEdges);
    return () => {
      rail.removeEventListener("scroll", updateEdges);
      window.removeEventListener("resize", updateEdges);
    };
  }, [updateEdges]);

  const cardStep = () => {
    const rail = railRef.current;
    const card = rail?.querySelector<HTMLElement>("[data-card]");
    if (!rail || !card) return 0;
    return card.offsetWidth + (parseFloat(getComputedStyle(rail).columnGap) || 0);
  };

  const scrollByCard = (direction: 1 | -1) => {
    railRef.current?.scrollBy({ left: direction * cardStep(), behavior: "smooth" });
  };

  // Mouse drag. Snapping is paused while dragging, or the browser would fight
  // the pointer, then the rail settles on the nearest card when released.
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || !railRef.current) return;
    drag.current = { active: true, moved: false, startX: e.clientX, startScroll: railRef.current.scrollLeft };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    const d = drag.current;
    if (!d.active || !rail) return;
    const dx = e.clientX - d.startX;
    if (!d.moved && Math.abs(dx) < DRAG_THRESHOLD) return;
    if (!d.moved) {
      d.moved = true;
      rail.setPointerCapture(e.pointerId);
      rail.style.scrollSnapType = "none";
      rail.style.cursor = "grabbing";
    }
    rail.scrollLeft = d.startScroll - dx;
  };

  const endDrag = () => {
    const rail = railRef.current;
    const d = drag.current;
    if (!d.active || !rail) return;
    d.active = false;
    if (!d.moved) return;
    rail.style.cursor = "";
    const step = cardStep();
    const target = step ? Math.round(rail.scrollLeft / step) * step : rail.scrollLeft;
    rail.scrollTo({ left: target, behavior: "smooth" });
    // Hand snapping back once the settle animation has had time to finish.
    window.setTimeout(() => {
      rail.style.scrollSnapType = "";
    }, 400);
  };

  if (TUTORIALS.length === 0) return null;

  return (
    <section aria-label="Video guides" className="relative bg-sand-100 -mt-px">
      <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
        {/* The side gutter holds the arrows, so they sit beside the cards rather than over them. */}
        <div className="relative sm:px-14">
          {/* Bleeds to the screen edge on phones so the next card can peek in. */}
          <div
            ref={railRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            // A drag must not also count as a click on the card it ended over.
            onClickCapture={(e) => {
              if (drag.current.moved) {
                e.preventDefault();
                e.stopPropagation();
                drag.current.moved = false;
              }
            }}
            className="scrollbar-none -mx-4 px-4 sm:mx-0 sm:px-0 flex gap-4 sm:gap-6 lg:gap-5 overflow-x-auto snap-x snap-mandatory scroll-px-4 sm:scroll-px-0 overscroll-x-contain py-2 select-none sm:cursor-grab"
          >
            {TUTORIALS.map((video, i) => (
              <button
                key={video.id}
                type="button"
                data-card
                onClick={() => setPlaying(video)}
                aria-label={`Play video: ${video.title}`}
                className="group relative snap-start shrink-0 basis-[86%] sm:basis-[calc(50%-12px)] lg:basis-[calc((100%-2*1.25rem)/3)] aspect-video rounded-2xl overflow-hidden bg-brand-50 ring-1 ring-sand-300/70 sm:cursor-[inherit]"
              >
                <Image
                  src={video.thumbnail}
                  alt={video.titleBn}
                  fill
                  draggable={false}
                  sizes="(min-width: 1152px) 320px, (min-width: 1024px) 30vw, (min-width: 640px) 45vw, 86vw"
                  priority={i === 0}
                  className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                />
                <div className="absolute inset-0 bg-brand-950/0 group-hover:bg-brand-950/10 transition-colors duration-300" />
              </button>
            ))}
          </div>

          {/* Optional nudges, dimmed when there is nothing further that way. Never on phones. */}
          <RailButton side="left" label="Previous videos" disabled={atStart} onClick={() => scrollByCard(-1)}>
            <ChevronLeft size={20} />
          </RailButton>
          <RailButton side="right" label="Next videos" disabled={atEnd} onClick={() => scrollByCard(1)}>
            <ChevronRight size={20} />
          </RailButton>
        </div>
      </div>

      <VideoDialog video={playing} onClose={() => setPlaying(null)} />
    </section>
  );
}

function RailButton({
  side,
  label,
  disabled,
  onClick,
  children,
}: {
  side: "left" | "right";
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`hidden sm:flex absolute top-1/2 -translate-y-1/2 ${
        side === "left" ? "left-0" : "right-0"
      } w-11 h-11 rounded-full bg-white text-brand-900 shadow-md ring-1 ring-black/5 items-center justify-center transition-all enabled:hover:bg-brand-600 enabled:hover:text-white disabled:opacity-40 disabled:shadow-none disabled:cursor-not-allowed`}
    >
      {children}
    </button>
  );
}


/**
 * A native <dialog> opened with showModal(): focus moves in and is trapped,
 * Escape closes it, and the page behind is inert — no focus-trap code needed.
 */
function VideoDialog({ video, onClose }: { video: Tutorial | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (video && !dialog.open) {
      dialog.showModal();
      document.documentElement.style.overflow = "hidden";
    } else if (!video && dialog.open) {
      dialog.close();
    }
  }, [video]);

  // Never leave the page unscrollable if this unmounts with the dialog open.
  useEffect(() => () => void (document.documentElement.style.overflow = ""), []);

  return (
    <dialog
      ref={ref}
      aria-label={video?.title}
      onClose={() => {
        document.documentElement.style.overflow = "";
        onClose();
      }}
      // A click on the backdrop lands on the dialog element itself.
      onClick={(e) => {
        if (e.target === e.currentTarget) ref.current?.close();
      }}
      className="m-auto w-[min(960px,calc(100vw-2rem))] max-w-none bg-transparent p-0 backdrop:bg-brand-950/80 backdrop:backdrop-blur-sm open:animate-[fadeInUp_250ms_ease-out] motion-reduce:open:animate-none"
    >
      {video && (
        <div className="relative">
          <div className="flex items-center justify-between gap-4 mb-3">
            <p className="text-white font-semibold text-sm sm:text-base truncate">{video.title}</p>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label="Close video"
              className="shrink-0 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
            >
              <X size={20} />
            </button>
          </div>

          <div className="relative aspect-video rounded-2xl overflow-hidden bg-black shadow-2xl ring-1 ring-white/10">
            {video.youtubeId ? (
              <iframe
                // The no-cookie host keeps YouTube from setting tracking
                // cookies until the viewer actually interacts with the player.
                src={`https://www.youtube-nocookie.com/embed/${video.youtubeId}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
                title={video.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
                className="absolute inset-0 w-full h-full"
              />
            ) : (
              <div className="absolute inset-0">
                <Image src={video.thumbnail} alt="" fill sizes="960px" className="object-cover blur-[2px] scale-105" />
                <div className="absolute inset-0 bg-brand-950/80" />
                <div className="relative h-full flex flex-col items-center justify-center text-center px-6">
                  <Clapperboard size={32} className="text-white/80 mb-3" aria-hidden="true" />
                  <p className="text-white text-lg sm:text-xl font-semibold">This video is coming soon</p>
                  <p className="mt-1 text-white/70 text-sm">We are putting the finishing touches on it.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
