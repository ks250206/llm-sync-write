import { useEffect, useRef } from "react";

// A projected mesh of two smooth peaks, drawn at the display's native pixel ratio.
export function Wave() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const draw = () => {
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale((dpr * w) / 610, (dpr * h) / 164);
      function point(x: number, y: number) {
        const peaks =
          1.08 * Math.exp(-((x - 0.57) ** 2 / 0.023 + (y - 0.51) ** 2 / 0.24)) +
          0.56 * Math.exp(-((x - 0.88) ** 2 / 0.016 + (y - 0.23) ** 2 / 0.13)) +
          0.27 * Math.exp(-((x - 0.2) ** 2 / 0.028 + (y - 0.77) ** 2 / 0.14));
        return [35 + x * 500 + y * 125, 92 + y * 98 - x * 12 - peaks * 115];
      }
      function line(points: number[][], color: string, weight: number) {
        ctx!.beginPath();
        points.forEach(([x, y], n) => (n ? ctx!.lineTo(x, y) : ctx!.moveTo(x, y)));
        ctx!.strokeStyle = color;
        ctx!.lineWidth = weight;
        ctx!.stroke();
      }
      for (let r = 0; r <= 30; r++) {
        const y = r / 30;
        line(
          Array.from({ length: 101 }, (_, i) => point(i / 100, y)),
          "rgba(182,207,255," + (0.36 + y * 0.47) + ")",
          0.86,
        );
      }
      for (let c = 0; c <= 57; c++) {
        line(
          Array.from({ length: 61 }, (_, j) => point(c / 57, j / 60)),
          "rgba(152,184,243,.57)",
          0.74,
        );
      }
      for (const [x, y] of [
        [0.57, 0.51],
        [0.24, 0.8],
        [0.86, 0.33],
        [0.68, 0.92],
      ]) {
        const [px, py] = point(x, y);
        ctx.beginPath();
        ctx.arc(px, py, 2.15, 0, Math.PI * 2);
        ctx.fillStyle = "#deeaff";
        ctx.fill();
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    return () => observer.disconnect();
  }, []);
  return <canvas aria-hidden="true" className="wave" ref={ref} />;
}
