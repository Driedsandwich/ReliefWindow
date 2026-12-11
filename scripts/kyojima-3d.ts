// Build docs/kyojima-3d/index.html: a self-contained 3D view of the 36 Kyojima blocks.
// Scores come from src/damage.ts (the same code the demo uses), buildings from
// data/tokyo/kyojima-buildings.json (PLATEAU footprints and measured heights), and what
// the ledger did from the recorded RLUSD run in docs/rlusd-full/run.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tokyoCells, tokyoRole } from '../src/damage.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const geometry = read('data/tokyo/kyojima-buildings.json');
const header = read('data/tokyo/kyojima-cells.json').header;
const runDir = 'docs/rlusd-full/run';
const report = read(`${runDir}/demo_report.json`);
const evidence = read(`${runDir}/evidence/tokyo.json`);
const audit = report.audit;

const donorName: Record<string, string> = { gov: 'gov', prefecture: 'prefecture', ngo: 'ngo' };
const residents = new Map<string, string>();
for (const [role, address] of Object.entries(report.addresses as Record<string, string>)) {
  if (/^resident\d$/.test(role)) residents.set(address, role);
}

type Grant = { donor: string; amount: string; weather: boolean; state: string; ledger: number; hash: string };
const grantsByResident = new Map<string, Grant[]>();
for (const { role, escrows } of audit.perDonor) {
  for (const escrow of escrows) {
    const resident = residents.get(escrow.destination);
    if (!resident || !escrow.settlement) continue;
    const list = grantsByResident.get(resident) ?? [];
    list.push({
      donor: donorName[role] ?? role, amount: escrow.amount, weather: Boolean(escrow.condition),
      state: escrow.state, ledger: escrow.settlement.ledgerIndex, hash: escrow.settlement.hash,
    });
    grantsByResident.set(resident, list);
  }
}

const approvals = new Map<string, { hash: string; signers: number }>(
  (report.approvals as { cellId: string; signers: string[]; tx: string }[])
    .map(({ cellId, signers, tx }) => [cellId, { hash: tx, signers: signers.length }]));

const cards = new Map<string, { score: number; decision: string; tier: string; reports: number }>(
  (evidence.cards as { cellId: string; scoreBps: number; decision: string; tier: string;
    inputs: { reading: { source: string; value: number } }[] }[])
    .map((card) => [card.cellId, {
      score: card.scoreBps / 100, decision: card.decision, tier: card.tier,
      reports: card.inputs.find(({ reading }) => reading.source === 'REPORTS')!.reading.value,
    }]));

const ledgerCards = new Map<string, { opened: boolean; reason: string; signers: number }>(
  (audit.blockCards as { cellId: string; opened: boolean; reason: string; approvalAttempt?: { source: string } }[])
    .map((card) => [card.cellId, {
      opened: card.opened, reason: card.reason,
      signers: card.opened ? approvals.get(card.cellId)?.signers ?? 0 : card.approvalAttempt ? 1 : 0,
    }]));

const claims = (audit.claims as { cellId: string; resident: string; hash: string; ledgerIndex: number; duplicateOf: string | null }[])
  .filter(({ duplicateOf }) => !duplicateOf);

const blocks = tokyoCells.map(({ cell, SHAKE, FRAGILITY, publicScore, eligible, knownCount }) => {
  const card = cards.get(cell.mesh_code);
  const claim = claims.find(({ cellId }) => cellId === cell.mesh_code);
  const resident = claim ? residents.get(claim.resident) : undefined;
  return {
    code: cell.mesh_code, id: cell.mesh_code.slice(-4), row: cell.row, col: cell.col,
    box: geometry.blocks[cell.mesh_code], intensity: cell.intensity_tosin_toubu_chokka,
    buildings: cell.buildings.count, knownCount, eligible,
    SHAKE, FRAGILITY, publicPoints: publicScore === null ? null : publicScore / 100,
    demo: card ? {
      role: tokyoRole(cell.mesh_code)?.role ?? null, ...card, approval: approvals.get(cell.mesh_code) ?? null,
      ledger: ledgerCards.get(cell.mesh_code) ?? null,
      resident: resident && claim ? {
        label: resident, address: claim.resident, claim: { hash: claim.hash, ledger: claim.ledgerIndex },
        grants: grantsByResident.get(resident) ?? [],
      } : null,
    } : null,
  };
});

const data = {
  run: { dir: runDir, startedAt: report.startedAt, snapshot: audit.snapshot.index, asset: audit.asset.name },
  sources: { SHAKE: header.datasets.SHAKE, FRAGILITY: header.datasets.FRAGILITY },
  geometry: geometry.header,
  blocks,
  buildings: geometry.buildings.map(({ cell, h, cls, rings }: { cell: string; h: number; cls: string; rings: number[][][] }) =>
    ({ c: cell.slice(-4), h, k: cls, r: rings })),
};

const template = readFileSync(new URL('scripts/kyojima-3d.page.html', root), 'utf8');
const marker = '/*__DATA__*/null';
if (template.split(marker).length !== 2) throw new Error('The page template needs exactly one data marker.');
const json = JSON.stringify(data).replaceAll('<', '\\u003c');
mkdirSync(new URL('docs/kyojima-3d/', root), { recursive: true });
writeFileSync(new URL('docs/kyojima-3d/index.html', root), template.replace(marker, json));
if (blocks.some(({ demo }) => demo && !demo.ledger)) throw new Error('Every block of the run needs its ledger card.');
const opened = blocks.filter(({ demo }) => demo?.ledger?.opened).map(({ id }) => id);
console.log(`blocks ${blocks.length} · buildings ${data.buildings.length} · opened ${opened.join(',')} · residents ${blocks.filter(({ demo }) => demo?.resident).length}`);
