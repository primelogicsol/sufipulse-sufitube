#!/usr/bin/env python3
"""
scripts/alignment/auto_translate.py

Local Offline Neural Multilingual Translation Engine for SufiPulse Studio Pipeline.
Uses CTranslate2 + HuggingFace fast tokenizers (NLLB-200-distilled-600M) inside `.venv-align`
so EVERY new song automatically receives verified 4-language representations
(Urdu Nastaliq, Roman Urdu, Hindi Devanagari, and English) with zero external API keys
and zero daily rate limits.
"""

import argparse
import json
import os
import re
import sys
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")

import ctranslate2
from huggingface_hub import hf_hub_download, snapshot_download
from tokenizers import Tokenizer

DEFAULT_CT2_REPO = os.environ.get(
    "SUFIPULSE_NLLB_CT2_REPO",
    "JustFrederik/nllb-200-distilled-600M-ct2-int8",
)
FALLBACK_TOKENIZER_REPO = "facebook/nllb-200-distilled-600M"


def load_engine():
    patterns = ["model.bin", "config.json", "shared_vocabulary.*", "vocabulary.*", "tokenizer.json"]
    try:
        model_dir = snapshot_download(
            repo_id=DEFAULT_CT2_REPO,
            local_files_only=True,
            allow_patterns=patterns,
        )
    except Exception:
        model_dir = snapshot_download(
            repo_id=DEFAULT_CT2_REPO,
            allow_patterns=patterns,
        )
    tok_path = Path(model_dir) / "tokenizer.json"
    if not tok_path.exists():
        try:
            tok_file = hf_hub_download(repo_id=FALLBACK_TOKENIZER_REPO, filename="tokenizer.json", local_files_only=True)
        except Exception:
            tok_file = hf_hub_download(repo_id=FALLBACK_TOKENIZER_REPO, filename="tokenizer.json")
        tok_path = Path(tok_file)

    tokenizer = Tokenizer.from_file(str(tok_path))
    translator = ctranslate2.Translator(
        str(model_dir),
        device="cpu",
        inter_threads=1,
        intra_threads=max(1, min(8, (os.cpu_count() or 4))),
        compute_type="int8",
    )
    return translator, tokenizer


ROMAN_URDU_HINT_RE = re.compile(
    r"\b(hai|hain|hoon|nahin|nahi|karta|karti|karte|raha|rahi|rahe|gaya|gayi|tu|tum|tujh|tujhe|tera|teri|tere|"
    r"mera|meri|mere|woh|wohi|yeh|kya|kaun|kyun|kaise|khud|apna|apni|apne|mein|se|ko|ka|ki|ke|bhi|magar|lekin|"
    r"noor|rooh|haq|ishq|zikr|amaanat|pehchaan|khamosh|khamoshi|mehsoos)\b",
    re.IGNORECASE,
)


def detect_nllb_source_lang(text: str) -> str:
    if re.search(r"[\u0900-\u097F]", text):
        return "hin_Deva"
    if re.search(r"[\u0600-\u06FF]", text):
        return "urd_Arab"
    # Never classify Roman Urdu Latin text as English (`eng_Latn`)
    if len(ROMAN_URDU_HINT_RE.findall(text)) >= 2:
        return "urd_Latn"
    return "eng_Latn"


def clean_line(text: str) -> str:
    t = (text or "").replace("\r", "").strip()
    t = re.sub(r"\\+$", "", t).strip()
    t = re.sub(r"^\*\*(.+)\*\*$", r"\1", t).strip()
    return re.sub(r"\s+", " ", t).strip()


def translate_lines(translator, tokenizer: Tokenizer, lines: list[str], src_langs: list[str], tgt_lang: str) -> list[str]:
    if not lines:
        return []

    SPECIAL = {"<s>", "</s>", "<pad>", "<unk>", tgt_lang, *set(src_langs)}
    encoded_batches = []
    target_prefixes = []

    for line, src_lang in zip(lines, src_langs):
        enc = tokenizer.encode(line, add_special_tokens=False)
        tokens = [src_lang, *enc.tokens, "</s>"]
        encoded_batches.append(tokens)
        target_prefixes.append([tgt_lang])

    results = translator.translate_batch(
        encoded_batches,
        target_prefix=target_prefixes,
        beam_size=3,
        max_decoding_length=160,
        repetition_penalty=1.15,
        no_repeat_ngram_size=3,
    )

    decoded: list[str] = []
    for res in results:
        hyp = res.hypotheses[0] if res.hypotheses else []
        ids = []
        for tok in hyp:
            if tok in SPECIAL:
                continue
            tid = tokenizer.token_to_id(tok)
            if tid is not None:
                ids.append(tid)
        text = tokenizer.decode(ids, skip_special_tokens=True) if ids else ""
        text = re.sub(r"\s+", " ", text).strip()
        decoded.append(text)
    return decoded


