import React, { useEffect, useRef, useState } from "react";

/** Video preview that loads only once it is close to the visible area. */
export default function LazyVideo({ src, className }: { src: string; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  // #t makes Safari on iPhone show the first frame instead of an empty box
  return <video ref={ref} src={visible ? `${src}#t=0.001` : undefined} className={className} preload="metadata" muted playsInline />;
}
