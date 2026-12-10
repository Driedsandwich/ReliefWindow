import type { Ref } from 'react';
import { BlockMap } from './block-map.tsx';
import { policyText, type Copy, type Language } from './copy.ts';
import { sources, type Attack, type BlockReceipt, type Roles, type Source, type State, type Trust } from './data.ts';

const score = (bps: number) => String(bps / 100);
const sourceAt = (roles: Roles | undefined, account: string) =>
  sources.find((source) => roles?.rows.some((row) => row.role === `Source ${source}` && row.account === account));

function ClosedReason({ card, copy }: { card: BlockReceipt; copy: Copy }) {
  const { reason, scoreBps, cutoffBps, approvalAttempt, sourceQuorum } = card;
  const whyBelow = card.tokyoData ? copy.publicWhyBelow : copy.whyBelow;
  const why = reason === 'below-cutoff' ? whyBelow(score(scoreBps), score(cutoffBps)) :
    reason === 'single-source' && approvalAttempt ?
      copy.whySingle(score(scoreBps), score(cutoffBps), copy.sources[approvalAttempt.source],
        sourceQuorum.additionalSources.map((source) => copy.sources[source]).join(' / ')) :
      copy.whyNoApproval(score(scoreBps), score(cutoffBps));
  return <aside className="why-closed">
    <h3>{copy.whyClosed}</h3>
    <p>{why}</p>
  </aside>;
}

function BlockEvidence({ card, roles, copy }: { card: BlockReceipt; roles?: Roles; copy: Copy }) {
  const { cellId, scoreBps, cutoffBps, approval, approvalAttempt, tokyoData } = card;
  const areas = tokyoData?.FRAGILITY.rawInput.areasByClass;
  const share = areas && 100 * areas['1003'] / (areas['1001'] + areas['1002'] + areas['1003']);
  const signer = (source: Source) => copy.sources[source];
  const signers = approval?.signers.map((account) => {
    const source = sourceAt(roles, account);
    return <a href={approval.explorer} key={account} title={account} target="_blank" rel="noreferrer">
      {source ? signer(source) : `${account.slice(0, 8)}…`}
    </a>;
  });

  return <div className="block-evidence">
    <div className="evidence-card">
      <h3>{copy.evidence} <span className="block-id">{cellId}</span></h3>
      {tokyoData && <div className="public-inputs">
        <dl>
          <div><dt>{copy.intensity}</dt><dd>{tokyoData.SHAKE.rawInput.intensity.toFixed(3)}</dd></div>
          <div><dt>{copy.footprintShare}</dt><dd>{share?.toFixed(2)}%</dd></div>
        </dl>
        <small>{copy.dataSources}</small>
      </div>}
      <table>
        <thead className="sr-only"><tr><th>{copy.evidence}</th><th>{tokyoData ? copy.publicReading : copy.reading}</th><th>{copy.weighted}</th></tr></thead>
        <tbody>
          {card.inputs.map(({ reading, anchor, signature }) => <tr key={reading.source}>
            <th scope="row">
              <a href={`https://testnet.xrpl.org/transactions/${anchor}`} title={signature}
                target="_blank" rel="noreferrer">{signer(reading.source)} <span aria-hidden="true">↗</span></a>
            </th>
            <td>{reading.value} × {card.weights[reading.source]}%</td>
            <td>= {(reading.value * card.weights[reading.source] / 100).toFixed(1)}</td>
          </tr>)}
          <tr className="evidence-total">
            <th scope="row">{copy.total}</th><td>{copy.cutoff} {score(cutoffBps)}</td><td>{score(scoreBps)}</td>
          </tr>
        </tbody>
      </table>
      <div className="without-scores">
        <h4>{copy.leaveOneOut}</h4>
        <dl>{sources.map((source) => <div key={source}>
          <dt>{signer(source)}</dt><dd>{score(card.withoutSource[source].scoreBps)}</dd>
        </div>)}</dl>
      </div>
      <div className="evidence-signers">
        <strong>{approvalAttempt ? copy.attemptSigner : copy.signers}</strong>
        <span>{signers?.length ? signers : approvalAttempt ?
          <span>{signer(approvalAttempt.source)}</span> :
          copy.noSigners}</span>
      </div>
    </div>
  </div>;
}

