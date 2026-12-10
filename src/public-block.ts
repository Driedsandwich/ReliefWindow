import { approvalCutoffBps, cells, cellIds, tokyoCells, tokyoRole, weights } from './damage.ts';
import { outcome } from './evidence.ts';

const [flag, meshCode, ...extra] = process.argv.slice(2);
const scored = tokyoCells.find(({ cell }) => cell.mesh_code === meshCode);
if (flag !== '--cell' || extra.length || !scored) {
  console.error('Use npm run blocks:public -- --cell <12-digit mesh in the Kyojima grid>.');
  process.exitCode = 1;
} else {
  const { SHAKE, FRAGILITY, publicScore, eligible } = scored;
  const selected = tokyoRole(meshCode);
  const roles = selected ? [selected.role] : cellIds;
  const cutoff = publicScore === null ? null : Math.ceil((approvalCutoffBps - publicScore) / weights.REPORTS);
  const decisionChangesAtReports = cutoff !== null && cutoff > 0 && cutoff <= 100 ? cutoff : null;
  console.log(JSON.stringify({
    meshCode, SHAKE, FRAGILITY, publicScore, eligibleForSelection: eligible,
    cutoffBps: approvalCutoffBps, decisionChangesAtReports,
    decisionScope: 'Score cutoff only. ClaimGate also requires source quorum.',
    scenarios: roles.map((role) => {
      const REPORTS = cells[role].REPORTS;
      const score = publicScore === null ? null : outcome(publicScore + weights.REPORTS * REPORTS);
      return { demoRole: cellIds.indexOf(role) + 1, REPORTS, score };
    }),
  }, null, 2));
}
