'use client';

import { useEffect, useState } from 'react';

interface FlyerProps {
  src: string | null | undefined;
  alt: string;
  className?: string;
}

/**
 * An event's flyer, or nothing at all. The flyer files are downloaded
 * separately (web/public/flyers/), so an imageUrl can point at a file that is
 * not there; the student then sees exactly the flyer-less row or pane, never a
 * broken-image icon.
 *
 * Rendered only after mount on purpose: an <img> in the server HTML can fail
 * before React hydrates and attaches onError, and that failure is never
 * reported. Mounted first, every failure reaches onError.
 */
export function Flyer({ src, alt, className }: FlyerProps) {
  const [mounted, setMounted] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  useEffect(() => setMounted(true), []);

  if (!mounted || !src || failedSrc === src) return null;
  return <img className={className} src={src} alt={alt} decoding="async" onError={() => setFailedSrc(src)} />;
}
