#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Ensure tracks.json carries NO inline lyricsTimed field.

History: this script used to inline every .lrc into tracks.json as
lyricsTimed (with OpenCC s2twp conversion at inline time). Since
2026-12-14 (音樂頁優化 #9 第二步) lyrics load on demand instead: the
player fetches the track's lyricsUrl (.lrc files are deployed — see
vercel-build.mjs EXCLUDE) and parseLrc()s it at runtime, so the inline
copy is dead weight (~57KB). This script now does the opposite of its
name: it strips any lyricsTimed field and keeps tracks.json compact.
The filename is kept for continuity; nothing else references it.

Idempotent: safe to re-run.

Usage:
    python scripts/inline_lrc_traditional.py           # write tracks.json in-place
    python scripts/inline_lrc_traditional.py --check   # dry-run, no write
"""
import argparse
import io
import json
import sys
from pathlib import Path

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

PUBLIC_MUSIC = Path(__file__).resolve().parent.parent / "public" / "music"
TRACKS_JSON = PUBLIC_MUSIC / "tracks.json"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--check", action="store_true", help="dry-run, do not write")
    args = p.parse_args()

    if not TRACKS_JSON.exists():
        print(f"[strip] FATAL: {TRACKS_JSON} not found", file=sys.stderr)
        return 2

    data = json.loads(TRACKS_JSON.read_text(encoding="utf-8"))
    tracks = data["tracks"]

    stripped = 0
    for tr in tracks:
        if "lyricsTimed" in tr:
            del tr["lyricsTimed"]
            stripped += 1

    print(f"[strip] removed lyricsTimed from {stripped} track(s)")
    print(f"[strip] tracks total: {len(tracks)}")

    if args.check:
        print("[strip] --check: not writing")
        return 0

    # Compact separators (no indent): tracks.json is fetched+parsed by the player
    # only, pretty-printing cost ~50KB of whitespace for zero benefit (2026-12-14 瘦身).
    out_text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    TRACKS_JSON.write_text(out_text, encoding="utf-8")
    new_size = TRACKS_JSON.stat().st_size
    print(f"[strip] {TRACKS_JSON} -> {new_size} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
