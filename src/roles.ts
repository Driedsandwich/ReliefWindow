import { LedgerEntry, type Client } from 'xrpl';
import { donors, sources } from './accounts.ts';
import { assetFor } from './currency.ts';
import type { Mode } from './currency.ts';
import type { PublicEvidence } from './demo.ts';
import { accountObjects, ledgerHead, ReliefError } from './ledger.ts';
import { escrowKey, readEvents } from './trail.ts';

export async function auditRoles(client: Client, evidence: PublicEvidence, mode: Mode = 'B') {
  const { addresses, startLedger, weatherMarket } = evidence;
  const { operator, gate, authority } = addresses;
  const asset = assetFor(mode, addresses.issuer);
  const issuer = asset.issuer;
  if (!operator) throw new ReliefError('This evidence predates the distinct operator wallet. Run the current demo.');
  const snapshot = await ledgerHead(client);
  const donorAccounts = donors.map((role) => addresses[role]);
  const protectedAccounts = [...new Set([gate, issuer, authority, ...donorAccounts, ...sources.map((source) => addresses[source])])];
  const [events, objects, accountInfo, { result: origin }] = await Promise.all([
    readEvents(client, [...new Set([...Object.values(addresses), ...(weatherMarket ? [weatherMarket.buyer] : [])])],
      startLedger.index, snapshot.index),
    accountObjects(client, gate, snapshot.index),
    Promise.all([...new Set([operator, ...protectedAccounts])].map(async (account) => {
      const { result } = await client.request({
        command: 'account_info', account, ledger_index: snapshot.index, signer_lists: true, api_version: 2,
      });
      return [account, result] as const;
    })),
    client.request({ command: 'ledger', ledger_index: startLedger.index, api_version: 2 }),
  ]);
  const info = new Map(accountInfo);
  const root = info.get(gate)!.account_data;
  const masterDisabled = Boolean(root.Flags & LedgerEntry.AccountRootFlags.lsfDisableMaster);
  const signerList = objects.find((entry) => entry.LedgerEntryType === 'SignerList');
  const signers = signerList?.SignerEntries.map(({ SignerEntry }) => SignerEntry) ?? [];
  const credentialIssuers = new Set(objects.flatMap((entry) =>
    entry.LedgerEntryType === 'DepositPreauth' ? (entry.AuthorizeCredentials ?? []).map(({ Credential }) => Credential.Issuer) : [],
  ));
  const escrows: { owner: string; destination: string; explorer: string }[] = [];
  const escrowIssuers = new Set<string>();
  const cancelSubmitters = new Set<string>();
  const fulfillmentSubmitters = new Set<string>();
  const operatorFinishes = [];
  const creations = new Map<string, { owner: string; destination: string; condition?: string }>();
  for (const { transaction: tx, meta, explorer } of events) {
    if (tx.TransactionType === 'EscrowFinish' && tx.Fulfillment && creations.get(escrowKey(tx)!)?.condition &&
        (meta.TransactionResult === 'tesSUCCESS' || tx.Account === operator)) fulfillmentSubmitters.add(tx.Account);
    if (meta.TransactionResult !== 'tesSUCCESS') continue;
    if (tx.TransactionType === 'CredentialCreate' && Buffer.from(tx.CredentialType, 'hex').toString().startsWith('RES:')) {
      credentialIssuers.add(tx.Account);
    }
    const key = escrowKey(tx);
    if (tx.TransactionType === 'EscrowCreate' && key && (donorAccounts.includes(tx.Account) || tx.Account === operator)) {
      if (typeof tx.Amount === 'object' && 'issuer' in tx.Amount) escrowIssuers.add(tx.Amount.issuer);
      const entry = { owner: tx.Account, destination: tx.Destination, condition: tx.Condition };
      creations.set(key, entry);
      escrows.push({ owner: entry.owner, destination: entry.destination, explorer });
    }
    const escrow = key && creations.get(key);
    if (tx.TransactionType === 'EscrowFinish' && tx.Account === operator && escrow &&
        !escrow.condition) operatorFinishes.push(explorer);
    if (tx.TransactionType === 'EscrowCancel' && escrow) cancelSubmitters.add(tx.Account);
  }

  const checks = [
    ['Evidence origin', origin.ledger_hash === startLedger.hash,
      'The evidence start hash must match Testnet.'],
    ['Distinct operator wallet', Object.entries(addresses).every(([role, account]) =>
      role === 'operator' || account !== operator) && operator !== weatherMarket?.buyer && operator !== weatherMarket?.vendor,
      'The operator address must be distinct from every other scenario address.'],
    ['Source keys', signerList?.SignerQuorum === 2 && signers.length === sources.length &&
      sources.every((source) => signers.some(({ Account, SignerWeight }) => Account === addresses[source] && SignerWeight === 1)) &&
      signers.every(({ Account }) => Account !== operator),
      'ClaimGate must have the three stated source signers with quorum two and no operator entry.'],
    ['Gate master key', masterDisabled && operator !== gate && !root.RegularKey,
      'ClaimGate must have its master key disabled, a distinct address, and no regular key.'],
    [`Residence and ${asset.name} issuance`, credentialIssuers.size === 1 && credentialIssuers.has(authority) &&
      !credentialIssuers.has(operator) && escrowIssuers.size === 1 && escrowIssuers.has(issuer) && issuer !== operator,
      'The ledger must show distinct residence and token issuers outside the operator role.'],
    ['Donor and escrow recipient', donorAccounts.every((owner) => owner !== operator &&
      escrows.some((escrow) => escrow.owner === owner)) && escrows.every(({ owner, destination }) =>
        owner !== operator && destination !== operator),
      'All scenario donors must own an escrow. The operator must be absent from owners and recipients.'],
    ['Delegated signing keys', protectedAccounts.every((account) => {
      const result = info.get(account)!;
      return result.account_data.RegularKey !== operator && !result.signer_lists?.some(({ SignerEntries }) =>
        SignerEntries.some(({ SignerEntry }) => SignerEntry.Account === operator));
    }),
      'The gate, sources, issuers, and donors must exclude the operator from their delegated signing keys.'],
    ['Weather preimage custody', Boolean(weatherMarket && weatherMarket.buyer !== operator &&
      fulfillmentSubmitters.size === 1 && fulfillmentSubmitters.has(weatherMarket.buyer)),
      'Only the distinct weather buyer may appear as a weather fulfillment submitter.'],
    ['Operator fixed-destination finish', operatorFinishes.length > 0,
      'A validated operator finish must reference a scenario escrow without a weather condition.'],
  ] as const;
  const assertions = checks.map(([role, ok, explanation]) => ({ role, ok, explanation }));
  const rows = [
    { role: 'Operator (finisher)', account: operator, evidence: operatorFinishes[0] ?? 'No validated base finish' },
    { role: 'ClaimGate master key', account: gate, evidence: masterDisabled ? 'Disabled' : 'Enabled' },
    ...signers.map(({ Account, SignerWeight }) => ({
      role: `Source ${sources.find((source) => addresses[source] === Account) ?? 'unknown'}`,
      account: Account, evidence: `SignerList weight ${SignerWeight}, quorum ${signerList?.SignerQuorum}`,
    })),
    ...[...credentialIssuers].map((account) => ({ role: 'Residence issuer', account, evidence: 'CredentialCreate / DepositPreauth' })),
    ...[...escrowIssuers].map((account) => ({ role: 'Escrow token issuer', account, evidence: 'EscrowCreate Amount issuer' })),
    ...donors.map((role) => ({ role: `Donor: ${role}`, account: addresses[role], evidence: 'Scenario escrow owner' })),
    ...escrows.map(({ owner, destination, explorer }) => ({ role: 'Escrow destination', account: destination, evidence: `${owner} → ${explorer}` })),
    ...[...cancelSubmitters].map((account) => ({ role: 'Expired escrow keeper', account, evidence: 'Validated EscrowCancel submitter' })),
    { role: 'Weather preimage custodian', account: weatherMarket?.buyer ?? 'Unknown', evidence: 'Weather buyer (demo custody)' },
    ...[...fulfillmentSubmitters].map((account) => ({ role: 'Weather fulfillment submitter', account, evidence: 'EscrowFinish with Fulfillment' })),
  ];
  return { snapshot, operator, rows, checks: assertions, passed: assertions.every(({ ok }) => ok),
    custodyNote: 'The demo keeps private fulfillments with the weather buyer. The ledger shows who submitted a fulfillment. Private knowledge and key sharing are outside the ledger audit.' };
}
