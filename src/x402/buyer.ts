import {
  HEADER_PAYMENT_REQUIRED, HEADER_PAYMENT_RESPONSE, decodePaymentRequiredHeader,
  decodePaymentResponseHeader, jsonCanonicalStringify, x402Fetch, XRPLPresignedPaymentPayer,
  type PaymentRequired, type PaymentRequirements,
} from 'x402-xrpl';
import { hashes, type Client, type Wallet } from 'xrpl';
import {
  MAX_FEE_DROPS, NETWORK, paymentTerms, PRICES, TESTNET_WS, verifyLedger, type Asset,
} from './ledger.ts';
import { FALLBACK_HEADER, PUBLIC_KEY_HEADER, SIGNATURE_HEADER } from './server.ts';
import {
  canonicalReading, isCell, isWeatherVar, readingMatchesSource, UNITS, verifyReading,
  type Reading, type Slot, type WeatherVar, type WellbianReading, type WellbianSchedule,
} from './weather.ts';

export function decisionFor(score: number, threshold: number, margin: number) {
  if (![score, threshold, margin].every(Number.isFinite) || margin < 0) {
    throw new Error('Scores and margin must be finite, with a nonnegative margin');
  }
  const lower = threshold - margin;
  const upper = threshold + margin;
  const rounding = Number.EPSILON * Math.max(Math.abs(score), Math.abs(threshold), margin);
  const eligible = score >= lower - rounding && score <= upper + rounding;
  const reason = eligible ? `score ${score} is within ${margin} of threshold ${threshold}`
    : `score ${score} is more than ${margin} ${score < threshold ? 'below' : 'above'} threshold ${threshold}`;
  return { eligible, reason };
}

export function createBuyer(options: {
  origin: string;
  wallet: Wallet;
  vendorAddress: string;
  ledger: Client;
  asset?: Asset;
  allowFallback?: boolean;
  wellbian?: WellbianSchedule;
}) {
  const { origin, wallet, vendorAddress, ledger } = options;
  const asset = options.asset ?? 'XRP';
  const payer = new XRPLPresignedPaymentPayer({
    wallet, network: NETWORK, wsUrl: TESTNET_WS, invoiceBinding: 'both', maxFeeDrops: MAX_FEE_DROPS,
  }, { client: ledger });

  async function purchase(cellId: string, variable: WeatherVar, slot?: Slot, onSigned?: (hash: string) => void) {
    if (!isCell(cellId) || !isWeatherVar(variable)) throw new Error('Invalid reading request');
    const url = new URL('/reading', origin);
    url.search = new URLSearchParams({ cell: cellId, var: variable, ...(slot ? { slot } : {}) }).toString();
    let challenge: PaymentRequired | undefined;
    let prepared: { terms: PaymentRequirements; hash: string; invoiceId: string } | undefined;
    let signingError: unknown;
    const fetchPaid = x402Fetch({
      wallet, network: NETWORK, wsUrl: TESTNET_WS, maxValue: PRICES[asset],
      fetchImpl: async (input, init) => {
        const response = await fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(100_000) });
        if (!challenge && response.status === 402) {
          const header = response.headers.get(HEADER_PAYMENT_REQUIRED);
          if (!header) throw new Error('Missing PAYMENT-REQUIRED');
          challenge = decodePaymentRequiredHeader(header);
          if (challenge.x402Version !== 2 || challenge.resource.url !== url.href) {
            throw new Error('Payment challenge is for a different resource or protocol version');
          }
          const body: unknown = await response.clone().json();
          if (jsonCanonicalStringify(body) !== jsonCanonicalStringify(challenge)) {
            throw new Error('Payment challenge header and body differ');
          }
        }
        return response;
      },
      paymentRequirementsSelector: (accepts) => {
        const currency = paymentTerms(asset, vendorAddress, '').asset;
        const selected = accepts.find((item) => item.asset === currency);
        if (!selected) {
          signingError = new Error(`Vendor did not quote ${asset}`);
          throw signingError;
        }
        return selected;
      },
      async paymentHeaderFactory(terms) {
        try {
          const invoiceId = terms.extra?.invoiceId;
          if (!challenge || typeof invoiceId !== 'string' || !/^[0-9a-f-]{36}$/.test(invoiceId) ||
              jsonCanonicalStringify(paymentTerms(asset, vendorAddress, invoiceId)) !== jsonCanonicalStringify(terms)) {
            throw new Error('Quote differs from the pinned vendor, price, network, or invoice policy');
          }
          const payment = await payer.preparePayment(terms, { resource: challenge.resource });
          prepared = { terms, hash: hashes.hashSignedTx(payment.signedTxBlob), invoiceId };
          onSigned?.(prepared.hash);
          return payment.paymentHeader;
        } catch (error) {
          signingError = error;
          throw error;
        }
      },
    });

    const response = await fetchPaid(url, { method: 'GET', headers: { accept: 'application/json' } });
    const body = await response.text();
    if (signingError) throw signingError;
    if (!response.ok || !prepared) throw new Error(`Vendor HTTP ${response.status}: ${body}`);

    const standard = response.headers.get(HEADER_PAYMENT_RESPONSE);
    const fallback = response.headers.get(FALLBACK_HEADER);
    if ((!standard && (!fallback || !options.allowFallback)) || (standard && fallback)) {
      throw new Error('Missing or conflicting settlement proof');
    }
    const settlement = decodePaymentResponseHeader((standard ?? fallback)!);
    if (!settlement.success || settlement.transaction !== prepared.hash || settlement.network !== NETWORK ||
        (settlement.payer && settlement.payer !== wallet.address)) {
      throw new Error('Settlement receipt differs from the buyer’s signed transaction');
    }

    const publicKey = response.headers.get(PUBLIC_KEY_HEADER);
    const signature = response.headers.get(SIGNATURE_HEADER);
    if (!publicKey || !signature || !verifyReading(body, publicKey, signature, vendorAddress)) {
      throw new Error('Invalid signature or vendor public key');
    }
    const reading = JSON.parse(body) as Reading | WellbianReading;
    if (!reading || Object.keys(reading).length !== (options.wellbian ? 10 : 9) || canonicalReading(reading) !== body ||
        reading.source !== 'WEATHER50' || reading.cellId !== cellId || reading.var !== variable ||
        reading.unit !== UNITS[variable] || !Number.isFinite(reading.value) ||
        !Number.isFinite(Date.parse(reading.observedAt)) || !readingMatchesSource(reading, slot, options.wellbian) || reading.gridM !== 50 ||
        reading.invoiceId !== prepared.invoiceId || reading.paymentTxHash !== prepared.hash) {
      throw new Error('Signed reading does not match the paid request');
    }
    const payment = await verifyLedger(ledger, reading.paymentTxHash, prepared.terms, wallet.address);
    return {
      reading,
      proof: {
        mode: standard ? 't54-x402' as const : 'direct-xrpl-fallback' as const,
        signature, publicKey, canonicalJson: body, paymentRequirements: prepared.terms, settlement, payment,
      },
    };
  }

  // A single wallet must finish one purchase before signing another with its next Sequence.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    buyReading(cellId: string, variable: WeatherVar, slot?: Slot, onSigned?: (hash: string) => void) {
      const result = queue.then(() => purchase(cellId, variable, slot, onSigned));
      queue = result.catch(() => undefined);
      return result;
    },
  };
}