export function AppPanel({ state, roles, receipt, selected, choose, copy, lang, trust, loading, failed, retry }: {
  state?: State; roles?: Roles; receipt?: BlockReceipt; selected: string; choose: (id: string) => void;
  copy: Copy; lang: Language; trust?: Trust; loading: boolean; failed: boolean; retry: () => void;
}) {
  const closedReason = receipt && !receipt.opened ? <ClosedReason card={receipt} copy={copy}/> : undefined;
  return <section className="panel app-panel" aria-labelledby="app-title">
    <h2 className="panel-heading" id="app-title">{copy.appTitle}</h2>
    <div className="app-content">
      <BlockMap blocks={state?.blocks ?? []} publicGrid={state?.publicGrid} selected={selected} choose={choose} copy={copy}
        notice={state?.publicGrid ? closedReason : undefined}/>
      {failed && <p className="read-error">{copy.unavailable} <button onClick={retry}>{copy.tryAgain}</button></p>}
      {!state?.publicGrid && closedReason}
      <div className="app-proof">
        {receipt ? <BlockEvidence card={receipt} roles={roles} copy={copy}/> :
          <p className="read-status" role="status">{loading ? copy.loading : !failed && copy.noBlocks}</p>}
        <aside className="software">
          <h3>{copy.software}</h3>
          <ul>{trust?.appEnforced.map((item) => <li key={item}>{policyText(item, lang)}</li>)}</ul>
        </aside>
      </div>
    </div>
  </section>;
}

function KeyIcon() {
  return <svg className="key-icon" viewBox="0 0 40 28" aria-hidden="true">
    <circle cx="28" cy="8.5" r="6.5" fill="none" stroke="currentColor" strokeWidth="3.7"/>
    <path d="m23 13-14 13-4-4 13-13 3 3-5 5 2 2" fill="currentColor"/>
  </svg>;
}

const sealPoints = Array.from({ length: 96 }, (_, step) => {
  const theta = (step / 96) * 2 * Math.PI;
  const radius = 45 + 2 * Math.cos(12 * theta);
  return `${(51 + radius * Math.cos(theta)).toFixed(2)},${(51 + radius * Math.sin(theta)).toFixed(2)}`;
}).join(' ');

export function Counter({ roles, receipt, copy, run, busy, payButton }: {
  roles?: Roles; receipt?: BlockReceipt; copy: Copy; run: (name: Attack) => void;
  busy?: Attack; payButton: Ref<HTMLButtonElement>;
}) {
  const audited = roles?.passed;
  const opened = receipt?.opened;
  return <section className="panel counter-panel" aria-labelledby="window-title">
    <h2 id="window-title">{copy.window}</h2>
    <div className="window">
      <div className="window-head" aria-hidden="true">
        <div className="speaker"><i/><i/><i/></div>
      </div>
      <div className="window-glass">
        <ul className="keys">
          {sources.map((source) => {
            const role = roles?.rows.find((entry) => entry.role === `Source ${source}`);
            return <li key={source} className="key-slot" title={role?.account}>
              {role ? <KeyIcon/> : <span className="empty-key" aria-hidden="true"/>}
              <span>{copy.sourceKeys[source]}</span>
            </li>;
          })}
          <li className="key-slot empty-slot" title={roles?.operator}>
            <i className="empty-key" aria-hidden="true"/><span>{copy.operator}</span>
            {audited !== undefined && <span className={`audit-mark ${audited ? '' : 'audit-failed'}`}
              title={audited ? copy.audited : copy.auditFailed}>
              <span aria-hidden="true">{audited ? '✓' : '!'}</span>
              <span className="sr-only">{audited ? copy.audited : copy.auditFailed}</span>
            </span>}
          </li>
        </ul>
        <div key={receipt?.cellId} className={`signing-flow ${opened ? 'approved' : ''}`}>
          <div className="signed-arrow">{receipt?.tokyoData ? copy.publicSigned : copy.signed}</div>
          <div className="seal">
            <svg viewBox="0 0 102 125" aria-hidden="true">
              <path className="seal-ribbons" d="M21 68 8 112l14-4 9 12 19-39M80 68l14 44-14-4-9 12-20-39"/>
              <polygon className="seal-border" points={sealPoints}/>
            </svg>
            <strong>{copy.quorum}<br/>{copy.approval}</strong>
          </div>
        </div>
      </div>
    </div>
    <div className="pay-mechanism">
      <div className="pay-rail" aria-hidden="true"><i/><i/></div>
      <button type="button" className="pay-button" ref={payButton} onClick={() => run('operator-finish')}
        aria-disabled={Boolean(busy)} aria-busy={busy === 'operator-finish'} title={copy.replayFixture}>
        {busy === 'operator-finish' && <span className="spinner" aria-hidden="true"/>}{copy.pay}
      </button>
      <strong className="fixed-recipient">{copy.fixed}</strong>
    </div>
    <p className="push-label">{copy.push}</p>
  </section>;
}
