<p align="center">
  <img src="assets/sincro-studio-icon.png" alt="Sincro Studio icon" width="112">
</p>

<h1 align="center">Sincro Studio</h1>

<p align="center">
  <strong>Word-accurate subtitles, made on your own GPU.</strong><br>
  A Windows desktop app that transcribes the audio track you choose, aligns every word,
  and delivers a clean SRT — without re-encoding the video and without uploading the audio anywhere.
</p>

<p align="center">
  Electron · React · TypeScript · Python · PyTorch/CUDA · SQLite · DaVinci Resolve &amp; Premiere Pro plugins
</p>

> **Status: pre-release (0.2.0).** It runs end to end on the development machine and installs
> from an unsigned Windows installer. It is not a finished commercial product yet — see
> [Honest status](#honest-status) for exactly what is and is not validated.
>
> **Español:** la documentación del proyecto está en español. Empieza por
> [`README.es.md`](README.es.md) y [`CLAUDE.md`](CLAUDE.md).

---

## What it does

Sincro Studio turns audio or video into subtitles you can deliver, with timing taken from
a forced aligner rather than estimated from sentence lengths.

**The local pipeline**

```
Silero VAD (CPU) → Cohere Transcribe (GPU) → Qwen3 Forced Aligner (GPU) → one deterministic subtitle composer
```

- **One model on the GPU at a time.** Transcription, alignment and translation are loaded,
  used and released in sequence, so the whole pipeline fits an 8 GB card. Measured on an
  RTX 3070: a real 10-minute cut produced 1,422 words and 139 punctuated cues with zero
  overlaps, at a VRAM peak of 4,614 MiB.
- **Long media without losing work.** Jobs are split into deterministic 10-minute blocks
  with checkpoints per block and per fragment, in a persistent SQLite queue. Cancel, crash
  or close the app, and a retry resumes from what was already transcribed and aligned.
- **The source is never touched.** FFmpeg extracts a PCM copy of the chosen track
  (`-map 0:a:n -vn`); the video is only inspected, never re-compressed, and no existing
  file is overwritten.
- **Recompose for free.** Change characters per line (1–80) or lines per cue (1–4) and the
  subtitles are rebuilt from the normalized word timings — no model is loaded, nothing is
  transcribed again.

**Around it**

- **Inputs:** local files (any audio track, full mix or a single channel), public HTTPS
  links (one item, size-limited, private networks rejected) and microphone recording.
- **Review studio:** synchronized player and waveform, text and timing edits, split/merge,
  find and replace, global offset, undo/redo, QC checks and saved project versions.
- **Exports:** SRT, TXT, WebVTT and timed JSON, plus TTML/ITT/STL/ASS.
- **Local translation:** Hy-MT3 7B (4-bit) or 1.8B, with M2M100 as a fallback, translated in
  context and returned by validated cue IDs so nothing is lost or reordered. The original
  is always kept.
- **NLE integrations:** a compact DaVinci Resolve Studio panel that transcribes In→Out and
  places the cues on the subtitle track (the Resolve API cannot choose the frame, so the
  panel clones the timeline with the cues in place and leaves the original untouched), and
  a Premiere Pro UXP adapter that imports the SRT into the project.
- **Optional cloud path:** Azure Speech Batch with the user's own key or Microsoft Entra
  account. Both paths end in the same normalized contract and the same composer.
- **Privacy by default:** diagnostics and logs redact keys, tokens, URL queries and the
  user name inside file paths before anything is written.
- **Interface in nine languages**, matching the nine transcription languages exposed:
  Spanish, English, French, German, Italian, Portuguese, Japanese, Korean and Mandarin.

## Who it is for

Editors, subtitlers and small post-production teams who need accurate subtitles for
material that should not leave the machine — unreleased interviews, courses, corporate
video — and who want the result inside their editor, not in a browser tab.

## Honest status

The project keeps four states apart: *implemented*, *tested automatically*, *tested with
real material* and *ready for production*.

| Area | Where it stands |
| --- | --- |
| Local pipeline (VAD → ASR → alignment → composer) | Implemented and tested on real material in Ecuadorian Spanish (10- and 35-minute recordings). English has one short measurement; the other languages have no validation of our own yet. |
| Long-duration infrastructure | Resumable blocks verified with a synthetic 61-minute file. Real 60–90 minute recordings are still pending. |
| Automated tests | 1,125 TypeScript tests and 183 Python tests (30 Nov 2026), run on Windows in GitHub Actions. |
| Installer | NSIS installer (~113 MB), **unsigned**. On first run it downloads the local engine (~3.8 GB) and the required models (~6 GB). |
| Azure Speech | Implemented with simulated tests; no paid end-to-end validation yet. |
| macOS | **No macOS version.** The hardware abstraction (`cuda`/`mps`/`cpu`) is in place, but nothing has run on Apple hardware. |
| Production gaps | Code signing, auto-update, uninstall flow and clean-machine end-to-end tests. |

## Getting started

### Requirements

- Windows 10/11 x64 and an NVIDIA GPU (the local engine needs about 6 GB of free VRAM).
- A Hugging Face account to accept the Cohere Transcribe model terms once, and a **read**
  token to download it. The workers themselves load models from disk, offline and without
  credentials.
- Around 10 GB of downloads on first run.

Pre-release installers (unsigned) are attached to this repository's
[Releases](../../releases).

### Build from source

Development requirements: Node.js 22+, pnpm 10.12.4, Python 3.12, FFmpeg/ffprobe and CUDA.

```powershell
pnpm install
./scripts/setup-local-worker.ps1   # Python environment for the workers
./scripts/hf-login.ps1             # Hugging Face read token for the model download
pnpm preflight                     # checks GPU, runtimes and models
pnpm desktop:dev                   # Vite + Electron in development mode
```

Verification:

```powershell
pnpm check         # TypeScript, strict mode
pnpm lint          # the house rules: UTF-8 without mojibake, line endings, registered tests
pnpm test          # TypeScript suite
pnpm test:python   # worker suites
pnpm build
```

Internal CLI:

```powershell
pnpm inspect -- "D:\samples\class.mp4"                          # duration and tracks
pnpm benchmark -- "D:\samples\class.mp4" --track 0 --chars 42   # SRT + normalized JSON + QA
pnpm recompose -- "artifacts\job\local.normalized.json" --chars 37
```

NLE plugins:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-resolve-plugin.ps1    # DaVinci Resolve Studio
powershell -ExecutionPolicy Bypass -File scripts\prepare-premiere-plugin.ps1   # Premiere Pro UXP
```

## How it is built

```
apps/        desktop (Electron main process, isolated preload IPC) · ui (React) · cli
packages/    subtitle-core (composer, QA, exports) · job-core (queue, checkpoints) · media-core (ffprobe/FFmpeg)
             model-core (model catalog, resumable verified downloads) · platform-core (the only code that reads hardware)
             translation-core · providers · provider-contracts · conform-core · benchmark-core · design-system
workers/     Python workers: local-asr (VAD, transcription, alignment) · translator
plugins/     resolve · premiere · shared bridge
```

A few rules the code is held to (all written down in [`CLAUDE.md`](CLAUDE.md)):

- never re-encode the source and never overwrite an existing export;
- never load transcription, alignment and translation on the accelerator at the same time;
- one composer for every provider, and recomposition never re-transcribes;
- no LLM silently rewrites the transcript — translation is a separate, explicit step;
- only `platform-core` and its Python counterpart may observe the hardware, and no secret or
  user name reaches the UI or the logs.

## How it was made

Sincro Studio is directed by **Juan Cisneros**, a video editor: he decides what gets built,
sets the acceptance criteria and tests the results on real footage and inside DaVinci
Resolve. The code is written together with **Claude Code** (Anthropic): Claude implements,
runs the suites and the real-material checks, and documents each change; Juan reviews and
decides.

Every non-obvious choice is recorded in [`docs/DECISION_LOG.md`](docs/DECISION_LOG.md)
(D-001 to D-107), including the bugs that a green test suite did not catch and the check
that was added so they cannot come back.

Project documentation (in Spanish):

- [`docs/PROJECT_HANDOFF.md`](docs/PROJECT_HANDOFF.md) — what exists and how well it is validated
- [`docs/STATUS_AND_BACKLOG.md`](docs/STATUS_AND_BACKLOG.md) — what is pending, by priority
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — processes, contracts, persistence and security
- [`docs/TESTING_AND_VALIDATION.md`](docs/TESTING_AND_VALIDATION.md) — coverage and real-material evidence
- [`docs/NLE_INTEGRATIONS.md`](docs/NLE_INTEGRATIONS.md) — Resolve and Premiere, and the limits of each API

## License

Copyright © 2026 Juan Cisneros. All rights reserved.

The source code is published so it can be read and evaluated. No license to use, copy,
modify or redistribute it is granted at this time.

Third-party components and models keep their own licenses — see
[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md) and
[`docs/MODEL_AND_BINARY_LICENSES.md`](docs/MODEL_AND_BINARY_LICENSES.md).
