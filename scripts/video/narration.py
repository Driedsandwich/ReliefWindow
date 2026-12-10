import json
import os
from pathlib import Path
import sys
import wave

import numpy as np
import onnxruntime
from kokoro_onnx import Kokoro


def assets(directory):
    return directory / "kokoro-v1.0.onnx", directory / "voices-v1.0.bin"


def main():
    if sys.argv[1] == "--check":
        for path in assets(Path(sys.argv[2])):
            if not path.is_file():
                raise SystemExit(f"Missing Kokoro release asset: {path.name}")
        return

    model, voices = assets(Path(sys.argv[1]))
    plan = Path(sys.argv[2])
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = min(4, os.cpu_count() or 1)
    options.inter_op_num_threads = 1
    session = onnxruntime.InferenceSession(
        str(model), sess_options=options, providers=["CPUExecutionProvider"]
    )
    kokoro = Kokoro.from_session(session, str(voices))
    sample_rate = 24_000
    delay = 0.55
    rendered = {}
    timings = {}
    for name, scenes in json.loads(plan.read_text()).items():
        cursor = 0
        cues = []
        with wave.open(str(plan.with_name(name + ".wav")), "wb") as output:
            output.setparams((1, 2, sample_rate, 0, "NONE", "PCM"))
            for scene in scenes:
                seconds, text = scene["seconds"], scene["text"]
                pcm = np.zeros(seconds * sample_rate, dtype="<i2")
                if text:
                    if text not in rendered:
                        samples, rate = kokoro.create(text, voice="af_heart", speed=1.0, lang="en-us")
                        if rate != sample_rate:
                            raise ValueError(f"Unexpected Kokoro sample rate {rate}")
                        rendered[text] = np.round(np.clip(samples, -1, 1) * 32767).astype("<i2")
                    samples = rendered[text]
                    length = len(samples) / sample_rate
                    if seconds - delay - length < 0.3:
                        raise ValueError(f"{name}/{scene['id']}: narration is {length:.3f} s in a {seconds} s scene")
                    start = round(delay * sample_rate)
                    pcm[start:start + len(samples)] = samples
                    cues.append({"id": scene["id"], "text": text, "start": cursor + delay,
                                 "end": cursor + delay + length, "sceneEnd": cursor + seconds})
                output.writeframes(pcm.tobytes())
                cursor += seconds
        timings[name] = cues
    plan.with_name("narration-timing.json").write_text(json.dumps(timings, indent=2) + "\n")


if __name__ == "__main__":
    main()
