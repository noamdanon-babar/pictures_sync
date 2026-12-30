import React, { useState, useEffect, useRef } from "react";
import { Tag, Loader2, Download, Maximize2, Check, BookImage, Trash2, X, Plus, Edit2, MoreVertical } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Photo } from "./App";
import VideoThumb from "./VideoThumb";
import { photoDate } from "./photoDate";

interface PhotoCardProps {
  photo: Photo;
  viewMode: "sm" | "md" | "lg" | "list";
  onDelete: () => void | Promise<void>;
  onUpdateTags: (tags: string[]) => void | Promise<void>;
  onRename: (newName: string) => void | Promise<void>;
  onView: () => void;
  onAlbums: () => void;
  isSelected: boolean;
  /** Already chosen and cannot be changed */
  isLocked: boolean;
  onSelect: () => void;
  onLongPress: () => void;
  isBatchMode: boolean;
  directoryHandle: FileSystemDirectoryHandle | null;
  dirPermissionStatus: PermissionState | "prompt";
  requestDirPermission: () => Promise<boolean | undefined>;
  saveFileToDirectory: (filename: string, blob: Blob) => Promise<boolean>;
}

export default function PhotoCard({ photo, viewMode, onDelete, onUpdateTags, onRename, onView, onAlbums, isSelected, isLocked, onSelect, onLongPress, isBatchMode, directoryHandle, dirPermissionStatus, requestDirPermission, saveFileToDirectory }: PhotoCardProps) {
  const [isEditingTags, setIsEditingTags] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [newName, setNewName] = useState(photo.originalName);
  const [newTag, setNewTag] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number, y: number } | null>(null);

  // Holding a finger on a photo starts a selection
  const press = useRef({ timer: 0, x: 0, y: 0, fired: false, touch: false });
  const cancelPress = () => clearTimeout(press.current.timer);
  useEffect(() => cancelPress, []);

  const handlePointerDown = (e: React.PointerEvent) => {
    cancelPress();
    const touch = e.pointerType === "touch";
    press.current = { timer: 0, x: e.clientX, y: e.clientY, fired: false, touch };
    if (!touch || isBatchMode) return;
    press.current.timer = window.setTimeout(() => {
      press.current.fired = true;
      onLongPress();
    }, 450);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancelPress();
  };

  // Lifting the finger after a long press may also click, which would undo the selection
  const handleClickCapture = (e: React.MouseEvent) => {
    if (!press.current.fired) return;
    press.current.fired = false;
    e.stopPropagation();
    e.preventDefault();
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (e.type === "contextmenu" && press.current.touch) return; // Android sends this on a long press
    setContextMenu({ x: e.clientX, y: e.clientY });
  };

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    if (contextMenu) {
      window.addEventListener("click", closeMenu);
      window.addEventListener("scroll", closeMenu, true);
    }
    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("scroll", closeMenu, true);
    };
  }, [contextMenu]);

  const isVideo = (filename: string) => {
    const ext = filename.split(".").pop()?.toLowerCase();
    return ["mp4", "mov", "webm"].includes(ext || "");
  };

  const addTag = () => {
    if (newTag.trim() && !photo.tags.includes(newTag.trim())) {
      onUpdateTags([...photo.tags, newTag.trim()]);
      setNewTag("");
    }
  };

  const removeTag = (tagToRemove: string) => {
    onUpdateTags(photo.tags.filter(t => t !== tagToRemove));
  };

  const handleRenameSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (newName.trim() && newName.trim() !== photo.originalName) {
      onRename(newName.trim());
    }
    setIsRenaming(false);
  };

  const handleDownload = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    setDownloading(true);
    try {
      const response = await fetch(`/uploads/${photo.filename}`);
      const blob = await response.blob();
      
      let saved = false;
      if (directoryHandle) {
        saved = await saveFileToDirectory(photo.originalName, blob);
      }

      if (!saved) {
        if ("showSaveFilePicker" in window) {
          try {
            const handle = await (window as any).showSaveFilePicker({
              suggestedName: photo.originalName,
              types: [{
                description: "Media File",
                accept: { [blob.type]: [`.${photo.filename.split(".").pop()}`] },
              }],
            });
            const writable = await handle.createWritable();
            await writable.write(blob);
            await writable.close();
            saved = true;
          } catch (err) {
            if ((err as Error).name !== "AbortError") console.error(err);
          }
        }
      }

      if (!saved) {
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = photo.originalName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
      }
    } finally {
      setDownloading(false);
    }
  };

  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.9 }}
      onClick={() => isBatchMode && !isLocked && onSelect()}
      onContextMenu={handleContextMenu}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onClickCapture={handleClickCapture}
      className={`group select-none [-webkit-touch-callout:none] bg-surface overflow-hidden border transition-all cursor-pointer ${
        isSelected 
          ? "border-emerald-500 ring-2 ring-emerald-500/20 shadow-lg"
          : "border-stone-200 shadow-sm hover:shadow-md"
      } ${viewMode === "sm" || viewMode === "md" ? "rounded-md sm:rounded-2xl" : "rounded-2xl"} ${viewMode === "list" ? "flex flex-row h-20" : "flex flex-col"}`}
    >
      <div 
        onClick={(e) => { if (!isBatchMode) { e.stopPropagation(); onView(); } }}
        className={`${viewMode === "list" ? "w-20 h-full" : "aspect-square"} relative overflow-hidden bg-stone-100 shrink-0`}
      >
        {photo.type === "video" || isVideo(photo.filename) ? (
          <VideoThumb photo={photo} className="w-full h-full object-cover" />
        ) : (
          <img
            src={`/thumbs/${photo.id}`}
            loading="lazy"
            decoding="async"
            alt={photo.originalName}
            className={`w-full h-full object-cover transition-transform duration-500 ${!isBatchMode && "group-hover:scale-110"}`}
            referrerPolicy="no-referrer"
          />
        )}
        
        {isBatchMode && (
          <div className={`absolute inset-0 flex items-center justify-center transition-colors ${isLocked ? "bg-surface/60" : isSelected ? "bg-emerald-500/10" : "bg-black/5"}`}>
            <div className={`w-8 h-8 rounded-full flex items-center justify-center border-2 transition-all ${
              isLocked
                ? "bg-stone-400 border-stone-400 text-white"
                : isSelected 
                ? "bg-emerald-500 border-emerald-500 text-white" 
                : "bg-white/50 border-white text-transparent"
            }`}>
              <Check size={20} strokeWidth={3} />
            </div>
          </div>
        )}
      </div>

      <div className={`${viewMode === "list" ? "p-3" : "p-4"} flex-1 ${
        // Small tiles have no room for text; the name and date appear when a photo is opened
        viewMode === "md" ? "hidden md:flex" : viewMode === "sm" ? "hidden xl:flex" : "flex"
      } flex-col justify-between ${viewMode === "list" ? "min-w-0" : ""}`}>
        <div className="flex justify-between items-start gap-2">
          <div className="min-w-0 flex-1">
            {isRenaming ? (
              <form onSubmit={handleRenameSubmit} className="mb-1">
                <input
                  autoFocus
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onBlur={() => setIsRenaming(false)}
                  className="w-full px-2 py-0.5 text-sm bg-surface border border-emerald-500 rounded outline-none"
                />
              </form>
            ) : (
              <h4 
                onClick={(e) => { e.stopPropagation(); setIsRenaming(true); }}
                className="font-medium text-stone-900 truncate mb-1 cursor-pointer hover:text-accent transition-colors" 
                title="Click to rename"
              >
                {photo.originalName}
              </h4>
            )}
            
            <div className="flex flex-wrap gap-1.5">
              {photo.tags.map(tag => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2 py-0.5 bg-stone-100 text-stone-600 rounded-md text-[10px] font-medium"
                >
                  {tag}
                  {isEditingTags && (
                    <button onClick={() => removeTag(tag)} className="hover:text-danger">
                      <X size={10} />
                    </button>
                  )}
                </span>
              ))}
              {isEditingTags && (
                <div className="flex items-center gap-1 mt-1 w-full">
                  <input
                    type="text"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && addTag()}
                    placeholder="Tag..."
                    className="flex-1 text-[10px] bg-surface border border-stone-200 rounded-md px-2 py-0.5 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    onClick={addTag}
                    className="p-0.5 bg-emerald-600 text-white rounded-md hover:bg-emerald-700"
                  >
                    <Plus size={12} />
                  </button>
                </div>
              )}
            </div>
          </div>

          {!isBatchMode && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleContextMenu(e);
              }}
              className="p-1 text-stone-400 hover:text-stone-900 hover:bg-stone-100 rounded-lg transition-all shrink-0"
              title="More options"
            >
              <MoreVertical size={18} />
            </button>
          )}
        </div>
        
        <p className={`${viewMode === "list" ? "mt-1" : "mt-2"} text-[10px] text-stone-400 uppercase tracking-wider font-medium`}>
          {photoDate(photo).toLocaleDateString()}
        </p>
      </div>

      <AnimatePresence>
        {contextMenu && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            style={{ top: contextMenu.y, left: contextMenu.x }}
            className="fixed z-[100] min-w-[180px] bg-surface border border-stone-200 rounded-xl shadow-2xl py-1 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <ContextMenuItem 
              icon={<Maximize2 size={16} />} 
              label="View Full Size" 
              onClick={onView} 
            />
            <ContextMenuItem 
              icon={downloading ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} 
              label="Download" 
              onClick={handleDownload} 
            />
            <hr className="my-1 border-stone-100" />
            <ContextMenuItem 
              icon={<Edit2 size={16} />} 
              label="Rename" 
              onClick={() => setIsRenaming(true)} 
            />
            <ContextMenuItem 
              icon={<Tag size={16} />} 
              label="Edit Tags" 
              onClick={() => setIsEditingTags(true)} 
            />
            <ContextMenuItem 
              icon={<BookImage size={16} />} 
              label="Albums" 
              onClick={onAlbums} 
            />
            <hr className="my-1 border-stone-100" />
            <ContextMenuItem 
              icon={<Trash2 size={16} />} 
              label="Delete" 
              onClick={onDelete} 
              className="text-danger hover:bg-red-50" 
            />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function ContextMenuItem({ icon, label, onClick, className = "" }: { icon: React.ReactNode, label: string, onClick: () => void, className?: string }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`w-full flex items-center gap-3 px-4 py-2 text-sm text-stone-700 hover:bg-stone-50 transition-colors ${className}`}
    >
      <span className="text-stone-400">{icon}</span>
      {label}
    </button>
  );
}