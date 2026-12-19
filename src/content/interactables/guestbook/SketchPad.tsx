import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { HEIGHT, INKS, MAX_POINTS, MAX_STROKES, SIZES, WIDTH, simplify, type Stroke } from "./ink";
import styles from "./book.module.css";

function paint(canvas: HTMLCanvasElement, strokes: Stroke[]) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(canvas.width / WIDTH, 0, 0, canvas.height / HEIGHT, 0, 0);
  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const { color, size, points } of strokes) {
    ctx.strokeStyle = INKS[color].color;
    ctx.lineWidth = SIZES[size];
    ctx.beginPath();
    if (points.length === 2) {
      ctx.fillStyle = INKS[color].color;
      ctx.arc(points[0], points[1], ctx.lineWidth / 2, 0, 2 * Math.PI);
      ctx.fill();
      continue;
    }
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length - 2; i += 2) {
      ctx.quadraticCurveTo(
        points[i], points[i + 1],
        (points[i] + points[i + 2]) / 2, (points[i + 1] + points[i + 3]) / 2,
      );
    }
    ctx.lineTo(points[points.length - 2], points[points.length - 1]);
    ctx.stroke();
  }
}

export function InkCanvas({
  strokes, ...props
}: { strokes: Stroke[] } & React.ComponentProps<"canvas">) {
  const ref = useRef<HTMLCanvasElement>(null);
  const latest = useRef(strokes);
  useLayoutEffect(() => {
    latest.current = strokes;
    paint(ref.current!, strokes);
  }, [strokes]);

  useLayoutEffect(() => {
    const canvas = ref.current!;
    function resize() {
      const width = Math.round(canvas.clientWidth * window.devicePixelRatio);
      if (!width) return;
      canvas.width = width;
      canvas.height = Math.round(width * HEIGHT / WIDTH);
      paint(canvas, latest.current);
    }
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);
  return <canvas ref={ref} className={styles.canvas} {...props} />;
}

interface PadProps {
  strokes: Stroke[];
  onChange: (strokes: Stroke[]) => void;
  onDrawing: (drawing: boolean) => void;
  disabled: boolean;
}

export function SketchPad({ strokes, onChange, onDrawing, disabled }: PadProps) {
  const [color, setColor] = useState(0);
  const [size, setSize] = useState(1);
  const [preview, setPreview] = useState<Stroke | null>(null);
  const active = useRef<{ id: number; stroke: Stroke } | null>(null);
  const remaining = MAX_POINTS - strokes.reduce((sum, s) => sum + s.points.length / 2, 0);
  const full = strokes.length >= MAX_STROKES || remaining < 2;

  function sample(event: PointerEvent<HTMLCanvasElement>) {
    const pen = active.current;
    if (!pen || event.pointerId !== pen.id) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(WIDTH, Math.round((event.clientX - rect.left) * WIDTH / rect.width)));
    const y = Math.max(0, Math.min(HEIGHT, Math.round((event.clientY - rect.top) * HEIGHT / rect.height)));
    const { points } = pen.stroke;
    if (x === points.at(-2) && y === points.at(-1)) return;
    if (points.length >= remaining * 2) {
      pen.stroke.points = simplify(points);
      if (pen.stroke.points.length >= remaining * 2) return;
    }
    pen.stroke.points.push(x, y);
    setPreview({ ...pen.stroke });
  }

  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || full || active.current || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    active.current = { id: event.pointerId, stroke: { color, size, points: [] } };
    onDrawing(true);
    sample(event);
  }

  function finish(event: PointerEvent<HTMLCanvasElement>) {
    const pen = active.current;
    if (!pen || pen.id !== event.pointerId) return;
    if (event.type === "pointerup") sample(event);
    active.current = null;
    setPreview(null);
    onDrawing(false);
    onChange([...strokes, { ...pen.stroke, points: simplify(pen.stroke.points) }]);
  }

  return (
    <div>
      <div className={styles.pad}>
        <InkCanvas
          aria-label="Drawing pad"
          strokes={preview ? [...strokes, preview] : strokes}
          onPointerDown={start}
          onPointerMove={sample}
          onPointerUp={finish}
          onPointerCancel={finish}
          onLostPointerCapture={finish}
        />
        {!strokes.length && !preview && <span>Sketch here</span>}
      </div>
      <div className={styles.tools}>
        <div role="group" aria-label="Ink color">
          {INKS.map((ink, index) => (
            <button
              type="button" key={ink.name} title={ink.name} aria-label={ink.name}
              aria-pressed={color === index} onClick={() => setColor(index)}
            >
              <i style={{ backgroundColor: ink.color }} />
            </button>
          ))}
        </div>
        <div role="group" aria-label="Brush size">
          {SIZES.map((width, index) => {
            const label = ["Fine", "Medium", "Bold"][index];
            return (
              <button
                type="button" key={width} title={label} aria-label={label + " brush"}
                aria-pressed={index === size} onClick={() => setSize(index)}
              >
                <i style={{ width: width * 2, height: width * 2 }} />
              </button>
            );
          })}
        </div>
      </div>
      <div className={styles.actions}>
        <button
          type="button" aria-label="Undo stroke" disabled={!strokes.length || !!preview}
          onClick={() => onChange(strokes.slice(0, -1))}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3 10l6 6M4 10h10a7 7 0 0 1 7 7v2" /></svg>
          Undo
        </button>
        <button type="button" disabled={!strokes.length || !!preview} onClick={() => onChange([])}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 8 9-6 8 9-10 9H8l-6-7 3-5ZM6 8l10 9M9 20h13" /></svg>
          Clear
        </button>
        {full && <span role="status">Pad full</span>}
      </div>
    </div>
  );
}
