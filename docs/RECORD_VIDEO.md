# Record the demo video

Use Node.js 22.18 or a later 22.x release, Playwright Chromium, Python 3.12 or newer, and `ffmpeg` with `libx264` and `ffprobe` on `PATH`. Set up the recorder from the repository root.

```sh
npm ci
npx playwright install chromium
mkdir -p scripts/video/.work/kokoro
python3 -m venv scripts/video/.work/venv
scripts/video/.work/venv/bin/pip install 'kokoro-onnx==0.6.1'
curl -fL -o scripts/video/.work/kokoro/kokoro-v1.0.onnx https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx
curl -fL -o scripts/video/.work/kokoro/voices-v1.0.bin https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin
KOKORO_PYTHON=scripts/video/.work/venv/bin/python npm run video
```

The recorder settles the run in Testnet RLUSD (`KOKORO_PYTHON=scripts/video/.work/venv/bin/python npm run video`). Set `CURRENCY_MODE=B` to record it in tUSD instead. The recorder passes the mode to the demo, the API, the keeper and the verifier, and the dashboard, terminal text and captions name the asset from the run report.

The recorder builds the dashboard and runs a fresh Testnet demo with an NGO grant left to expire after 120 seconds. It stops the API, shows that the health check is refused, and records the validated ledger time passing the return date. A newly funded keeper wallet then returns the grant using only the public evidence. Finally the recorder changes one signed score in a temporary copy of the evidence to show the verifier rejecting it. It saves the video, English captions and the run's public evidence under `docs/`; check the committed video run with `CURRENCY_MODE=A RELIEF_DATA_DIR=docs/demo_evidence npm run verify` (that folder keeps only the public evidence, so name the currency). The narration voice is Kokoro-82M (Apache-2.0), a synthetic voice. [Recorder](../scripts/video/record.mjs) · [Narration cues](demo_narration.txt) · [Poster](demo_poster.png)
