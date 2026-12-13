/**
 * PitchPlot: pitch (Hz, log scale) against time, on a canvas.
 *
 * Used twice: as the live scrolling trace on the control head, and as the
 * static signature of a tone in the tone lab. Colours and fonts come from CSS
 * custom properties on the canvas, so the stylesheet stays in charge.
 */

const GRID_HZ = [500, 1000, 2000];

const hzLabel = (f) => (f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`);
const fmtHz = (f) => `${Math.round(f).toLocaleString('en-US')} Hz`;

export class PitchPlot {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} [options]
   * @param {number} [options.fMin] bottom of the pitch axis, Hz
   * @param {number} [options.fMax] top of the pitch axis, Hz
   * @param {HTMLElement} [options.tip] element used as the hover tooltip
   */
  constructor(canvas, { fMin = 300, fMax = 2600, tip = null } = {}) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.fMin = fMin;
    this.fMax = fMax;
    this.tip = tip;
    this.pad = { left: 52, right: 18, top: 14, bottom: 24 };
    this.hoverX = null;
    this.frame = null; // what was drawn last, for hover lookups
    this.styles = null;

    canvas.addEventListener('pointermove', (event) => {
      const box = canvas.getBoundingClientRect();
      this.hoverX = event.clientX - box.left;
      if (this.frame) this.draw(this.frame);
    });
    canvas.addEventListener('pointerleave', () => {
      this.hoverX = null;
      if (this.tip) this.tip.hidden = true;
      if (this.frame) this.draw(this.frame);
    });
    if (typeof ResizeObserver === 'function') {
      new ResizeObserver(() => {
        this.resize();
        if (this.frame) this.draw(this.frame);
      }).observe(canvas);
    }
    this.resize();
  }

  /** Re-read CSS colours (call after a theme change). */
  restyle() {
    const css = getComputedStyle(this.canvas);
    const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    this.styles = {
      surface: v('--display', '#0b0f14'),
      grid: v('--display-grid', '#1c232b'),
      ink: v('--display-ink', '#e6e9ec'),
      muted: v('--display-muted', '#8b95a1'),
      font: v('--font-mono', 'monospace'),
    };
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = w;
    this.h = h;
    this.restyle();
  }

  yOf(f) {
    const { top, bottom } = this.pad;
    const span = Math.log(this.fMax / this.fMin);
    const c = Math.min(this.fMax, Math.max(this.fMin, f));
    return top + (this.h - top - bottom) * (1 - Math.log(c / this.fMin) / span);
  }

  /**
   * @param {object} frame
   * @param {number} frame.span   seconds shown across the plot
   * @param {Array}  frame.series [{ values: Float32Array, color, name, dim, endLabel }]
   *                              `values` holds one pitch per column, evenly
   *                              spaced across `span`; 0 lifts the pen.
   * @param {(sec: number) => string} frame.tick label for a time on the x axis
   * @param {(sec: number) => string} [frame.tipTime] time label for the tooltip
   * @param {string} [frame.note] short text drawn at the lower right
   */
  draw(frame) {
    this.frame = frame;
    const { g, w, h, pad } = this;
    const s = this.styles;
    const x0 = pad.left;
    const x1 = w - pad.right;
    const y0 = pad.top;
    const y1 = h - pad.bottom;
    const plotW = Math.max(1, x1 - x0);

    g.fillStyle = s.surface;
    g.fillRect(0, 0, w, h);

    // Grid and axis labels: recessive, hairline.
    g.font = `11px ${s.font}`;
    g.textBaseline = 'middle';
    g.textAlign = 'right';
    g.lineWidth = 1;
    for (const f of GRID_HZ) {
      const y = Math.round(this.yOf(f)) + 0.5;
      g.strokeStyle = s.grid;
      g.beginPath();
      g.moveTo(x0, y);
      g.lineTo(x1, y);
      g.stroke();
      g.fillStyle = s.muted;
      g.fillText(hzLabel(f), x0 - 8, y);
    }

    const step = niceStep(frame.span, plotW / 70);
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    for (let t = 0; t <= frame.span + 1e-9; t += step) {
      const x = x0 + (t / frame.span) * plotW;
      g.fillStyle = s.muted;
      const label = frame.tick(t);
      const half = g.measureText(label).width / 2;
      g.fillText(label, Math.min(w - half - 2, Math.max(half + 2, x)), h - 6);
    }

    // Series.
    const ends = [];
    for (const series of frame.series) {
      const { values } = series;
      const n = values.length;
      if (n < 2) continue;
      g.strokeStyle = series.color;
      g.globalAlpha = series.dim ? 0.45 : 1;
      g.lineWidth = 2;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      if (series.dim) g.setLineDash([5, 5]);
      g.beginPath();
      let pen = false;
      for (let i = 0; i < n; i++) {
        const f = values[i];
        if (!(f > 0)) {
          pen = false;
          continue;
        }
        const x = x0 + (i / (n - 1)) * plotW;
        const y = this.yOf(f);
        if (pen) g.lineTo(x, y);
        else g.moveTo(x, y);
        pen = true;
      }
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
      if (series.endLabel && values[n - 1] > 0) ends.push({ series, f: values[n - 1], y: this.yOf(values[n - 1]) });
    }

    // Emphasised endpoint with a direct label, for the live trace.
    ends.sort((a, b) => a.y - b.y);
    let lastLabelY = -Infinity;
    for (const end of ends) {
      g.fillStyle = s.surface;
      g.beginPath();
      g.arc(x1, end.y, 6.5, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = end.series.color;
      g.beginPath();
      g.arc(x1, end.y, 4.5, 0, Math.PI * 2);
      g.fill();

      let labelY = Math.max(y0 + 8, end.y - 14);
      if (labelY - lastLabelY < 14) labelY = lastLabelY + 14;
      lastLabelY = labelY;
      const text = fmtHz(end.f);
      g.font = `12px ${s.font}`;
      g.textAlign = 'right';
      g.textBaseline = 'middle';
      const tw = g.measureText(text).width;
      g.fillStyle = s.surface;
      g.globalAlpha = 0.8;
      g.fillRect(x1 - 12 - tw - 4, labelY - 8, tw + 8, 16);
      g.globalAlpha = 1;
      g.fillStyle = s.ink;
      g.fillText(text, x1 - 12, labelY);
    }

    if (frame.note) {
      g.font = `11px ${s.font}`;
      g.textAlign = 'right';
      g.textBaseline = 'alphabetic';
      g.fillStyle = s.muted;
      g.fillText(frame.note, x1, y1 - 6);
    }

    this.drawHover(frame, x0, x1, y0, y1);
  }

  drawHover(frame, x0, x1, y0, y1) {
    const { g, tip } = this;
    const s = this.styles;
    if (this.hoverX === null || this.hoverX < x0 || this.hoverX > x1) {
      if (tip) tip.hidden = true;
      return;
    }
    const x = this.hoverX;
    const u = (x - x0) / (x1 - x0);
    g.strokeStyle = s.muted;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, y0);
    g.lineTo(Math.round(x) + 0.5, y1);
    g.stroke();

    const rows = [];
    for (const series of frame.series) {
      const n = series.values.length;
      if (n < 2) continue;
      const f = series.values[Math.round(u * (n - 1))];
      if (f > 0) {
        g.fillStyle = s.surface;
        g.beginPath();
        g.arc(x, this.yOf(f), 6, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = series.color;
        g.beginPath();
        g.arc(x, this.yOf(f), 4, 0, Math.PI * 2);
        g.fill();
      }
      rows.push({ name: series.name, color: series.color, text: f > 0 ? fmtHz(f) : 'silent' });
    }

    if (!tip) return;
    tip.replaceChildren();
    const time = document.createElement('div');
    time.className = 'tip-time';
    time.textContent = (frame.tipTime || frame.tick)(u * frame.span);
    tip.append(time);
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'tip-row';
      const swatch = document.createElement('span');
      swatch.className = 'swatch';
      swatch.style.background = row.color;
      const name = document.createElement('span');
      name.textContent = row.name;
      const value = document.createElement('b');
      value.textContent = row.text;
      line.append(swatch, name, value);
      tip.append(line);
    }
    tip.hidden = false;
    const flip = x > (x0 + x1) / 2;
    tip.style.left = flip ? '' : `${x + 12}px`;
    tip.style.right = flip ? `${this.w - x + 12}px` : '';
    tip.style.top = `${y0 + 4}px`;
  }
}

/** A round tick spacing that gives at most `maxTicks` intervals across `span`. */
export function niceStep(span, maxTicks) {
  const raw = span / Math.max(1, maxTicks);
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) {
    if (m * pow >= raw) return m * pow;
  }
  return 10 * pow;
}
