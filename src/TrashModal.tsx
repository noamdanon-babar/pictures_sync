import React, { useEffect, useState } from "react";
import { Loader2, RotateCcw, Trash2, X } from "lucide-react";
import { Photo } from "./App";
import VideoThumb from "./VideoThumb";

interface TrashModalProps {
  onClose: () => void;
  onRestored: () => void | Promise<void>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export default function TrashModal({ onClose, onRestored }: TrashModalProps) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [retentionDays, setRetentionDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const response = await fetch("/api/trash");
    if (!response.ok) throw new Error(`Status ${response.status}`);
    const data = await response.json();
    setPhotos(data.photos);
    setRetentionDays(data.retentionDays);
  };

  useEffect(() => {
    load()
      .catch(() => setError("Could not load the trash."))
      .finally(() => setLoading(false));
  }, []);

  const run = async (action: "restore" | "delete", ids: string[]) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/trash/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!response.ok) throw new Error(`Status ${response.status}`);
      await load();
      if (action === "restore") await onRestored();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const deleteForever = (items: Photo[]) => {
    const what = items.length === 1 ? `"${items[0].originalName}"` : `${items.length} items`;
    if (confirm(`Permanently delete ${what}? This cannot be undone.`)) {
      run("delete", items.map((p) => p.id));
    }
  };

  const daysLeft = (photo: Photo) =>
    Math.max(0, Math.ceil(retentionDays - (Date.now() - new Date(photo.deletedAt!).getTime()) / DAY_MS));

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label="Trash"
        className="bg-white rounded-3xl p-6 max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl border border-stone-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 mb-1">
          <h3 className="text-xl font-bold text-stone-900">Trash</h3>
          <button onClick={onClose} aria-label="Close" className="p-2 text-stone-400 hover:text-stone-900">
            <X size={20} />
          </button>
        </div>
        <p className="text-sm text-stone-500 mb-4">
          Items are permanently deleted after {retentionDays} days.
        </p>

        {error && <p className="text-sm text-red-600 mb-3">{error}</p>}

        <div className="overflow-y-auto flex-1">
          {loading ? (
            <Loader2 className="animate-spin mx-auto my-10 text-stone-400" size={24} />
          ) : photos.length === 0 ? (
            !error && <p className="text-center text-stone-400 py-10">The trash is empty.</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {photos.map((photo) => (
                <li key={photo.id} className="flex items-center gap-3 py-2">
                  {photo.type === "video" ? (
                    <div className="relative w-14 h-14 rounded-lg overflow-hidden bg-stone-100 shrink-0">
                      <VideoThumb photo={photo} className="w-full h-full object-cover" />
                    </div>
                  ) : (
                    <img src={`/thumbs/${photo.id}`} alt="" loading="lazy" className="w-14 h-14 rounded-lg object-cover bg-stone-100 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-stone-900 truncate">{photo.originalName}</p>
                    <p className="text-xs text-stone-400">{daysLeft(photo)} days left</p>
                  </div>
                  <button
                    onClick={() => run("restore", [photo.id])}
                    disabled={busy}
                    className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg disabled:opacity-50"
                  >
                    <RotateCcw size={14} />
                    Restore
                  </button>
                  <button
                    onClick={() => deleteForever([photo])}
                    disabled={busy}
                    aria-label={`Permanently delete ${photo.originalName}`}
                    title="Delete permanently"
                    className="p-2 text-stone-400 hover:text-red-600 disabled:opacity-50"
                  >
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {photos.length > 0 && (
          <div className="flex gap-3 pt-4 mt-2 border-t border-stone-100">
            <button
              onClick={() => run("restore", photos.map((p) => p.id))}
              disabled={busy}
              className="flex-1 px-4 py-2 bg-stone-100 text-stone-600 hover:bg-stone-200 rounded-xl font-medium disabled:opacity-50"
            >
              Restore all
            </button>
            <button
              onClick={() => deleteForever(photos)}
              disabled={busy}
              className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl font-medium disabled:opacity-50"
            >
              Empty trash
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
