import { createServer, type ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import {
  FacilitatorClient, HEADER_PAYMENT_REQUIRED, HEADER_PAYMENT_RESPONSE, HEADER_PAYMENT_SIGNATURE,
  base64EncodeUtf8, decodePaymentSignatureHeader, encodePaymentRequiredHeader,
  jsonCanonicalStringify, type PaymentRequired, type PaymentRequirements, type SettlementResponse,
} from 'x402-xrpl';
import { decode, hashes, type Client, type Payment, type Wallet } from 'xrpl';
import { errorMessage, loadConfig, walletFromEnv } from './config.ts';
import {
  assertPaymentTerms, connectTestnet, FACILITATOR, NETWORK, paymentTerms, QUOTE_SECONDS,
  verifyLedger, type Asset,
} from './ledger.ts';
import { canonicalReading, isCell, isReliefWeatherCell, isSlot, isWeatherVar, makeReading, signReading } from './weather.ts';
import { wellbianModeLabel } from './wellbian.ts';
import { prepareWellbianSource, wellbianSourceConfig, type WellbianSource } from './wellbian-source.ts';

export const PUBLIC_KEY_HEADER = 'WEATHER50-PUBLIC-KEY';
export const SIGNATURE_HEADER = 'WEATHER50-SIGNATURE';
export const FALLBACK_HEADER = 'WEATHER50-FALLBACK';

export interface FacilitatorCall {
  url: string;
  status?: number;
  requestId?: string;
  response?: string;
  error?: string;
}

interface Invoice {
  quote: PaymentRequired;
  expiresAt: number;
  hash?: string;
  fulfillment?: Promise<Fulfillment>;
}

interface Fulfillment {
  body: string;
  signature: string;
  settlement: SettlementResponse;
  fallbackError?: string;
}

export function hostedFacilitator(calls?: FacilitatorCall[]) {
  const options = { baseUrl: FACILITATOR, timeoutMs: 20_000 };
  if (!calls) return new FacilitatorClient(options);
  const tracedFetch: typeof fetch = async (input, init) => {
    const call: FacilitatorCall = { url: String(input) };
    calls.push(call);
    try {
      const response = await fetch(input, { ...init, redirect: 'error' });
      call.status = response.status;
      call.requestId = response.headers.get('x-request-id') ?? undefined;
      call.response = await response.clone().text();
      return response;
    } catch (error) {
      call.error = errorMessage(error);
      throw error;
    }
  };
  return new FacilitatorClient(options, { fetchImpl: tracedFetch });
}

export async function startVendor(options: {
  wallet: Wallet;
  ledger: Client;
  facilitator: FacilitatorClient;
  assets: readonly Asset[];
  allowFallback?: boolean;
  port?: number;
  host?: string;
  publicOrigin?: string;
  wellbian?: WellbianSource;
}) {
  const { wallet, ledger, facilitator } = options;
  const wellbian = options.wellbian ?? (process.env.WEATHER_SOURCE === 'wellbian'
    ? await prepareWellbianSource(wellbianSourceConfig()) : undefined);
  const invoices = new Map<string, Invoice>();
  let origin: string;

  async function fulfill(
    url: URL, invoiceId: string, terms: PaymentRequirements, header: string,
    blob: string, hash: string, tx: Payment,
  ): Promise<Fulfillment> {
    const request = { paymentHeader: header, paymentRequirements: terms };
    let fallbackError: string | undefined;
    let settlement: SettlementResponse;
    try {
      const verified = await facilitator.verify(request);
      if (!verified.isValid) throw new Error(`/verify rejected: ${verified.invalidReason}`);
      if (verified.payer && verified.payer !== tx.Account) throw new Error('/verify payer mismatch');
      settlement = await facilitator.settle(request);
      if (!settlement.success) throw new Error(`/settle rejected: ${settlement.errorReason}`);
      if (settlement.transaction !== hash || settlement.network !== NETWORK ||
          (settlement.payer && settlement.payer !== tx.Account)) {
        throw new Error('/settle returned a different transaction, network, or payer');
      }
    } catch (error) {
      if (!options.allowFallback) throw error;
      fallbackError = errorMessage(error);
      const latest = await ledger.getLedgerIndex();
      if (tx.LastLedgerSequence! > latest + Math.ceil(QUOTE_SECONDS / 5) + 2) {
        throw new Error('Direct fallback refused a payment with an excessive expiry');
      }
      // Rebroadcast the identical authorization, even if t54 submitted it before an error.
      // If it already landed, the hash lookup below recovers that same transaction.
      let submissionError: unknown;
      try {
        await ledger.submitAndWait(blob);
      } catch (error) {
        submissionError = error;
      }
      try {
        await verifyLedger(ledger, hash, terms, tx.Account);
      } catch (error) {
        throw new Error(`Direct fallback failed after ${fallbackError}: ${errorMessage(submissionError ?? error)}`);
      }
      settlement = { success: true, transaction: hash, network: NETWORK, payer: tx.Account };
    }

    if (!fallbackError) await verifyLedger(ledger, hash, terms, tx.Account);
    const cell = url.searchParams.get('cell');
    const variable = url.searchParams.get('var');
    if (!isCell(cell) || !isWeatherVar(variable)) throw new Error('Invalid invoice resource');
    const rawSlot = url.searchParams.get('slot');
    const slot = isSlot(rawSlot) ? rawSlot : undefined;
    const body = canonicalReading(wellbian
      ? wellbian.read(cell, variable, invoiceId, hash, slot)
      : makeReading(cell, variable, invoiceId, hash, slot));
    return { body, signature: signReading(body, wallet), settlement, fallbackError };
  }

  function reply(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', origin);
      if (req.method === 'GET' && url.pathname === '/health') return reply(res, 200, { ready: true });
      if (url.origin !== origin || url.pathname !== '/reading') return reply(res, 404, { error: 'Not found' });
      if (req.method !== 'GET') return reply(res, 405, { error: 'Use GET' });
      const cell = url.searchParams.get('cell');
      const variable = url.searchParams.get('var');
      const slot = url.searchParams.get('slot');
      const reliefCell = isReliefWeatherCell(cell);
      if (!isCell(cell) || !isWeatherVar(variable) || (reliefCell ? !isSlot(slot) : slot !== null) ||
          [...url.searchParams].length !== (reliefCell ? 3 : 2)) {
        return reply(res, 400, { error: 'Use a known cell and weather variable, with a first or second slot for relief cells' });
      }
      url.search = new URLSearchParams({ cell, var: variable, ...(slot ? { slot } : {}) }).toString();
      const header = req.headers[HEADER_PAYMENT_SIGNATURE.toLowerCase()];
      const now = Date.now();
      if (header === undefined) {
        for (const [id, invoice] of invoices) {
          if (invoice.expiresAt <= now) invoices.delete(id);
        }
        const invoiceId = randomUUID();
        const quote = {
          x402Version: 2,
          error: 'Payment required for one WEATHER50 reading',
          resource: { url: url.href, description: wellbian
            ? `ReliefWindow vendor reading built from Wellbian Labs Tokyo city data (${wellbianModeLabel(wellbian.schedule.mode)})`
            : 'Synthetic Tokyo weather reading', mimeType: 'application/json' },
          accepts: options.assets.map((asset) => paymentTerms(asset, wallet.address, invoiceId)),
        };
        invoices.set(invoiceId, { quote, expiresAt: now + QUOTE_SECONDS * 1000 });
        res.setHeader(HEADER_PAYMENT_REQUIRED, encodePaymentRequiredHeader(quote));
        return reply(res, 402, quote);
      }

      let invoiceId: string;
      let terms: PaymentRequirements;
      let invoice: Invoice;
      let blob: string;
      let tx: Payment;
      let hash: string;
      try {
        if (typeof header !== 'string') throw new Error('Invalid payment header');
        const payload = decodePaymentSignatureHeader(header);
        const id = payload.payload.invoiceId;
        if (payload.x402Version !== 2 || typeof id !== 'string') throw new Error('Invalid payment envelope');
        invoiceId = id;
        const stored = invoices.get(invoiceId);
        if (!stored || stored.expiresAt <= now || stored.quote.resource.url !== url.href ||
            (payload.resource && payload.resource.url !== url.href)) {
          throw new Error('Invoice is expired, unknown, or for a different reading');
        }
        invoice = stored;
        const accepted = jsonCanonicalStringify(payload.accepted);
        const selected = invoice.quote.accepts.find((item) => jsonCanonicalStringify(item) === accepted);
        if (!selected) throw new Error('Payment requirements mismatch');
        terms = selected;
        const signed = payload.payload.signedTxBlob;
        if (typeof signed !== 'string') throw new Error('Missing signed transaction');
        blob = signed;
        tx = decode(blob) as unknown as Payment;
        assertPaymentTerms(tx, terms);
        hash = hashes.hashSignedTx(blob);
        if (invoice.hash && invoice.hash !== hash) throw new Error('Invoice already has a different payment');
      } catch (error) {
        return reply(res, 400, { error: errorMessage(error) });
      }

      invoice.hash = hash;
      invoice.fulfillment ??= fulfill(url, invoiceId, terms, header, blob, hash, tx).catch((error: unknown) => {
        invoice.fulfillment = undefined;
        throw error;
      });
      const paid = await invoice.fulfillment;
      const headerValue = base64EncodeUtf8(jsonCanonicalStringify(paid.settlement));
      res.setHeader(PUBLIC_KEY_HEADER, wallet.publicKey);
      res.setHeader(SIGNATURE_HEADER, paid.signature);
      if (paid.fallbackError) {
        res.setHeader(FALLBACK_HEADER, headerValue);
      } else {
        res.setHeader(HEADER_PAYMENT_RESPONSE, headerValue);
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(paid.body);
    } catch (error) {
      reply(res, 502, { error: errorMessage(error) });
    }
  });

  server.listen(options.port ?? 0, options.host ?? '127.0.0.1');
  await once(server, 'listening');
  origin = options.publicOrigin ?? `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    ...(wellbian ? { wellbian: wellbian.schedule } : {}),
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}

async function main(): Promise<void> {
  loadConfig();
  const wallet = walletFromEnv('VENDOR');
  const ledger = await connectTestnet();
  try {
    const facilitator = hostedFacilitator();
    const assets: Asset[] = process.argv.includes('--with-rlusd') ? ['XRP', 'RLUSD'] : ['XRP'];
    const vendor = await startVendor({ wallet, ledger, facilitator, assets, port: 8080 });
    console.log(`WEATHER50 serving ${vendor.origin}/reading, pay-to ${wallet.address}`);
    if (vendor.wellbian) console.log(wellbianModeLabel(vendor.wellbian.mode));
    await new Promise<void>((resolve) => {
      const stop = () => {
        process.removeListener('SIGTERM', stop);
        process.removeListener('SIGINT', stop);
        resolve();
      };
      process.once('SIGTERM', stop);
      process.once('SIGINT', stop);
    });
    await vendor.close();
  } finally {
    await ledger.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
}
