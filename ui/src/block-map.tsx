import { useId, type ReactNode } from 'react';
import type { Copy } from './copy.ts';
import type { Block, PublicGrid } from './data.ts';

function coordinate(label: string) {
  return Number(label.slice(1)) * ('WS'.includes(label[0]) ? -1 : 1);
}

function axis(value: number, positive: string, negative: string) {
  return `${value < 0 ? negative : positive}${String(Math.abs(value)).padStart(3, '0')}`;
}

export function BlockMap({ blocks, publicGrid, selected, choose, copy, notice }: {
  blocks: Block[]; publicGrid?: PublicGrid; selected: string; choose: (id: string) => void; copy: Copy; notice?: ReactNode;
}) {
  const pattern = useId();
  const mapTitle = publicGrid ? copy.publicMapTitle : copy.mapTitle;
  const byId = new Map(publicGrid?.map((cell) => [cell.cellId, cell]));
  const positions = blocks.flatMap((block) => {
    const mesh = byId.get(block.cellId);
    if (mesh) return [{ block, east: mesh.col, north: mesh.row }];
    const match = /^([EW]\d+)([NS]\d+)$/.exec(block.cellId);
    return match ? [{ block, east: coordinate(match[1]), north: coordinate(match[2]) }] : [];
  });
  const minEast = publicGrid ? 0 : Math.min(-1, ...positions.map(({ east }) => east));
  const maxEast = publicGrid ? Math.max(...publicGrid.map(({ col }) => col)) : Math.max(minEast + 4, ...positions.map(({ east }) => east));
  const minNorth = publicGrid ? 0 : Math.min(-2, ...positions.map(({ north }) => north));
  const maxNorth = publicGrid ? Math.max(...publicGrid.map(({ row }) => row)) : Math.max(2, ...positions.map(({ north }) => north));
  const eastAxis = Array.from({ length: maxEast - minEast + 1 }, (_, i) => minEast + i);
  const northAxis = Array.from({ length: maxNorth - minNorth + 1 }, (_, i) => maxNorth - i);
  const size = 32;
  const width = eastAxis.length * size;
  const height = northAxis.length * size;
  const selectedBlocks = new Set(blocks.map(({ cellId }) => cellId));
  const scores = publicGrid?.flatMap(({ publicScore }) => publicScore === null ? [] : [publicScore]) ?? [];
  const minimumScore = Math.min(...scores);
  const scoreRange = Math.max(1, Math.max(...scores) - minimumScore);

  return <div className="map-band" data-public={publicGrid ? '' : undefined}>
    <div className="resident-icon" aria-hidden="true">
      <svg viewBox="0 0 80 86" fill="none">
        <path d="M4 83Q6 62 27 57h26q21 5 23 26Z" className="icon-jacket"/>
        <path d="m25 60 15 17 15-17M16 38v9q2 16 24 20 22-4 24-20v-9" className="icon-face"/>
        <path d="M11 34C13 16 24 5 40 5s27 11 29 29M9 33h62l3 7H6l3-7ZM40 13v13m-6-6h12" className="icon-line"/>
        <circle cx="30" cy="47" r="2.3" className="icon-eye"/>
        <circle cx="50" cy="47" r="2.3" className="icon-eye"/>
        <path d="M35 54q5 5 10 0" className="icon-line"/>
      </svg>
    </div>
    <div className="map-main">
      <h3>{mapTitle}</h3>
      <div className="map-plot">
        <div className="axis-north" style={{ gridTemplateRows: `repeat(${northAxis.length}, 1fr)` }} aria-hidden="true">
          {northAxis.map((i) => <span key={i}>{publicGrid ? i : axis(i, 'N', 'S')}</span>)}
        </div>
        <svg viewBox={`0 0 ${width} ${height}`} aria-label={mapTitle}>
          <defs>
            <pattern id={pattern} width="7" height="7" patternUnits="userSpaceOnUse">
              <path className="map-hatch" d="M-2 2 2-2M0 7 7 0M5 9 9 5" />
            </pattern>
          </defs>
          <rect className="map-base" width={width} height={height} />
          {publicGrid?.filter(({ cellId }) => !selectedBlocks.has(cellId)).map(({ cellId, row, col, publicScore }) => (
            <rect key={cellId} className="map-public-score" x={col * size} y={(maxNorth - row) * size}
              width={size} height={size} fillOpacity={publicScore === null ? .035 : .08 + .22 * (publicScore - minimumScore) / scoreRange}>
              <title>{cellId} · {copy.publicScore} {publicScore ?? '—'}</title>
            </rect>
          ))}
          <path className="map-grid" aria-hidden="true" d={[
            ...eastAxis.slice(1).map((_, i) => `M${(i + 1) * size} 0v${height}`),
            ...northAxis.slice(1).map((_, i) => `M0 ${(i + 1) * size}h${width}`),
          ].join(' ')} />
          {positions.map(({ block, east, north }) => {
            const { cellId, opened } = block;
            const active = cellId === selected;
            return <g key={cellId} transform={`translate(${(east - minEast) * size} ${(maxNorth - north) * size})`}
              className={`map-cell ${opened ? 'map-open' : 'map-closed'}`}
              data-open={opened} data-cell={cellId} role="button" tabIndex={0} aria-pressed={active}
              aria-label={`${cellId} · ${opened ? copy.open : copy.closed}`}
              onClick={() => choose(cellId)} onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                choose(cellId);
              }}>
              <rect className="cell-fill" x=".5" y=".5" width="31" height="31"/>
              {!opened && <rect aria-hidden="true" x="1" y="1" width="30" height="30" fill={`url(#${pattern})`}/>}
              {opened ? <circle className="cell-mark" cx="16" cy="16" r="3.5"/> :
                <path className="cell-mark" d="M11 16h10" />}
              <rect className="cell-selection" x="1.8" y="1.8" width="28.4" height="28.4" />
            </g>;
          })}
        </svg>
        <div className="axis-east" style={{ gridTemplateColumns: `repeat(${eastAxis.length}, 1fr)` }} aria-hidden="true">
          {eastAxis.map((i) => <span key={i}>{publicGrid ? i : axis(i, 'E', 'W')}</span>)}
        </div>
      </div>
    </div>
    <div className="map-summary">
      <ul className="map-legend">
        <li><i className="legend-open"/><div><strong>{copy.open}</strong><br/>{copy.openHelp}</div></li>
        <li><i className="legend-closed"/><div><strong>{copy.closed}</strong><br/>{copy.closedHelp}</div></li>
        <li><i className="legend-selected"/><div><strong>{copy.selected}</strong><br/><span className="block-id">{selected || '—'}</span></div></li>
      </ul>
      {notice}
    </div>
  </div>;
}
