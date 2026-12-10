import tokyo from '../data/tokyo/kyojima-cells.json' with { type: 'json' };
import { ReliefError } from './ledger.ts';

export type DamageSource = 'tokyo-open-data' | 'synthetic';
export const weights = { SHAKE: 50, FRAGILITY: 30, REPORTS: 20 } as const;
export const approvalCutoffBps = 6000;
export const highTierBps = 8000;
export const tokyoRuleVersion = 'tokyo-open-v1';

// East/north cell indexes on a 50 m local grid from the Tokyo Station origin.
export const cells = {
  E000N000: { SHAKE: 96, FRAGILITY: 80, REPORTS: 76 },
  E001N000: { SHAKE: 75, FRAGILITY: 67, REPORTS: 64 },
  E002N000: { SHAKE: 40, FRAGILITY: 65, REPORTS: 45 },
  E003N000: { SHAKE: 71, FRAGILITY: 63, REPORTS: 58 },
} as const;
type SyntheticCellId = keyof typeof cells;
export const cellIds = Object.keys(cells) as SyntheticCellId[];

export function damageSource(value = process.env.DAMAGE_SOURCE): DamageSource {
  if (value === undefined || value === 'tokyo-open-data') return 'tokyo-open-data';
  if (value === 'synthetic') return value;
  throw new ReliefError('DAMAGE_SOURCE must be tokyo-open-data or synthetic.');
}

export function decodeMesh(meshCode: string) {
  const match = /^(\d{2})(\d{2})([0-7])([0-7])(\d)(\d)([01]\d)([01]\d)$/.exec(meshCode);
  if (!match) throw new ReliefError(`Invalid 50 m mesh code ${meshCode}.`);
  // The 1/20 split runs south to north and west to east. This orientation was
  // inferred from intensity smoothness across mesh borders, not an official definition.
  const [, p, q, r, s, t, u, row, col] = match.map(Number);
  const Y = ((p * 8 + r) * 10 + t) * 20 + row;
  const X = ((q * 8 + s) * 10 + u) * 20 + col;
  return { Y, X, sw_lat: Y / 2400, sw_lon: 100 + X / 1600,
    ne_lat: (Y + 1) / 2400, ne_lon: 100 + (X + 1) / 1600 };
}

type TokyoCell = (typeof tokyo.cells)[number];
export const fireproofClasses = ['1001', '1002', '1003', '1011'] as const;
const knownClasses = ['1001', '1002', '1003'] as const;

export function scoreTokyoCell(cell: TokyoCell) {
  const intensity = cell.intensity_tosin_toubu_chokka;
  const byClass = cell.buildings.by_fireproof_class;
  const knownArea = knownClasses.reduce((sum, key) => sum + byClass[key].footprint_area_m2, 0);
  const knownCount = knownClasses.reduce((sum, key) => sum + byClass[key].count, 0);
  const SHAKE = Math.round(Math.min(1, Math.max(0, (intensity - 4.5) / 2)) * 100);
  const share = knownArea > 0 ? byClass['1003'].footprint_area_m2 / knownArea : null;
  const FRAGILITY = share === null ? null : Math.round(100 * byClass['1003'].footprint_area_m2 / knownArea);
  const publicScore = FRAGILITY === null ? null : weights.SHAKE * SHAKE + weights.FRAGILITY * FRAGILITY;
  return { cell, SHAKE, FRAGILITY, share, knownCount, publicScore, eligible: knownCount >= 5 };
}

export const tokyoCells = tokyo.cells.map(scoreTokyoCell);
export const tokyoGrid = tokyoCells.map(({ cell, publicScore }) =>
  ({ cellId: cell.mesh_code, row: cell.row, col: cell.col, publicScore }));

export function selectTokyoCells(scored: readonly ReturnType<typeof scoreTokyoCell>[] = tokyoCells) {
  const ranked = scored.filter((cell) => cell.eligible).map((cell) => {
    if (cell.publicScore === null || cell.FRAGILITY === null) {
      throw new ReliefError(`Missing known-class footprint area for ${cell.cell.mesh_code}.`);
    }
    return { ...cell, publicScore: cell.publicScore, FRAGILITY: cell.FRAGILITY };
  }).sort((a, b) => b.publicScore - a.publicScore || a.cell.mesh_code.localeCompare(b.cell.mesh_code));
  if (ranked.length < 4) throw new ReliefError('Too few eligible Tokyo mesh cells.');
  return [ranked[0], ranked[1], ranked.at(-1)!, ranked[2]];
}

const roles = selectTokyoCells().map((scored, index) => {
  const { mesh_code: meshCode, intensity_tosin_toubu_chokka: intensity, buildings } = scored.cell;
  const byClass = buildings.by_fireproof_class;
  const REPORTS = cells[cellIds[index]].REPORTS;
  return {
    meshCode, role: cellIds[index], points: { SHAKE: scored.SHAKE, FRAGILITY: scored.FRAGILITY, REPORTS },
    details: {
      meshCode, ruleVersion: tokyoRuleVersion,
      SHAKE: { datasetId: tokyo.header.datasets.SHAKE.id, rawInput: { intensity } },
      FRAGILITY: { datasetId: tokyo.header.datasets.FRAGILITY.id, rawInput: {
        areasByClass: Object.fromEntries(fireproofClasses.map((key) => [key, byClass[key].footprint_area_m2])),
        countsByClass: Object.fromEntries(fireproofClasses.map((key) => [key, byClass[key].count])),
      } },
      REPORTS: { datasetId: 'reliefwindow/synthetic-reports-v1', rawInput: { points: REPORTS } },
    },
  };
});

export const tokyoRole = (cellId: string) => roles.find(({ meshCode }) => meshCode === cellId);
export function syntheticCellId(cellId: string) {
  return cellIds.find((id) => id === cellId) ?? tokyoRole(cellId)?.role;
}
export function getCellIds(source = damageSource()) {
  return source === 'synthetic' ? cellIds : roles.map(({ meshCode }) => meshCode);
}
