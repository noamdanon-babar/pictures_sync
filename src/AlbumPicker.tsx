import React, { useState } from "react";
import { Check, Minus, Plus, X } from "lucide-react";
import { Album, Photo } from "./App";

interface AlbumPickerProps {
  albums: Album[];
  photos: Photo[];
  onSet: (albumId: string, include: boolean) => Promise<void>;
  onCreate: (name: string) => Promise<Album | null>;
  onClose: () => void;
}

/** Chooses which albums the given photos appear in. */
export default function AlbumPicker({ albums, photos, onSet, onCreate, onClose }: AlbumPickerProps) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    run(async () => {
      const album = await onCreate(name.trim());
      if (!album) return;
      setName("");
      await onSet(album.id, true);
    });
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-label="Albums"
        className="bg-surface text-stone-900 rounded-3xl p-6 max-w-md w-full max-h-[85vh] flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-xl font-bold">Albums</h3>
          <button onClick={onClose} aria-label="Close" className="p-2 text-stone-400 hover:text-stone-900">
            <X size={20} />
          </button>
        </div>
        <p className="text-sm text-stone-500 mb-4">
          Choose the albums for {photos.length === 1 ? "this item" : `these ${photos.length} items`}.
        </p>

        <div className="overflow-y-auto flex-1 -mx-2">
          {albums.map((album) => {
            const count = photos.filter((p) => p.albumIds?.includes(album.id)).length;
            const all = count === photos.length;
            return (
              <button
                key={album.id}
                role="checkbox"
                aria-checked={all ? true : count > 0 ? "mixed" : false}
                disabled={busy}
                onClick={() => run(() => onSet(album.id, !all))}
                className="w-full flex items-center gap-3 px-2 py-3 rounded-xl hover:bg-stone-100 text-left disabled:opacity-60"
              >
                <span
                  className={`w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 ${
                    count > 0 ? "bg-emerald-600 border-emerald-600 text-white" : "border-stone-300"
                  }`}
                >
                  {all ? <Check size={16} strokeWidth={3} /> : count > 0 && <Minus size={16} strokeWidth={3} />}
                </span>
                <span className="font-medium truncate">{album.name}</span>
              </button>
            );
          })}
        </div>

        <form onSubmit={create} className="flex gap-2 pt-4 mt-2 border-t border-stone-100">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="New album..."
            // 16px stops iPhones from zooming in on focus
            className="flex-1 min-w-0 px-3 py-2 text-base bg-stone-50 border border-stone-200 rounded-xl focus:outline-none focus:border-emerald-500"
          />
          <button
            type="submit"
            disabled={busy || !name.trim()}
            aria-label="Create album"
            className="px-3 rounded-xl bg-stone-100 text-stone-600 hover:bg-stone-200 disabled:opacity-50"
          >
            <Plus size={20} />
          </button>
          <button type="button" onClick={onClose} className="px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-medium">
            Done
          </button>
        </form>
      </div>
    </div>
  );
}
