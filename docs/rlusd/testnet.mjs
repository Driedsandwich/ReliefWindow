import { Client } from 'xrpl';

export const endpoint = 'wss://s.altnet.rippletest.net:51233/';
export const faucet = 'https://faucet.altnet.rippletest.net/accounts';
export const asset = {
  currency: '524C555344000000000000000000000000000000',
  issuer: 'rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG',
};
export const roles = ['donor', 'resident', 'operator', 'keeper'];
export const evidenceFile = new URL('./evidence.json', import.meta.url);
export const explorer = hash => `https://testnet.xrpl.org/transactions/${hash}`;
export const rlusd = value => ({ ...asset, value });
export const isRlusd = (amount, value) => amount?.currency === asset.currency &&
  amount.issuer === asset.issuer && amount.value === value;
export const rpcCode = error => error?.data?.error;

export async function openTestnet() {
  const client = new Client(endpoint, { connectionTimeout: 8_000, timeout: 12_000 });
  try {
    await client.connect();
    const { result: { info } } = await client.request({ command: 'server_info' });
    if (info.network_id !== 1) throw new Error('Expected XRPL Testnet network ID 1');
    return client;
  } catch (error) {
    await client.disconnect();
    throw error;
  }
}

export async function ledger(client, ledgerIndex = 'validated') {
  const { result } = await client.request({ command: 'ledger', ledger_index: ledgerIndex, api_version: 2 });
  if (result.validated !== true) throw new Error(`Ledger ${ledgerIndex} is not validated`);
  return {
    ledgerIndex: result.ledger_index,
    ledgerHash: result.ledger_hash,
    closeTime: result.ledger.close_time,
    parentCloseTime: result.ledger.parent_close_time,
  };
}

export async function balance(client, account, ledgerIndex) {
  let marker;
  do {
    const { result } = await client.request({
      command: 'account_lines', account, peer: asset.issuer, ledger_index: ledgerIndex, marker,
    });
    if (result.validated !== true || result.ledger_index !== ledgerIndex) {
      throw new Error(`Expected validated account lines at ledger ${ledgerIndex}`);
    }
    const line = result.lines.find(entry => entry.currency === asset.currency && entry.account === asset.issuer);
    if (line) return line.balance;
    ({ marker } = result);
  } while (marker !== undefined);
  return '0';
}

export async function lookup(client, hash) {
  try {
    const { result } = await client.request({ command: 'tx', transaction: hash, api_version: 2 });
    if (result.validated === true && typeof result.meta?.TransactionResult === 'string') return result;
  } catch (error) {
    if (rpcCode(error) !== 'txnNotFound') throw error;
  }
}

export function createsAccount(tx, address) {
  return tx.meta.AffectedNodes.some(({ CreatedNode }) => CreatedNode?.LedgerEntryType === 'AccountRoot' &&
    CreatedNode.NewFields.Account === address);
}

export function crossesAmm(tx, ammAccount) {
  return tx.meta.AffectedNodes.some(({ ModifiedNode: node }) => {
    if (node?.LedgerEntryType !== 'RippleState' || !node.PreviousFields?.Balance) return false;
    const { LowLimit, HighLimit, Balance } = node.FinalFields;
    return Balance.currency === asset.currency &&
      [LowLimit.issuer, HighLimit.issuer].includes(ammAccount) &&
      [LowLimit.issuer, HighLimit.issuer].includes(asset.issuer);
  });
}
