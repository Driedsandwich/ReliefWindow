import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter/wght.css';
import { commands, languages, messages, type Copy, type Language } from './copy.ts';
import { donors, request, RequestError, stageTransactions, thirdPartyReturn, totals,
  type Attack, type BlockReceipt, type Donor, type LedgerCheck, type Replay, type Ribbon, type Roles,
  type State, type Trust } from './data.ts';
import { Explorer, LedgerPanel } from './ledger-panel.tsx';
import { AppPanel, Counter } from './panels.tsx';
import './style.css';

const query = new URLSearchParams(window.location.search);
const theme = query.get('theme');
document.documentElement.dataset.theme = theme === 'dark' || theme === 'ink' ? theme : 'navy';
if (query.get('layout') === 'm1') document.documentElement.dataset.layout = 'm1';

function Command({ id, copy }: { id: keyof typeof commands; copy: Copy }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'failed'>('ready');
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timeout.current), []);
  async function copyCommand() {
    clearTimeout(timeout.current);
    try {
      await navigator.clipboard.writeText(commands[id]);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
    timeout.current = setTimeout(() => setStatus('ready'), 2500);
  }
  return <div className="command">
    <strong>{copy[id]}</strong>
    <div className="command-box">
      <code>{commands[id]}</code>
      <button type="button" onClick={copyCommand} aria-label={`${copy.copy} · ${copy[id]}`}>
        {status === 'copied' ? copy.copied : copy.copy}
      </button>
    </div>
    <span className="sr-only" role="status">{status === 'copied' ? copy.copied : ''}</span>
    {status === 'failed' && <span role="status">{copy.copyFailed}</span>}
  </div>;
}

function DonorBar({ state, donor, select, copy }: { state?: State; donor: Donor; select: (donor: Donor) => void; copy: Copy }) {
  const amounts = state?.donors.find(({ role }) => role === donor);
  return <section className="strip donor-strip" aria-label={copy.donor}>
    <div className="donor-choice">
      <h2>{copy.donor}</h2>
      <div className="segments" role="group" aria-label={copy.donor}>
        {donors.map((id) => <button type="button" key={id} aria-pressed={id === donor}
          onClick={() => select(id)}>{copy.donors[id]}</button>)}
      </div>
    </div>
    <dl className="donor-totals" aria-live="polite">
      {totals.map((key) => <div key={key}>
        <dt>{copy.totals[key]}</dt><dd>{amounts ? <>{amounts[key]} <small>{state?.asset.name}</small></> : '—'}</dd>
      </div>)}
    </dl>
  </section>;
}

