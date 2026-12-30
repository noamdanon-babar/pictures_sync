import React, { useState } from "react";
import { Play } from "lucide-react";
import { Photo } from "./App";
import LazyVideo from "./LazyVideo";

/** Still frame made by the server, since iPhones often do not load one from the video itself. Needs a positioned parent. */
export default function VideoThumb({ photo, className }: { photo: Photo; className?: string }) {
  const [failed, setFailed] = useState(false);

  return (
    <>
      {failed ? (
        <LazyVideo src={`/uploads/${photo.filename}`} className={className} />
      ) : (
        <img
          src={`/thumbs/${photo.id}`}
          alt={photo.originalName}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className={className}
        />
      )}
      <span className="absolute bottom-1 right-1 p-1 rounded-full bg-black/60 text-white pointer-events-none">
        <Play size={12} fill="currentColor" />
      </span>
    </>
  );
}
