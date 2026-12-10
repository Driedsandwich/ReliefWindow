import type { TxRecord } from './ledger.ts';
import type { AttackName } from './replay.ts';

const labels = {
  quorum: { en: 'Testnet rejected one signature. Two are required.', ja: 'サーバーが拒否：署名は2件必要' },
  destination: { en: 'Testnet rejected the extra recipient field', ja: 'サーバーが拒否：完了時に受取先は指定不可' },
  submit: { en: 'Testnet rejected the submission', ja: 'サーバーが送信を拒否' },
  refused: { en: 'Refused by the ledger', ja: '台帳が拒否' },
  paid: { en: 'Paid only to the fixed resident', ja: '固定された住民だけに支払い' },
  paidReplay: { en: 'Paid only to the fixed recipient', ja: '固定された受取人だけに支払い' },
  accepted: { en: 'Accepted by the ledger', ja: '台帳が受理' },
  recorded: { en: 'Result recorded', ja: '結果を記録' },
  missing: { en: 'No recorded result', ja: '記録された結果なし' },
};

export function attackCheck(attack: AttackName, transaction?: TxRecord, replay = false) {
  const result = transaction?.result ?? null;
  const validated = transaction?.validated ?? null;
  const outcome = () => {
    if (!result) return labels.missing;
    if (!validated) {
      if (attack === 'single-source-approval' && result === 'tefBAD_QUORUM') return labels.quorum;
      if (attack === 'redirect-escrow' && result === 'invalidTransaction') return labels.destination;
      return labels.submit;
    }
    if (result === 'tesSUCCESS') {
      if (attack === 'operator-finish') return replay ? labels.paidReplay : labels.paid;
      return labels.accepted;
    }
    return result.startsWith('tec') ? labels.refused : labels.recorded;
  };
  return {
    attack, result, validated, outcome: outcome(), replay,
    ledgerIndex: validated ? transaction?.ledgerIndex ?? null : null,
    txLink: validated ? transaction?.explorer ?? null : null,
  };
}
