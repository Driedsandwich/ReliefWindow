# Builds docs/paper-claim/index.html: a printable A4 sheet whose QR code opens the resident screen
# with the signed claim from the recorded run (docs/offline-claim/run/demo_report.json, offlineClaim).
# The claim on this sheet was already used on the ledger; the sheet says so. It holds signed bytes only
# (with the public key the signature needs), never a secret key.
# Run: uv run --no-project --with segno==1.6.6 python -I scripts/paper-claim.py
import hashlib
import html
import io
import json
import re
import sys
from pathlib import Path

import segno
from segno import consts

ROOT = Path(__file__).resolve().parent.parent
RUN_REL = 'docs/offline-claim/run/demo_report.json'
OUT_REL = 'docs/paper-claim/index.html'
RESIDENT_REL = 'docs/resident/index.html'
BASE = 'https://driedsandwich.github.io/ReliefWindow/resident/#claim='
EXPLORER = 'https://testnet.xrpl.org/transactions/'
ERROR = 'm'
# Words the sheet must not contain, assembled so this file does not contain them itself.
BANNED = re.compile('|'.join(['fict' + 'ional', 'mo' + 'ck', '\\u67b6\\u7a7a']), re.I)


def fail(msg):
    print('FAIL', msg, file=sys.stderr)
    sys.exit(1)


run = json.loads((ROOT / RUN_REL).read_text(encoding='utf-8'))
oc = run['offlineClaim']
claim = oc['signedClaim']
if claim != claim.upper() or not re.fullmatch(r'(?:[0-9A-F]{2})+', claim):
    fail('signedClaim is not upper-case hex')
claim_hash = oc['claimHash']
ledger = oc['relay']['ledgerIndex']
result = oc['relay']['result']
if oc['relay']['hash'] != claim_hash:
    fail('relay.hash != claimHash')
tx_i = next((i for i, t in enumerate(run['transactions']) if t['hash'] == claim_hash), -1)
if tx_i < 0:
    fail('claim tx not in transactions')
tx = run['transactions'][tx_i]
if tx['ledgerIndex'] != ledger or tx['result'] != result or tx['account'] != oc['resident']:
    fail('claim tx fields differ from offlineClaim.relay')
# XRPL transaction ID = first 32 bytes of SHA-512("TXN\0" + signed bytes)
txid = hashlib.sha512(b'TXN\x00' + bytes.fromhex(claim)).digest()[:32].hex().upper()
if txid != claim_hash:
    fail(f'computed transaction ID {txid} != claimHash {claim_hash}')
# Same source of truth as the resident page: its textarea carries the same hex.
res_page = ROOT / RESIDENT_REL
if res_page.exists():
    m = re.search(r'<textarea[^>]*>([^<]*)</textarea>', res_page.read_text(encoding='utf-8'))
    if not m or m.group(1) != claim:
        fail('resident page textarea differs from offlineClaim.signedClaim')

url = BASE + claim
# Two segments: the URL prefix as bytes, the upper-case hex as alphanumeric (smaller symbol).
qr = segno.make([(BASE, consts.MODE_BYTE), (claim, consts.MODE_ALPHANUMERIC)], error=ERROR, boost_error=False)
buf = io.BytesIO()
qr.save(buf, kind='svg', scale=1, unit='mm', border=4, xmldecl=False, svgns=True, nl=False,
        dark='#000', light='#fff', title='QR code: resident screen with this signed claim')
svg = buf.getvalue().decode('utf-8')
modules = qr.symbol_size(border=0)[0]
total_mm = qr.symbol_size(border=4)[0]  # scale 1 mm per module
svg = svg.replace('<svg ', '<svg class="qr" role="img" ', 1)

