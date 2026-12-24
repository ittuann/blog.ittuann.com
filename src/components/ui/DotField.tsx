import { useEffect, useRef, memo } from "react";

const TWO_PI = Math.PI * 2;

interface Dot {
  ax: number;
  ay: number;
  sx: number;
  sy: number;
  vx: number;
  vy: number;
  x: number;
  y: number;
  col: number;
  row: number;
}

interface DotFieldProps {
  dotRadius?: number;
  dotSpacing?: number;
  cursorRadius?: number;
  cursorForce?: number;
  bulgeOnly?: boolean;
  bulgeStrength?: number;
  glowRadius?: number;
  sparkle?: boolean;
  waveAmplitude?: number;
  gradientFrom?: string;
  gradientTo?: string;
  glowColor?: string;
  [key: string]: unknown;
}

const DotField = memo(
  ({
    dotRadius = 1.5,
    dotSpacing = 14,
    cursorRadius = 500,
    cursorForce = 0.1,
    bulgeOnly = true,
    bulgeStrength = 67,
    glowRadius = 160,
    sparkle = false,
    waveAmplitude = 0,
    gradientFrom = "rgba(168, 85, 247, 0.35)",
    gradientTo = "rgba(180, 151, 207, 0.25)",
    glowColor = "#120F17",
    ...rest
  }: DotFieldProps) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const glowRef = useRef<SVGCircleElement>(null);

    const dotsRef = useRef<Dot[]>([]);
    // Per-column / per-row coordinate & wave lookup buffers to avoid O(cols * rows) trig calls per frame
    const gridRef = useRef<{
      colX: Float32Array;
      rowY: Float32Array;
      sinCols: Float32Array;
      cosRows: Float32Array;
    }>({
      colX: new Float32Array(0),
      rowY: new Float32Array(0),
      sinCols: new Float32Array(0),
      cosRows: new Float32Array(0),
    });

    const gradientRef = useRef<CanvasGradient | null>(null);
    const ctxRef = useRef<CanvasRenderingContext2D | null>(null);

    const mouseRef = useRef({
      x: -9999,
      y: -9999,
      prevX: -9999,
      prevY: -9999,
      speed: 0,
    });
    const sizeRef = useRef({ w: 0, h: 0, rectLeft: 0, rectTop: 0 });
    const glowOpacity = useRef(0);
    const engagement = useRef(0);
    // Tracks whether any dot is currently displaced from its anchor so idle frames skip physics math
    const displacedRef = useRef(false);

    const propsRef = useRef({
      dotRadius,
      dotSpacing,
      cursorRadius,
      cursorForce,
      bulgeOnly,
      bulgeStrength,
      sparkle,
      waveAmplitude,
      gradientFrom,
      gradientTo,
    });
    propsRef.current = {
      dotRadius,
      dotSpacing,
      cursorRadius,
      cursorForce,
      bulgeOnly,
      bulgeStrength,
      sparkle,
      waveAmplitude,
      gradientFrom,
      gradientTo,
    };

    const rebuildRef = useRef<(() => void) | null>(null);
    const refreshGradientRef = useRef<(() => void) | null>(null);
    const wakeRef = useRef<(() => void) | null>(null);
    const glowIdRef = useRef(
      `dot-field-glow-${Math.random().toString(36).slice(2, 9)}`,
    );

    useEffect(() => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      const glowEl = glowRef.current;
      if (!container || !canvas) return;

      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) return;
      ctxRef.current = ctx;

      let rafId = 0;
      let isVisible = false;
      let isPageVisible = !document.hidden;
      let mouseListening = false;
      let rectDirty = true;
      let glowWasVisible = false;
      let lastSpeedTime = 0;
      let frameCount = 0;

      /** Rebuilds the cached linear gradient only when dimensions or color stops change. */
      function updateGradient() {
        const { w, h } = sizeRef.current;
        if (w <= 0 || h <= 0) {
          gradientRef.current = null;
          return;
        }
        const p = propsRef.current;
        const grad = ctx!.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, p.gradientFrom);
        grad.addColorStop(1, p.gradientTo);
        gradientRef.current = grad;
      }

      /** Recomputes dot grid and preallocates wave lookup tables. */
      function buildDots(w: number, h: number) {
        const p = propsRef.current;
        const step = p.dotRadius + p.dotSpacing;
        if (step <= 0 || w <= 0 || h <= 0) {
          dotsRef.current = [];
          return;
        }

        const cols = Math.floor(w / step);
        const rows = Math.floor(h / step);
        const padX = (w % step) / 2;
        const padY = (h % step) / 2;

        const colX = new Float32Array(cols);
        const rowY = new Float32Array(rows);
        for (let c = 0; c < cols; c++) {
          colX[c] = padX + c * step + step / 2;
        }
        for (let r = 0; r < rows; r++) {
          rowY[r] = padY + r * step + step / 2;
        }

        gridRef.current = {
          colX,
          rowY,
          sinCols: new Float32Array(cols),
          cosRows: new Float32Array(rows),
        };

        const dots = new Array<Dot>(rows * cols);
        let idx = 0;
        for (let row = 0; row < rows; row++) {
          const ay = rowY[row];
          for (let col = 0; col < cols; col++) {
            const ax = colX[col];
            dots[idx++] = {
              ax,
              ay,
              sx: ax,
              sy: ay,
              vx: 0,
              vy: 0,
              x: ax,
              y: ay,
              col,
              row,
            };
          }
        }
        dotsRef.current = dots;
        displacedRef.current = false;
      }

      /** Syncs canvas backing store size and rebuilds cached resources. */
      function doResize() {
        const currentDpr = Math.min(window.devicePixelRatio || 1, 2);
        const rect = container!.getBoundingClientRect();
        const w = rect.width;
        const h = rect.height;

        sizeRef.current = {
          w,
          h,
          rectLeft: rect.left,
          rectTop: rect.top,
        };
        rectDirty = false;

        canvas!.width = Math.max(1, Math.floor(w * currentDpr));
        canvas!.height = Math.max(1, Math.floor(h * currentDpr));
        canvas!.style.width = `${w}px`;
        canvas!.style.height = `${h}px`;
        ctx!.setTransform(currentDpr, 0, 0, currentDpr, 0, 0);

        buildDots(w, h);
        updateGradient();

        // Render one immediate static frame even if animation loop is currently idle
        renderFrame(performance.now(), false);
      }

      function markRectDirty() {
        rectDirty = true;
      }

      function onMouseMove(e: MouseEvent) {
        if (rectDirty) {
          const rect = container!.getBoundingClientRect();
          sizeRef.current.rectLeft = rect.left;
          sizeRef.current.rectTop = rect.top;
          rectDirty = false;
        }
        const nextX = e.clientX - sizeRef.current.rectLeft;
        const nextY = e.clientY - sizeRef.current.rectTop;
        if (mouseRef.current.prevX === -9999) {
          mouseRef.current.prevX = nextX;
          mouseRef.current.prevY = nextY;
        }
        mouseRef.current.x = nextX;
        mouseRef.current.y = nextY;
        // Wake the animation loop if it went to sleep while idle
        tryStart();
      }

      /** Renders a single frame and returns whether further frames are needed. */
      function renderFrame(now: number, advance = true): boolean {
        if (advance) {
          frameCount++;
        }
        const dots = dotsRef.current;
        const m = mouseRef.current;
        const { w, h } = sizeRef.current;
        if (w <= 0 || h <= 0 || dots.length === 0) return false;

        const p = propsRef.current;
        const len = dots.length;
        // Preserve original per-frame wave phase velocity so high-refresh displays keep identical speed & ripple feel
        const t = frameCount * 0.02;

        // Sample pointer speed on the exact same 20ms window as the original 50Hz timer, without a background setInterval
        if (advance && now - lastSpeedTime >= 20) {
          const dx = m.prevX - m.x;
          const dy = m.prevY - m.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          m.speed += (dist - m.speed) * 0.5;
          if (m.speed < 0.001) m.speed = 0;
          m.prevX = m.x;
          m.prevY = m.y;
          lastSpeedTime = now;
        }

        const targetEngagement = Math.min(m.speed / 5, 1);
        if (advance) {
          engagement.current += (targetEngagement - engagement.current) * 0.06;
          if (engagement.current < 0.001) engagement.current = 0;
        }
        const eng = engagement.current;

        if (advance) {
          glowOpacity.current += (eng - glowOpacity.current) * 0.08;
          if (glowOpacity.current < 0.001) glowOpacity.current = 0;
        }

        // Only touch SVG DOM attributes while the cursor glow is actually visible
        if (glowEl) {
          if (glowOpacity.current > 0) {
            glowEl.setAttribute("cx", m.x.toFixed(1));
            glowEl.setAttribute("cy", m.y.toFixed(1));
            glowEl.style.opacity = glowOpacity.current.toFixed(3);
            glowWasVisible = true;
          } else if (glowWasVisible) {
            glowEl.style.opacity = "0";
            glowWasVisible = false;
          }
        }

        ctx!.clearRect(0, 0, w, h);
        if (gradientRef.current) {
          ctx!.fillStyle = gradientRef.current;
        }

        const cr = p.cursorRadius;
        const crSq = cr * cr;
        const rad = p.dotRadius / 2;
        const isBulge = p.bulgeOnly;
        const waveAmp = p.waveAmplitude;
        const hasWave = waveAmp > 0;
        const hasSparkle = Boolean(p.sparkle);

        // Precompute wave offsets once per column and once per row instead of per dot
        const { colX, rowY, sinCols, cosRows } = gridRef.current;
        if (hasWave) {
          for (let c = 0; c < colX.length; c++) {
            sinCols[c] = Math.sin(colX[c] * 0.03 + t) * waveAmp;
          }
          const halfWave = waveAmp * 0.5;
          const rowPhase = t * 0.7;
          for (let r = 0; r < rowY.length; r++) {
            cosRows[r] = Math.cos(rowY[r] * 0.03 + rowPhase) * halfWave;
          }
        }

        ctx!.beginPath();

        const runPhysics = eng > 0.01 || displacedRef.current || !isBulge;
        let stillDisplaced = false;

        if (!runPhysics) {
          // Fast path: cursor is idle and all dots rest on their anchors
          for (let i = 0; i < len; i++) {
            const d = dots[i];
            const drawX = hasWave ? d.ax + cosRows[d.row] : d.ax;
            const drawY = hasWave ? d.ay + sinCols[d.col] : d.ay;
            const r =
              hasSparkle &&
              (((i * 2654435761) ^ (frameCount >> 3)) >>> 0) % 100 < 3
                ? rad * 1.8
                : rad;
            ctx!.moveTo(drawX + r, drawY);
            ctx!.arc(drawX, drawY, r, 0, TWO_PI);
          }
        } else {
          for (let i = 0; i < len; i++) {
            const d = dots[i];
            const dx = m.x - d.ax;
            const dy = m.y - d.ay;
            const distSq = dx * dx + dy * dy;

            if (distSq < crSq && eng > 0.01) {
              const dist = Math.sqrt(distSq);
              if (isBulge) {
                const falloff = 1 - dist / cr;
                const push = falloff * falloff * p.bulgeStrength * eng;
                const invDist = dist > 0.0001 ? 1 / dist : 0;
                const targetX = d.ax - dx * invDist * push;
                const targetY = d.ay - dy * invDist * push;
                d.sx += (targetX - d.sx) * 0.15;
                d.sy += (targetY - d.sy) * 0.15;
              } else {
                const invDist = dist > 0.0001 ? 1 / dist : 0;
                const move = (500 / Math.max(dist, 1)) * (m.speed * p.cursorForce);
                d.vx -= dx * invDist * move;
                d.vy -= dy * invDist * move;
              }
            } else if (isBulge) {
              d.sx += (d.ax - d.sx) * 0.1;
              d.sy += (d.ay - d.sy) * 0.1;
            }

            if (!isBulge) {
              d.vx *= 0.9;
              d.vy *= 0.9;
              d.x = d.ax + d.vx;
              d.y = d.ay + d.vy;
              d.sx += (d.x - d.sx) * 0.1;
              d.sy += (d.y - d.sy) * 0.1;
              if (Math.abs(d.vx) > 0.02 || Math.abs(d.vy) > 0.02) {
                stillDisplaced = true;
              }
            }

            if (
              Math.abs(d.sx - d.ax) > 0.05 ||
              Math.abs(d.sy - d.ay) > 0.05
            ) {
              stillDisplaced = true;
            } else if (eng <= 0.01 && isBulge) {
              d.sx = d.ax;
              d.sy = d.ay;
            }

            const drawX = hasWave ? d.sx + cosRows[d.row] : d.sx;
            const drawY = hasWave ? d.sy + sinCols[d.col] : d.sy;
            const r =
              hasSparkle &&
              (((i * 2654435761) ^ (frameCount >> 3)) >>> 0) % 100 < 3
                ? rad * 1.8
                : rad;
            ctx!.moveTo(drawX + r, drawY);
            ctx!.arc(drawX, drawY, r, 0, TWO_PI);
          }
          displacedRef.current = stillDisplaced;
        }

        ctx!.fill();

        // Keep ticking only if continuous ambient effects are active or cursor/dot motion is settling
        return (
          hasWave ||
          hasSparkle ||
          eng > 0.001 ||
          glowOpacity.current > 0.001 ||
          displacedRef.current
        );
      }

      function tick(now: number) {
        rafId = 0;
        if (!isVisible || !isPageVisible) return;
        const shouldContinue = renderFrame(now, true);
        if (shouldContinue) {
          rafId = requestAnimationFrame(tick);
        }
      }

      function syncMouseListener(shouldListen: boolean) {
        if (shouldListen && !mouseListening) {
          window.addEventListener("mousemove", onMouseMove, { passive: true });
          window.addEventListener("scroll", markRectDirty, { passive: true });
          mouseListening = true;
        } else if (!shouldListen && mouseListening) {
          window.removeEventListener("mousemove", onMouseMove);
          window.removeEventListener("scroll", markRectDirty);
          mouseListening = false;
        }
      }

      function tryStart() {
        const active = isVisible && isPageVisible;
        syncMouseListener(active);
        if (active && rafId === 0) {
          rafId = requestAnimationFrame(tick);
        }
      }

      function tryStop() {
        syncMouseListener(false);
        if (rafId !== 0) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      }

      const resizeObserver = new ResizeObserver(doResize);
      resizeObserver.observe(container);
      doResize();

      // Pause RAF and global pointer listeners completely when scrolled out of viewport
      const intersectionObserver = new IntersectionObserver(
        ([entry]) => {
          isVisible = entry.isIntersecting;
          rectDirty = true;
          if (isVisible) {
            tryStart();
          } else {
            tryStop();
          }
        },
        { threshold: 0 },
      );
      intersectionObserver.observe(container);

      const onVisibilityChange = () => {
        isPageVisible = !document.hidden;
        if (isPageVisible) {
          tryStart();
        } else {
          tryStop();
        }
      };
      document.addEventListener("visibilitychange", onVisibilityChange);

      rebuildRef.current = () => {
        const { w, h } = sizeRef.current;
        if (w > 0 && h > 0) {
          buildDots(w, h);
          renderFrame(performance.now(), false);
          tryStart();
        }
      };

      refreshGradientRef.current = () => {
        updateGradient();
        renderFrame(performance.now(), false);
        tryStart();
      };

      wakeRef.current = tryStart;

      return () => {
        tryStop();
        resizeObserver.disconnect();
        intersectionObserver.disconnect();
        document.removeEventListener("visibilitychange", onVisibilityChange);
        rebuildRef.current = null;
        refreshGradientRef.current = null;
        wakeRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      rebuildRef.current?.();
    }, [dotRadius, dotSpacing]);

    useEffect(() => {
      refreshGradientRef.current?.();
    }, [gradientFrom, gradientTo]);

    useEffect(() => {
      wakeRef.current?.();
    }, [waveAmplitude, sparkle]);

    return (
      <div ref={containerRef} className="relative h-full w-full" {...rest}>
        <canvas
          ref={canvasRef}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
          }}
        />
        <svg
          aria-hidden="true"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
          }}
        >
          <defs>
            <radialGradient id={glowIdRef.current}>
              <stop offset="0%" stopColor={glowColor} stopOpacity="1" />
              <stop offset="100%" stopColor={glowColor} stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle
            ref={glowRef}
            cx="-9999"
            cy="-9999"
            r={glowRadius}
            fill={`url(#${glowIdRef.current})`}
            style={{ opacity: 0 }}
          />
        </svg>
      </div>
    );
  },
);

DotField.displayName = "DotField";

export default DotField;
