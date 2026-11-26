const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    node.setAttribute(key, String(val));
  }
  if (text !== null) node.textContent = text;
  return node;
}

export function renderDiurnalSVGChart(container, data, selectedHourIndex, onSelectHour) {
  if (!container || !data.length) return;
  const width = 680;
  const height = 240;
  const padLeft = 38;
  const padRight = 24;
  const padTop = 22;
  const padBottom = 34;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const maxPm = Math.max(120, ...data.map((d) => d.pm2_5)) * 1.12;
  const maxWind = Math.max(20, ...data.map((d) => d.wind_speed_10m)) * 1.15;
  const barStep = chartW / data.length;
  const barW = Math.max(12, barStep * 0.66);

  const svg = svgEl('svg', {
    role: 'img',
    'aria-label': '24-hour PM2.5 and wind dispersion bar chart',
    viewBox: `0 0 ${width} ${height}`,
    class: 'w-full h-auto select-none',
  });

  [0, 0.25, 0.5, 0.75, 1].forEach((lvl) => {
    const y = padTop + chartH - lvl * chartH;
    svg.appendChild(svgEl('line', {
      x1: padLeft,
      y1: y,
      x2: width - padRight,
      y2: y,
      stroke: '#ECE9E1',
      'stroke-dasharray': '3,3',
    }));
    svg.appendChild(svgEl('text', {
      x: padLeft - 6,
      y: y + 4,
      'text-anchor': 'end',
      fill: '#475569',
      'font-size': 10,
      'font-family': 'JetBrains Mono',
    }, String(Math.round(lvl * maxPm))));
  });

  const windPoints = [];
  data.forEach((d, idx) => {
    const x = padLeft + idx * barStep + (barStep - barW) / 2;
    const barH = Math.max(6, (d.pm2_5 / maxPm) * chartH);
    const y = padTop + chartH - barH;
    const fill = d.status === 'safe' ? '#10B981' : d.status === 'sealed' ? '#EF4444' : '#F59E0B';
    const isSelected = idx === selectedHourIndex;
    const wx = padLeft + idx * barStep + barStep / 2;
    const wy = padTop + chartH - (d.wind_speed_10m / maxWind) * chartH;
    windPoints.push(`${wx.toFixed(1)},${wy.toFixed(1)}`);
    const hr = new Date(d.time).getHours();
    const hrLabel = hr === 0 ? '12a' : hr === 12 ? '12p' : hr > 12 ? `${hr - 12}p` : `${hr}a`;

    const group = svgEl('g', {
      class: 'cursor-pointer hour-bar-group',
      tabindex: 0,
      role: 'button',
      'aria-label': `Hour ${hrLabel}, PM2.5 ${d.pm2_5} µg/m³, wind ${d.wind_speed_10m} km/h`,
    });
    const rectAttrs = {
      x,
      y,
      width: barW,
      height: barH,
      rx: 4,
      fill,
      opacity: isSelected ? '1' : '0.85',
    };
    if (isSelected) {
      rectAttrs.stroke = '#14171A';
      rectAttrs['stroke-width'] = '2.5';
    }
    group.appendChild(svgEl('rect', rectAttrs));

    if (d.isSafeWindow) {
      group.appendChild(svgEl('circle', { cx: wx, cy: padTop - 8, r: 3, fill: '#10B981' }));
    }
    if (idx % 2 === 0) {
      group.appendChild(svgEl('text', {
        x: wx,
        y: height - 10,
        'text-anchor': 'middle',
        fill: isSelected ? '#14171A' : '#475569',
        'font-weight': isSelected ? '700' : '500',
        'font-size': 10,
        'font-family': 'JetBrains Mono',
      }, hrLabel));
    }

    group.addEventListener('click', () => onSelectHour(idx));
    group.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelectHour(idx);
      }
    });
    svg.appendChild(group);
  });

  svg.appendChild(svgEl('polyline', {
    fill: 'none',
    stroke: '#14171A',
    'stroke-width': '2.2',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    points: windPoints.join(' '),
  }));

  container.replaceChildren(svg);
}