function TimeRibbon({ state, ribbon, copy, failed, retry }: {
  state?: State; ribbon?: Ribbon; copy: Copy; failed: boolean; retry: () => void;
}) {
  const transactions = stageTransactions(state, ribbon);
  return <section className="strip ribbon" aria-labelledby="time-title">
    <div className="ribbon-heading">
      <h2 id="time-title">{copy.ribbon}</h2>
      {ribbon && <span>{copy.ledgerNumber} <strong>{ribbon.snapshot.index}</strong></span>}
    </div>
    {failed && <p className="read-error">{copy.unavailable} <button onClick={retry}>{copy.tryAgain}</button></p>}
    <div className="ribbon-scroll">
      <table>
        <thead><tr><td aria-hidden="true"/>{copy.stages.map((stage, i) => <th key={stage} scope="col">
          <span className={i === copy.stages.length - 1 ? 'return-stage' : ''}>{stage}</span>
        </th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">{copy.txResult}</th>
            {transactions.map((tx, i) => <td key={i}>{tx?.result ? <code>{tx.result}</code> : '—'}</td>)}
          </tr>
          <tr><th scope="row">{copy.txHash}</th>
            {transactions.map((tx, i) => <td key={i}>{tx ? <Explorer href={tx.explorer} copy={copy}
              title={tx.hash} >{tx.hash.slice(0, 8)}</Explorer> : '—'}</td>)}
          </tr>
        </tbody>
      </table>
    </div>
  </section>;
}

type ReadData = { state?: State; trust?: Trust; roles?: Roles; ribbon?: Ribbon };
type ReadKey = keyof ReadData;
const read = {
  state: (signal: AbortSignal) => request<State>('/state', { signal }),
  trust: (signal: AbortSignal) => request<Trust>('/trust', { signal }),
  roles: (signal: AbortSignal) => request<Roles>('/roles', { signal }),
  ribbon: (signal: AbortSignal) => request<Ribbon>('/tx?limit=100', { signal }),
};

function App() {
  const [language, setLanguage] = useState<Language>(query.get('lang') === 'ja' ? 'ja' : 'en');
  const copy = messages[language];
  const [data, setData] = useState<ReadData>({});
  const [readErrors, setReadErrors] = useState<Partial<Record<ReadKey, boolean>>>({});
  const [refresh, setRefresh] = useState(0);
  const retry = () => setRefresh((value) => value + 1);
  const [choice, setChoice] = useState('');
  const selected = choice || data.state?.blocks.find(({ opened }) => opened)?.cellId || data.state?.blocks[0]?.cellId || '';
  const [block, setBlock] = useState<BlockReceipt>();
  const receipt = block?.cellId === selected ? block : data.state?.evidenceCards.find(({ cellId }) => cellId === selected);
  const [donor, setDonor] = useState<Donor>('gov');
  const [pending, setPending] = useState<Attack>();
  const replayInProgress = useRef(false);
  const [latest, setLatest] = useState<Attack>();
  const [results, setResults] = useState<Partial<Record<Attack, LedgerCheck>>>({});
  const [replayError, setReplayError] = useState<{ attack: Attack; kind: 'missingWallets' | 'replayBusy' | 'replayFailed' }>();
  const payButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    const controller = new AbortController();
    setReadErrors({});
    for (const key of Object.keys(read) as ReadKey[]) {
      void read[key](controller.signal)
        .then((value) => setData((previous) => ({ ...previous, [key]: value })))
        .catch(() => {
          if (!controller.signal.aborted) setReadErrors((previous) => ({ ...previous, [key]: true }));
        });
    }
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setBlock(undefined);
    void request<BlockReceipt>(`/block/${encodeURIComponent(selected)}`, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) setBlock(value);
      })
      .catch(() => {
        // /state carries the same verified block receipt and remains visible if its refresh fails.
      });
    return () => controller.abort();
  }, [selected, refresh]);

  async function replay(attack: Attack) {
    if (replayInProgress.current) return;
    replayInProgress.current = true;
    setPending(attack);
    setLatest(undefined);
    setReplayError(undefined);
    try {
      const { transaction, result } = await request<Replay>(`/attack/${attack}`, { method: 'POST' });
      setResults((previous) => ({
        ...previous, [attack]: { attack, result, txLink: transaction.explorer, validated: transaction.validated },
      }));
      setLatest(attack);
    } catch (error) {
      const kind = error instanceof RequestError && error.status === 409 ?
        (error.message.startsWith('Another') ? 'replayBusy' : 'missingWallets') : 'replayFailed';
      setReplayError({ attack, kind });
    } finally {
      setPending(undefined);
      replayInProgress.current = false;
    }
  }

  return <div className="page">
    <header className="masthead">
      <div className="brand">{copy.product}</div>
      <div className="context">{copy.context}</div>
      <div className="language-control segments" role="group" aria-label={copy.language}>
        {languages.map((option) => <button key={option} type="button" aria-pressed={language === option}
          lang={option} onClick={() => setLanguage(option)}>{copy.languages[option]}</button>)}
      </div>
    </header>
    <main>
      <section className="strip hero">
        <h1>{copy.headline}</h1>
        <div className="hero-sub">
          <p>{copy.subline}</p>
          <button type="button" onClick={() => {
            payButton.current?.scrollIntoView({ block: 'nearest' });
            payButton.current?.focus({ preventScroll: true });
          }}>{copy.tryIntro} <span aria-hidden="true">→</span></button>
        </div>
        <p className="motive">{copy.motive}</p>
      </section>
      <div className="dashboard">
        <AppPanel state={data.state} roles={data.roles} receipt={receipt} selected={selected} choose={setChoice}
          copy={copy} lang={language} trust={data.trust} failed={Boolean(readErrors.state || readErrors.roles)}
          loading={!data.state && !readErrors.state} retry={retry}/>
        <Counter roles={data.roles} receipt={receipt} copy={copy} run={replay} busy={pending} payButton={payButton}/>
        <LedgerPanel trust={data.trust} results={results} returnLink={thirdPartyReturn(data.state)?.settlement?.explorer}
          copy={copy} lang={language} run={replay} pending={pending} latest={latest}
          replayError={replayError && { attack: replayError.attack, text: copy[replayError.kind] }}
          failed={Boolean(readErrors.trust)} retry={retry}/>
      </div>
      <section className="strip check-strip" aria-labelledby="check-title">
        <h2 id="check-title">{copy.yourself}</h2>
        <Command id="publicVerifier" copy={copy}/>
        <Command id="keeper" copy={copy}/>
        <p><strong>{copy.independent}</strong><br/>{copy.tamper}</p>
      </section>
      <DonorBar state={data.state} donor={donor} select={setDonor} copy={copy}/>
      <TimeRibbon state={data.state} ribbon={data.ribbon} copy={copy} failed={Boolean(readErrors.ribbon)} retry={retry}/>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