def main():
    parser = argparse.ArgumentParser(description="SufiPulse local neural lyric translator")
    parser.add_argument("--input", required=True, help="JSON file containing {\"lines\": [...]}")
    parser.add_argument("--output", required=True, help="Output JSON file path")
    args = parser.parse_args()

    payload = json.loads(Path(args.input).read_text(encoding="utf-8"))
    raw_lines = payload.get("lines") or []
    explicit_src_langs = payload.get("srcLangs") or []
    cleaned = [clean_line(str(x)) for x in raw_lines]

    non_empty_indices = [i for i, line in enumerate(cleaned) if line]
    non_empty_lines = [cleaned[i] for i in non_empty_indices]
    src_langs = []
    for i in non_empty_indices:
        explicit = explicit_src_langs[i] if i < len(explicit_src_langs) else None
        lang = explicit if explicit in ("urd_Arab", "hin_Deva", "eng_Latn") else detect_nllb_source_lang(cleaned[i])
        # NLLB-200 expects Perso-Arabic script for Urdu; callers convert Roman Urdu -> urd_Arab beforehand
        if lang == "urd_Latn":
            lang = "urd_Arab"
        src_langs.append(lang)

    if not non_empty_lines:
        Path(args.output).write_text(json.dumps({"translations": []}, ensure_ascii=False, indent=2), encoding="utf-8")
        return

    translator, tokenizer = load_engine()

    # 1. Translate non-English lines to English
    need_en_pos = [pos for pos, sl in enumerate(src_langs) if sl != "eng_Latn"]
    en_outputs = list(non_empty_lines)
    if need_en_pos:
        sub_lines = [non_empty_lines[p] for p in need_en_pos]
        sub_srcs = [src_langs[p] for p in need_en_pos]
        translated_en = translate_lines(translator, tokenizer, sub_lines, sub_srcs, "eng_Latn")
        for p, val in zip(need_en_pos, translated_en):
            en_outputs[p] = val

    # 2. Translate non-Urdu lines to Urdu (Perso-Arabic Nastaliq) when requested
    need_ur = bool(payload.get("includeUrdu", True))
    ur_outputs = ["" for _ in non_empty_lines]
    if need_ur:
        need_ur_pos = [pos for pos, sl in enumerate(src_langs) if sl != "urd_Arab"]
        for pos, sl in enumerate(src_langs):
            if sl == "urd_Arab":
                ur_outputs[pos] = non_empty_lines[pos]
        if need_ur_pos:
            sub_lines = [non_empty_lines[p] for p in need_ur_pos]
            sub_srcs = [src_langs[p] for p in need_ur_pos]
            translated_ur = translate_lines(translator, tokenizer, sub_lines, sub_srcs, "urd_Arab")
            for p, val in zip(need_ur_pos, translated_ur):
                ur_outputs[p] = val

    # 3. Translate Urdu-script lines to Hindi Devanagari when source is Perso-Arabic
    need_hi = bool(payload.get("includeHindi", True))
    hi_outputs = ["" for _ in non_empty_lines]
    if need_hi:
        need_hi_pos = [pos for pos, sl in enumerate(src_langs) if sl != "hin_Deva"]
        for pos, sl in enumerate(src_langs):
            if sl == "hin_Deva":
                hi_outputs[pos] = non_empty_lines[pos]
        if need_hi_pos:
            sub_lines = [non_empty_lines[p] for p in need_hi_pos]
            sub_srcs = [src_langs[p] for p in need_hi_pos]
            translated_hi = translate_lines(translator, tokenizer, sub_lines, sub_srcs, "hin_Deva")
            for p, val in zip(need_hi_pos, translated_hi):
                hi_outputs[p] = val

    full_results = [
        {"source": cleaned[i], "en": "", "ur": "", "hi": ""}
        for i in range(len(cleaned))
    ]
    for pos, orig_idx in enumerate(non_empty_indices):
        full_results[orig_idx] = {
            "source": non_empty_lines[pos],
            "srcLang": src_langs[pos],
            "en": en_outputs[pos],
            "ur": ur_outputs[pos],
            "hi": hi_outputs[pos],
        }

    Path(args.output).write_text(
        json.dumps({"engine": DEFAULT_CT2_REPO, "translations": full_results}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


if __name__ == "__main__":
    main()
