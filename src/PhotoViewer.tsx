import React, { useEffect, useRef, useState } from "react";
import { BookImage, ChevronLeft, ChevronRight, Download, Trash2, X } from "lucide-react";
import { Photo } from "./App";
import { photoDate } from "./photoDate";

interface PhotoViewerProps {
  photos: Photo[];
  photo: Photo;
  /** Ignore the keyboard while a dialog is open on top */
  paused: boolean;
  onChange: (photo: Photo) => void;
  onClose: () => void;
  onRename: (id: string, newName: string) => void;
  onDelete: (id: string) => void;
  onAlbums: (id: string) => void;
}

const SWIPE_DISTANCE = 50;
const VIDEO_CONTROLS_HEIGHT = 90;

const isVideo = (photo: Photo) => photo.type === "video" || /\.(mov|mp4|webm)$/i.test(photo.filename);
const isZoomed = () => (window.visualViewport?.scale ?? 1) > 1.05;

export default function PhotoViewer({ photos, photo, paused, onChange, onClose, onRename, onDelete, onAlbums }: PhotoViewerProps) {
  const index = photos.findIndex((p) => p.id === photo.id);
  const previous = index > 0 ? photos[index - 1] : null;
  const next = index >= 0 && index < photos.length - 1 ? photos[index + 1] : null;

  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (paused) return;
      if (e.key === "ArrowLeft" && previous) onChange(previous);
      else if (e.key === "ArrowRight" && next) onChange(next);
      else if (e.key === "Escape") onClose();
      else return;
      e.preventDefault();
    };
    // Capture, so a focused video does not also seek
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });

  // Keep the page behind from scrolling
  useEffect(() => {
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, []);

  // Load the neighbours ahead of time so swiping feels instant
  useEffect(() => {
    for (const neighbour of [next, previous]) {
      if (neighbour && !isVideo(neighbour)) new Image().src = `/uploads/${neighbour.filename}`;
    }
  }, [next?.id, previous?.id]);

  const cancelSwipe = () => {
    touchStart.current = null;
    setOffset(0);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    // Two fingers pinch, and a zoomed photo is panned, not swiped
    if (e.touches.length !== 1 || isZoomed()) return cancelSwipe();
    const { clientX: x, clientY: y } = e.touches[0];
    if (isVideo(photo) && y > e.currentTarget.getBoundingClientRect().bottom - VIDEO_CONTROLS_HEIGHT) return;
    touchStart.current = { x, y };
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (!touchStart.current) return;
    if (e.touches.length !== 1) return cancelSwipe();
    const dx = e.touches[0].clientX - touchStart.current.x;
    const dy = e.touches[0].clientY - touchStart.current.y;
    if (Math.abs(dx) < Math.abs(dy)) return setOffset(0);
    setOffset((dx > 0 ? previous : next) ? dx : dx / 4); // resist at either end
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touchStart.current) return;
    const dx = e.changedTouches[0].clientX - touchStart.current.x;
    const dy = e.changedTouches[0].clientY - touchStart.current.y;
    cancelSwipe();
    if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy)) return;
    const target = dx > 0 ? previous : next;
    if (target) onChange(target);
  };

  const src = `/uploads/${photo.filename}`;
  const buttonClass = "p-3 rounded-full text-white/80 hover:text-white hover:bg-white/10 transition-colors";

  return (
    <div role="dialog" aria-label={photo.originalName} className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="flex items-center justify-between gap-2 px-2 pt-[env(safe-area-inset-top)] shrink-0">
        <div className="min-w-0 pl-2">
          <button
            onClick={() => {
              const newName = prompt("Rename media to:", photo.originalName);
              if (newName && newName !== photo.originalName) onRename(photo.id, newName);
            }}
            title="Click to rename"
            className="block max-w-full truncate text-sm font-medium hover:text-emerald-400"
          >
            {photo.originalName}
          </button>
          <p className="text-xs text-white/60 truncate">
            {photoDate(photo).toLocaleDateString()}
            {index >= 0 && ` · ${index + 1} / ${photos.length}`}
            {photo.tags.length > 0 && ` · ${photo.tags.join(", ")}`}
          </p>
        </div>
        <div className="flex shrink-0">
          <button onClick={() => onAlbums(photo.id)} aria-label="Albums" title="Albums" className={buttonClass}>
            <BookImage size={20} />
          </button>
          <a href={src} download={photo.originalName} aria-label="Download" title="Download" className={buttonClass}>
            <Download size={20} />
          </a>
          <button onClick={() => onDelete(photo.id)} aria-label="Delete" title="Delete" className={buttonClass}>
            <Trash2 size={20} />
          </button>
          <button onClick={onClose} aria-label="Close" title="Close" className={buttonClass}>
            <X size={24} />
          </button>
        </div>
      </div>

      <div
        className="relative flex-1 min-h-0 overflow-hidden pb-[env(safe-area-inset-bottom)]"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={cancelSwipe}
      >
        <div
          key={photo.id}
          className="w-full h-full"
          style={{ transform: offset ? `translateX(${offset}px)` : undefined, transition: offset ? "none" : "transform 0.2s" }}
        >
          {isVideo(photo) ? (
            <video src={src} poster={`/thumbs/${photo.id}`} className="w-full h-full object-contain" controls autoPlay playsInline />
          ) : (
            <img
              src={src}
              alt={photo.originalName}
              draggable={false}
              className="w-full h-full object-contain bg-contain bg-center bg-no-repeat"
              // The thumbnail shows until the full photo has loaded
              style={{ backgroundImage: `url("/thumbs/${photo.id}")` }}
            />
          )}
        </div>

        {previous && (
          <button
            onClick={() => onChange(previous)}
            aria-label="Previous"
            className="hidden sm:block absolute left-3 top-1/2 -translate-y-1/2 p-3 rounded-full bg-black/40 hover:bg-black/70"
          >
            <ChevronLeft size={28} />
          </button>
        )}
        {next && (
          <button
            onClick={() => onChange(next)}
            aria-label="Next"
            className="hidden sm:block absolute right-3 top-1/2 -translate-y-1/2 p-3 rounded-full bg-black/40 hover:bg-black/70"
          >
            <ChevronRight size={28} />
          </button>
        )}
      </div>
    </div>
  );
}
