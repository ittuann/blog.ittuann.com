import React, { useState, useEffect } from "react";

/** Randomized placement and timing metadata for a single ambient geometric glyph. */
interface AnimatedElement {
  id: string;
  x: number; // %
  y: number; // %
  size: number; // px
  delay: number; // seconds
  duration: number; // seconds
}

/** Consolidated scene state so mount initializes all shapes in a single React render pass. */
interface MatrixScene {
  squares: AnimatedElement[];
  diamonds: AnimatedElement[];
  crosses: AnimatedElement[];
  circles: AnimatedElement[];
  triangles: AnimatedElement[];
  waves: AnimatedElement[];
}

/** Generates randomized coordinates, dimensions, and staggered animation timings. */
const generateRandomElements = (
  prefix: string,
  count: number,
  minSize: number,
  maxSize: number,
  maxDuration: number,
): AnimatedElement[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index}`,
    x: Math.random() * 100,
    y: Math.random() * 100,
    size: Math.random() * (maxSize - minSize) + minSize,
    delay: Math.random() * 5,
    duration: Math.random() * maxDuration + 3,
  }));

/**
 * Pure GPU-compositor keyframe definitions (`transform` + `opacity` only, plus normalized SVG
 * `stroke-dashoffset` for waves). Offloads all 50 infinite ambient animations off Framer Motion's
 * main-thread JS RAF loop onto the browser compositor thread, and pauses automatically when hidden.
 */
const MATRIX_KEYFRAMES_CSS = `
@keyframes bm-square {
  0%, 100% { opacity: 0; transform: scale(0.8); }
  50% { opacity: 0.8; transform: scale(1); }
}
@keyframes bm-diamond {
  0%, 100% { opacity: 0; transform: rotate(45deg) scale(0.7); }
  50% { opacity: 0.6; transform: rotate(90deg) scale(1.1); }
}
@keyframes bm-cross {
  0% { opacity: 0; transform: rotate(0deg); }
  50% { opacity: 0.7; transform: rotate(90deg); }
  100% { opacity: 0; transform: rotate(180deg); }
}
@keyframes bm-circle {
  0% { opacity: 0; transform: rotate(0deg) scale(0.8); }
  50% { opacity: 0.4; transform: rotate(90deg) scale(1.1); }
  100% { opacity: 0; transform: rotate(180deg) scale(0.8); }
}
@keyframes bm-triangle {
  0% { opacity: 0; transform: rotate(0deg) scale(0.8); }
  50% { opacity: 0.7; transform: rotate(120deg) scale(1.1); }
  100% { opacity: 0; transform: rotate(240deg) scale(0.8); }
}
@keyframes bm-wave {
  0% { opacity: 0; stroke-dashoffset: 1; }
  50% { opacity: 0.65; stroke-dashoffset: 0; }
  80% { opacity: 0.65; stroke-dashoffset: 0; }
  100% { opacity: 0; stroke-dashoffset: 0; }
}
[data-bm-paused="true"] [data-bm-item] {
  animation-play-state: paused !important;
}
`;

const CrossPattern: React.FC = () => (
  <svg
    aria-hidden="true"
    className="text-border absolute inset-0 h-full w-full opacity-75"
  >
    <defs>
      <pattern
        id="bm-cross-lattice"
        width="80"
        height="80"
        patternUnits="userSpaceOnUse"
      >
        <path
          d="M 40 36 V 44 M 36 40 H 44"
          stroke="currentColor"
          strokeWidth="1"
          fill="none"
          strokeLinecap="round"
        />
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill="url(#bm-cross-lattice)" />
  </svg>
);

/** Static cross-grid backdrop without animated floating shapes. */
export const BackgroundCross: React.FC = () => (
  <div
    aria-hidden="true"
    className="bg-background pointer-events-none fixed inset-0 z-[-1] overflow-hidden contain-strict select-none"
  >
    <CrossPattern />
  </div>
);

/** Ambient geometric matrix backdrop powered by off-main-thread CSS compositor animations. */
export const BackgroundMatrix: React.FC = () => {
  const [scene, setScene] = useState<MatrixScene | null>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    // Batch all shape groups into a single state transition on mount
    setScene({
      squares: generateRandomElements("sq", 6, 10, 40, 5),
      diamonds: generateRandomElements("dm", 8, 12, 30, 6),
      crosses: generateRandomElements("cr", 15, 10, 25, 4),
      circles: generateRandomElements("ci", 12, 40, 100, 6),
      triangles: generateRandomElements("tr", 6, 15, 35, 6),
      waves: generateRandomElements("wv", 3, 30, 80, 8),
    });

    const syncVisibility = () => setPaused(document.hidden);
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () =>
      document.removeEventListener("visibilitychange", syncVisibility);
  }, []);

  return (
    <div
      aria-hidden="true"
      data-bm-paused={paused ? "true" : undefined}
      className="bg-background pointer-events-none fixed inset-0 z-[-1] overflow-hidden contain-strict select-none"
    >
      <style>{MATRIX_KEYFRAMES_CSS}</style>

      {/* Static cross-dot lattice */}
      <CrossPattern />

      {/* 1. Fading squares */}
      {scene?.squares.map((sq) => (
        <div
          key={sq.id}
          data-bm-item=""
          className="border-border/70 bg-muted/35 absolute border"
          style={{
            width: sq.size,
            height: sq.size,
            top: `${sq.y}%`,
            left: `${sq.x}%`,
            opacity: 0,
            animation: `bm-square ${sq.duration.toFixed(2)}s ease-in-out ${sq.delay.toFixed(2)}s infinite`,
          }}
        />
      ))}

      {/* 2. Rotating 45° diamonds */}
      {scene?.diamonds.map((dm) => (
        <div
          key={dm.id}
          data-bm-item=""
          className="border-muted-foreground/30 absolute border"
          style={{
            width: dm.size,
            height: dm.size,
            top: `${dm.y}%`,
            left: `${dm.x}%`,
            opacity: 0,
            animation: `bm-diamond ${dm.duration.toFixed(2)}s ease-in-out ${dm.delay.toFixed(2)}s infinite`,
          }}
        />
      ))}

      {/* 3. Rotating cross reticles */}
      {scene?.crosses.map((cr) => (
        <div
          key={cr.id}
          data-bm-item=""
          className="absolute flex items-center justify-center"
          style={{
            top: `${cr.y}%`,
            left: `${cr.x}%`,
            width: cr.size,
            height: cr.size,
            opacity: 0,
            animation: `bm-cross ${cr.duration.toFixed(2)}s ease-in-out ${cr.delay.toFixed(2)}s infinite`,
          }}
        >
          <div className="relative h-full w-full">
            <div className="bg-muted-foreground/35 absolute top-1/2 left-0 h-px w-full -translate-y-1/2" />
            <div className="bg-muted-foreground/35 absolute top-0 left-1/2 h-full w-px -translate-x-1/2" />
          </div>
        </div>
      ))}

      {/* 4. Dashed orbital rings */}
      {scene?.circles.map((ci) => (
        <div
          key={ci.id}
          data-bm-item=""
          className="border-muted-foreground/35 absolute rounded-full border border-dashed"
          style={{
            width: ci.size,
            height: ci.size,
            top: `${ci.y}%`,
            left: `${ci.x}%`,
            opacity: 0,
            animation: `bm-circle ${ci.duration.toFixed(2)}s linear ${ci.delay.toFixed(2)}s infinite`,
          }}
        />
      ))}

      {/* 5. Rotating triangles */}
      {scene?.triangles.map((tr) => (
        <svg
          key={tr.id}
          data-bm-item=""
          className="text-border absolute overflow-visible"
          style={{
            top: `${tr.y}%`,
            left: `${tr.x}%`,
            width: tr.size,
            height: tr.size,
            opacity: 0,
            animation: `bm-triangle ${tr.duration.toFixed(2)}s ease-in-out ${tr.delay.toFixed(2)}s infinite`,
          }}
          viewBox="0 0 100 100"
        >
          <polygon
            points="50,6 94,90 6,90"
            fill="none"
            stroke="currentColor"
            strokeWidth="4"
            strokeLinejoin="round"
          />
        </svg>
      ))}

      {/* 6. Self-drawing sine waves (uses normalized pathLength=1 instead of JS getTotalLength) */}
      {scene?.waves.map((wv) => (
        <svg
          key={wv.id}
          className="text-border absolute overflow-visible"
          style={{
            top: `${wv.y}%`,
            left: `${wv.x}%`,
            width: wv.size * 2.5,
            height: wv.size * 0.5,
          }}
          viewBox="0 0 100 30"
        >
          <path
            data-bm-item=""
            d="M 0 15 Q 12.5 0, 25 15 T 50 15 T 75 15 T 100 15"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
            strokeDasharray={1}
            strokeDashoffset={1}
            style={{
              opacity: 0,
              animation: `bm-wave ${wv.duration.toFixed(2)}s ease-in-out ${wv.delay.toFixed(2)}s infinite`,
            }}
          />
        </svg>
      ))}
    </div>
  );
};
