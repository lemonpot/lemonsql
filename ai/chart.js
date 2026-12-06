// Small dependency-free SVG charts (bar, line, pie) for the assistant.

import { h, esc } from './util.js';

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)'];
const W = 720;
const H = 300;
const PAD = { top: 16, right: 16, bottom: 44, left: 58 };

function compact(n) {
  const abs = Math.abs(n);
  if (abs >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
  if (abs >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (abs >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(Math.round(n * 100) / 100);
}

// Axis maximum split in 4 round ticks.
function niceMax(value) {
  if (value <= 0) return 4;
  const raw = value / 4;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp * 4;
}

/**
 * @param {{type: string, x: string, y: string[], title?: string}} spec
 * @param {{columns: {name: string}[], rows: any[][]}} result
 */
export function renderChart(spec, result) {
  const names = result.columns.map((c) => c.name);
  const xi = Math.max(0, names.indexOf(spec.x));
  let ys = (Array.isArray(spec.y) ? spec.y : [spec.y]).map((name) => names.indexOf(name)).filter((i) => i >= 0 && i !== xi);
  if (!ys.length) ys = names.map((_, i) => i).filter((i) => i !== xi && result.rows.some((r) => r[i] !== null && !isNaN(Number(r[i]))));
  const rows = result.rows.slice(0, 200);
  const labels = rows.map((r) => (r[xi] === null ? 'NULL' : String(r[xi])));
  const series = ys.map((i) => ({ name: names[i], values: rows.map((r) => Number(r[i]) || 0) }));

  const wrap = h('div');
  if (!series.length || !rows.length) {
    wrap.append(h('div', { class: 'empty' }, 'No hay datos numéricos para graficar.'));
    return wrap;
  }

  const svg = spec.type === 'pie' ? pie(labels, series[0]) : axes(spec.type === 'line' ? 'line' : 'bar', labels, series);
  wrap.append(h('div', { class: 'chart-wrap', html: svg }));
  const legend = spec.type === 'pie'
    ? labels.slice(0, 12).map((label, i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(label)}</span>`)
    : series.length > 1 ? series.map((s, i) => `<span><i style="background:${COLORS[i % COLORS.length]}"></i>${esc(s.name)}</span>`) : [];
  if (legend.length) wrap.append(h('div', { class: 'chart-legend', html: legend.join('') }));
  return wrap;
}

function axes(type, labels, series) {
  const all = series.flatMap((s) => s.values);
  const max = niceMax(Math.max(0, ...all));
  const min = Math.min(0, ...all) < 0 ? -niceMax(-Math.min(...all)) : 0;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const y = (v) => PAD.top + plotH - ((v - min) / (max - min)) * plotH;
  const n = labels.length;
  const step = plotW / n;
  let out = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">`;

  for (let i = 0; i <= 4; i++) {
    const v = min + ((max - min) * i) / 4;
    out += `<line x1="${PAD.left}" x2="${W - PAD.right}" y1="${y(v)}" y2="${y(v)}" style="stroke:var(--border)" stroke-dasharray="${v === 0 ? '' : '3 3'}"/>`;
    out += `<text x="${PAD.left - 8}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`;
  }

  const every = Math.ceil(n / Math.max(1, Math.floor(plotW / 70)));
  labels.forEach((label, i) => {
    if (i % every) return;
    const text = label.length > 12 ? label.slice(0, 11) + '…' : label;
    out += `<text x="${PAD.left + step * i + step / 2}" y="${H - PAD.bottom + 18}" text-anchor="middle">${esc(text)}</text>`;
  });

  if (type === 'bar') {
    const group = step * 0.76;
    const barW = group / series.length;
    series.forEach((s, si) => {
      s.values.forEach((v, i) => {
        const x = PAD.left + step * i + (step - group) / 2 + barW * si;
        const top = y(Math.max(0, v));
        const height = Math.max(1, Math.abs(y(v) - y(0)));
        out += `<rect x="${x}" y="${top}" width="${Math.max(1, barW - 1)}" height="${height}" rx="${Math.min(4, barW / 4)}" style="fill:${COLORS[si % COLORS.length]}"><title>${esc(labels[i])} · ${esc(s.name)}: ${v.toLocaleString('es')}</title></rect>`;
      });
    });
  } else {
    series.forEach((s, si) => {
      const color = COLORS[si % COLORS.length];
      const points = s.values.map((v, i) => `${PAD.left + step * i + step / 2},${y(v)}`);
      out += `<polyline points="${points.join(' ')}" style="fill:none;stroke:${color};stroke-width:2.2;stroke-linejoin:round;stroke-linecap:round"/>`;
      if (n <= 80) {
        s.values.forEach((v, i) => {
          out += `<circle cx="${PAD.left + step * i + step / 2}" cy="${y(v)}" r="3.2" style="fill:var(--bg-elev);stroke:${color};stroke-width:2"><title>${esc(labels[i])} · ${esc(s.name)}: ${v.toLocaleString('es')}</title></circle>`;
        });
      }
    });
  }
  return out + '</svg>';
}

function pie(labels, serie) {
  const values = serie.values.map((v) => Math.max(0, v));
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const cx = W / 2;
  const cy = H / 2;
  const r = 120;
  const inner = 70;
  let angle = -Math.PI / 2;
  let out = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img">`;
  values.forEach((v, i) => {
    const slice = (v / total) * Math.PI * 2;
    if (slice <= 0) return;
    const end = angle + Math.min(slice, Math.PI * 2 - 0.0001);
    const large = slice > Math.PI ? 1 : 0;
    const p = (rad, radius) => `${cx + Math.cos(rad) * radius},${cy + Math.sin(rad) * radius}`;
    out += `<path d="M${p(angle, r)} A${r},${r} 0 ${large} 1 ${p(end, r)} L${p(end, inner)} A${inner},${inner} 0 ${large} 0 ${p(angle, inner)}Z" style="fill:${COLORS[i % COLORS.length]};stroke:var(--bg-elev);stroke-width:2"><title>${esc(labels[i])}: ${v.toLocaleString('es')} (${((v / total) * 100).toFixed(1)}%)</title></path>`;
    angle = end;
  });
  out += `<text x="${cx}" y="${cy - 2}" text-anchor="middle" style="font-size:20px;font-weight:700;fill:var(--text)">${compact(total)}</text>`;
  out += `<text x="${cx}" y="${cy + 18}" text-anchor="middle">${esc(serie.name)}</text>`;
  return out + '</svg>';
}
