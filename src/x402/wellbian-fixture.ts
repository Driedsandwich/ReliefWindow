import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

async function readFixture(name: string) {
  const file = new URL(`../../test/fixtures/wellbian/wellbian_sandbox_${name}_tokyo.json`, import.meta.url);
  return JSON.parse(await readFile(file, 'utf8'));
}

export async function wellbianFixtureFetch(): Promise<typeof fetch> {
  const [quote, claim, download] = await Promise.all(['quote', 'claim', 'download'].map(readFixture));
  const placeholder = `0x${createHash('sha256').update(`wellbian-sandbox:${quote.quoteId}`).digest('hex')}`;
  return async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/v1/sandbox/quote' &&
        url.searchParams.get('cities') === quote.cities[0] &&
        url.searchParams.get('from') === quote.from && url.searchParams.get('to') === quote.to) return Response.json(quote);
    if (url.pathname === '/api/sandbox/claim' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      if (body.quoteId === quote.quoteId && body.txHash === placeholder) return Response.json(claim);
    }
    if (url.pathname === claim.downloadUrl) return Response.json(download);
    return new Response(null, { status: 404 });
  };
}
