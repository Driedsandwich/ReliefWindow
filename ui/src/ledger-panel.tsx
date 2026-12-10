import { policyText, type Copy, type Language } from './copy.ts';
import { attackOrder, type Attack, type LedgerCheck, type Trust } from './data.ts';

export function Explorer({ href, copy, children, title }: {
  href: string; copy: Copy; children?: string; title?: string;
}) {
  const valid = /^https:\/\/testnet\.xrpl\.org\/transactions\/[\da-f]{64}\/?$/i.test(href);
  if (!valid) return null;
  return <a className="explorer" href={href} target="_blank" rel="noreferrer" title={title ?? copy.explorerName}>
    {children ?? copy.explorer} <span aria-hidden="true">↗</span>
  </a>;
}

export function LedgerPanel({ trust, results, settlement, copy, lang, run, pending, latest, replayError,
  failed, retry }: {
  trust?: Trust; results: Partial<Record<Attack, LedgerCheck>>; settlement?: { explorer: string; ledgerIndex: number }; copy: Copy; lang: Language;
  run: (attack: Attack) => void; pending?: Attack; latest?: Attack; replayError?: { attack: Attack; text: string };
  failed: boolean; retry: () => void;
}) {
  const checks = [...(trust?.ledgerEnforced ?? [])].sort((a, b) => attackOrder.indexOf(a.attack) - attackOrder.indexOf(b.attack));
  const keeper = <li className="ledger-row keeper-row" key="keeper">
    <div>
      <h3>{settlement ? copy.returned : copy.keeperPending}</h3>
      <div className="row-detail">
        <span>{copy.returnedCase}</span>
        {settlement && <span className="transaction-result"><code>tesSUCCESS</code>
          <small className="result-location">{`${copy.rowLedger} ${settlement.ledgerIndex}`}</small></span>}
      </div>
    </div>
    {settlement && <Explorer href={settlement.explorer} copy={copy}/>}
  </li>;
  return <section className="panel ledger-panel" aria-labelledby="ledger-title" id="ledger-panel">
    <h2 className="panel-heading" id="ledger-title">{copy.ledger}</h2>
    {failed && <p className="read-error">{copy.unavailable} <button onClick={retry}>{copy.tryAgain}</button></p>}
    <ul className="ledger-rows">
      {checks.map((item) => {
        const { attack, result, txLink, validated, ledgerIndex, outcome, replay } = results[item.attack] ?? item;
        const busy = pending === attack;
        const fixture = attack === 'operator-finish' && replay;
        return <li className={`ledger-row ${latest === attack ? 'replayed' : ''}`} key={attack} data-case={attack}>
          <div className="row-text">
            <h3>{outcome[lang]}</h3>
            <div className="row-detail">
              <span>{fixture ? copy.fixture : copy.cases[attack]}</span>
              {result && <span className="transaction-result">
                <code>{result}</code>
                {validated && ledgerIndex !== null && <small className="result-location">{`${copy.rowLedger} ${ledgerIndex}`}</small>}
                {validated === false && <small className="result-location">{copy.notInLedger}</small>}
              </span>}
            </div>
          </div>
          <div className="row-actions">
            <button type="button" aria-label={`${copy.replay} · ${copy.cases[attack]}`} onClick={() => run(attack)}
              aria-disabled={Boolean(pending)} aria-busy={busy}>
              {busy && <span className="spinner" aria-hidden="true"/>}{copy.replay}
            </button>
            {validated && txLink && <Explorer href={txLink} copy={copy}/>}
          </div>
          {replayError?.attack === attack && <p className="replay-error" role="alert">{replayError.text}</p>}
        </li>;
      }).flatMap((row, i) => i === 3 ? [row, keeper] : [row])}
      {checks.length < 4 && keeper}
    </ul>
    <aside className="trust-card">
      <h3>{copy.trust}</h3>
      <ul>{trust?.stillTrusted.map((item) => <li key={item}>{policyText(item, lang)}</li>)}</ul>
    </aside>
    <span className="sr-only" role="status">{pending ? `${copy.submitting} · ${copy.cases[pending]}` :
      latest && results[latest] ? `${copy.latest} · ${results[latest]?.outcome[lang]} · ${results[latest]?.result}` : ''}</span>
  </section>;
}