e = html.escape
resident = oc['resident']
sheet = f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ReliefWindow · paper claim sheet</title>
<style>
@page{{size:A4;margin:0}}
*{{box-sizing:border-box}}
html{{background:#d9e2ea}}
body{{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP","Yu Gothic",Meiryo,sans-serif;color:#0a1728;font-synthesis:none}}
.sheet{{width:210mm;height:297mm;margin:8mm auto;background:#fff;padding:13mm 14mm 11mm;display:flex;flex-direction:column;box-shadow:0 1mm 4mm #07294c40;overflow:hidden}}
h1,h2,p,ul,ol{{margin:0}}
.top{{display:flex;justify-content:space-between;align-items:baseline;border-bottom:.6mm solid #082a4d;padding-bottom:2.5mm}}
.brand{{font-weight:850;font-size:7.5mm;letter-spacing:-.04em}}
.kind{{font-weight:750;font-size:4.2mm;color:#354c62;text-align:right;line-height:1.3}}
.used{{margin-top:5mm;border:.7mm solid #8d340d;background:#fbe9e1;border-radius:2.5mm;padding:3.5mm 4.5mm}}
.used h2{{color:#8d340d;font-size:5.6mm;font-weight:850;letter-spacing:-.01em}}
.used p{{margin-top:1.2mm;font-size:3.7mm;line-height:1.4;font-weight:600}}
.used p.ja{{font-size:3.6mm}}
.mid{{margin-top:6mm;display:grid;grid-template-columns:{total_mm}mm 1fr;gap:7mm;align-items:start}}
.qr{{display:block;width:{total_mm}mm;height:{total_mm}mm}}
.qrcap{{margin-top:1mm;font-size:2.8mm;color:#354c62;text-align:center}}
.how h2{{font-size:5mm;font-weight:820}}
.how p{{font-size:3.6mm;line-height:1.45;margin-top:1.6mm;color:#1d3247}}
.how p.ja{{margin-top:.8mm}}
.facts{{margin-top:6mm;border-top:.3mm solid #a5bbce;padding-top:3.5mm;display:grid;grid-template-columns:44mm 1fr;gap:1.6mm 4mm;font-size:3.4mm;align-items:baseline}}
.facts dt{{font-weight:750;color:#354c62}}
.facts dd{{margin:0;font-weight:600}}
code{{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace;font-size:3.1mm;word-break:break-all}}
.url{{margin-top:5mm;font-size:3mm;color:#354c62}}
.url code{{display:block;margin-top:1mm;font-size:2.55mm;line-height:1.35;color:#0a1728;background:#edf6fe;border:.25mm solid #a5bbce;border-radius:1.2mm;padding:1.6mm 2mm}}
.foot{{margin-top:auto;padding-top:3mm;border-top:.3mm solid #a5bbce;font-size:2.9mm;color:#354c62;line-height:1.4}}
a{{color:#064793}}
@media print{{html,body{{background:#fff}}.sheet{{margin:0;box-shadow:none}}}}
@media screen and (max-width:820px){{.sheet{{width:auto;height:auto;margin:0;padding:6mm}}.mid{{grid-template-columns:1fr}}.qr{{margin:0 auto;max-width:100%;height:auto}}.facts{{grid-template-columns:1fr}}}}
</style>
</head>
<body>
<article class="sheet">
  <header class="top">
    <div class="brand">ReliefWindow</div>
    <div class="kind">Paper claim sheet · XRPL Testnet<br>紙の請求シート</div>
  </header>
  <section class="used">
    <h2>Already used · 使用済み</h2>
    <p>This claim was already used on ledger {ledger}. Scanning it replays the check of a claim already used on ledger {ledger}; no new transaction is sent. A real paper claim would carry an unused signed claim and never a secret key.</p>
    <p class="ja">この請求は台帳 {ledger} で使用済み。読み取ると、台帳 {ledger} で使用済みの請求の確認を再生するだけで、新しい取引は送らない。実際の紙の請求は未使用の署名済み請求を載せ、秘密鍵は決して載せない。</p>
  </section>
  <section class="mid">
    <div>{svg}<p class="qrcap">QR · version {qr.version} · error correction {qr.error} · {modules}×{modules} modules · 1 mm each</p></div>
    <div class="how">
      <h2>Scan with a phone camera</h2>
      <p>The resident screen opens with the signed claim from this sheet. Your browser computes its transaction ID and compares it with the claim on the ledger.</p>
      <p class="ja">スマートフォンのカメラで読み取ると、このシートの署名済み請求が入った住民の画面が開く。ブラウザが取引IDを計算し、台帳の請求と照らす。</p>
      <p>The QR holds signed bytes only, no secret key. A changed byte gives a different transaction ID, and the signature no longer verifies.</p>
      <p class="ja">QR には署名済みのバイト列だけが入り、秘密鍵は入らない。一字でも変えると取引IDが変わり、署名も通らなくなる。</p>
    </div>
  </section>
  <dl class="facts">
    <dt>Transaction ID · 取引ID</dt><dd><code>{claim_hash}</code></dd>
    <dt>Ledger · 台帳</dt><dd>{ledger} · {e(result)}</dd>
    <dt>Sender on ledger · 送り手</dt><dd>Resident · 住民 <code>{e(resident)}</code></dd>
    <dt>Ledger record · 記録</dt><dd><a href="{EXPLORER}{claim_hash}">testnet.xrpl.org</a></dd>
  </dl>
  <p class="url">Link in the QR · QR のリンク<code><a href="{e(url)}">{e(url)}</a></code></p>
  <p class="foot">Source: {RUN_REL} → offlineClaim.signedClaim (the same hex the resident screen embeds). Built by scripts/paper-claim.py with segno.</p>
</article>
</body>
</html>
'''
if BANNED.search(sheet):
    fail('forbidden word in sheet')
out = ROOT / OUT_REL
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(sheet, encoding='utf-8')
print(f'wrote {OUT_REL} ({len(sheet)} bytes) from {RUN_REL}')
print(f'url length {len(url)}; QR version {qr.version}, error {qr.error}, {modules} modules, {total_mm} mm with quiet zone')
