import argparse, hashlib, json, math, re, sys, unicodedata, wave
from difflib import SequenceMatcher
from pathlib import Path
from faster_whisper import WhisperModel

ALIGNER_VERSION = "2.0.0-urdu-cross-script"

def norm(s):
    s = unicodedata.normalize("NFKD", s or "").lower()
    # Speech recognition commonly drops Devanagari nukta while preserving the same Urdu sound.
    s = s.replace("\u093c", "")
    # Strip Arabic/Urdu harakat (zabar, zer, pesh, tashdid, tanwin, superscript alef)
    s = re.sub(r"[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]", "", s)
    s = unicodedata.normalize("NFC", s)
    s = re.sub(r"[\[\]{}()<>*_#~|:;,.!?؟،؛…“”\"'‘’\-–—/\\]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s

def tokenize(s):
    return [x for x in norm(s).split(" ") if x]

# ---------------------------------------------------------------------------
# Multi-Script Sufi-Urdu Phonetic & Consonantal Abjad Normalization
# Bridges Roman Urdu (Latin), Urdu Nastaliq (Arabic script), and Hindi Devanagari
# ---------------------------------------------------------------------------

URDU_PHONETIC_MAP = {
    "ا": "a", "آ": "a", "أ": "a", "إ": "i", "ٱ": "a", "ع": "a", "ء": "",
    "ب": "b", "پ": "p", "ت": "t", "ٹ": "t", "ث": "s",
    "ج": "j", "چ": "c", "ح": "h", "خ": "x",
    "د": "d", "ڈ": "d", "ذ": "z", "ر": "r", "ڑ": "r", "ز": "z", "ژ": "z",
    "س": "s", "ش": "S", "ص": "s", "ض": "z", "ط": "t", "ظ": "z",
    "غ": "G", "ف": "f", "ق": "k", "ک": "k", "ك": "k", "گ": "g",
    "ل": "l", "م": "m", "ن": "n", "ں": "n",
    "و": "o", "ؤ": "o",
    "ہ": "h", "ۃ": "h", "ھ": "", "ه": "h",
    "ی": "i", "ے": "e", "ي": "i", "ئ": "i", "ى": "a",
}

DEVA_PAIR_MAP = {
    "ख़": "x", "ग़": "G", "क़": "k", "ज़": "z", "फ़": "f", "ड़": "r", "ढ़": "r",
    "ख": "x", "घ": "G", "छ": "c", "झ": "j", "ठ": "t", "ढ": "d", "थ": "t", "ध": "d", "फ": "f", "भ": "b",
}

DEVA_CHAR_MAP = {
    "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "o", "ऊ": "o", "ऋ": "r",
    "ए": "e", "ऐ": "e", "ओ": "o", "औ": "o",
    "ा": "a", "ि": "i", "ी": "i", "ु": "o", "ू": "o", "ृ": "r",
    "े": "e", "ै": "e", "ो": "o", "ौ": "o",
    "ं": "n", "ँ": "n", "ः": "h", "्": "", "़": "",
    "क": "k", "ग": "g", "ङ": "n",
    "च": "c", "ज": "j", "ञ": "n",
    "ट": "t", "ड": "d", "ण": "n",
    "त": "t", "द": "d", "न": "n",
    "प": "p", "ब": "b", "म": "m",
    "य": "i", "र": "r", "ल": "l", "व": "o",
    "श": "S", "ष": "S", "स": "s", "ह": "h",
}

ROMAN_WORD_OVERRIDES = {
    "tu": "to", "too": "to", "tum": "tm", "tujh": "tj", "tujhe": "tje", "teri": "tri", "tera": "tra", "tere": "tre",
    "main": "mn", "mein": "mn", "men": "mn", "mai": "mn", "mujh": "mj", "mujhe": "mje", "meri": "mri", "mera": "mra",
    "kaun": "kon", "kon": "kon", "kya": "kia", "kiya": "kia", "kyun": "kion", "kyon": "kion",
    "hai": "he", "hain": "hn", "he": "he", "ho": "ho", "hoon": "hon", "hun": "hon",
    "yeh": "ih", "ye": "ih", "woh": "oh", "wo": "oh", "voh": "oh", "us": "as", "is": "as", "un": "an", "in": "an",
    "nahin": "nhin", "nahi": "nhin", "naheen": "nhin", "na": "nh", "mat": "mt",
    "khud": "xod", "khuda": "xoda", "khudi": "xodi",
    "aks": "aks", "aqs": "aks",
    "ehsaas": "ahsas", "ehsas": "ahsas", "ihsas": "ahsas",
    "saaya": "saia", "saya": "saia",
    "tasveer": "tsoir", "taswir": "tsoir",
    "keemat": "kimt", "qeemat": "kimt", "qimat": "kimt",
    "rehmat": "rhmt", "rahmat": "rhmt",
    "chhupa": "copa", "chupa": "copa", "chhupi": "copi",
    "gumaan": "gman", "guman": "gman", "gum": "gm",
    "noor": "nor", "nur": "nor", "rooh": "roh", "ruh": "roh",
    "aaina": "aina", "aayina": "aina", "ayina": "aina",
    "mehmaan": "mhman", "mehman": "mhman",
    "azaan": "azan", "azan": "azan",
    "dua": "doa", "duaa": "doa", "sada": "sda", "sadaa": "sda",
    "haqeeqat": "hkikt", "haqiqat": "hkikt",
    "waqt": "okt", "wakt": "okt",
    "zarra": "zra", "zarrah": "zra",
    "aaghaaz": "aGaz", "aaghaz": "aGaz", "aghaz": "aGaz",
    "juda": "jda", "judaa": "jda",
    "lamhon": "lmhon", "lamhe": "lmhe", "gawaah": "goah", "gawah": "goah", "rawaah": "roah", "rawaan": "roan",
    "ishara": "iSara", "ishaara": "iSara", "soorat": "sort", "surat": "sort",
    "shakl": "Skl", "shakal": "Skl", "pare": "pre", "paray": "pre",
    "ilm": "alm", "roshni": "roSni", "deewar": "dioar", "diwar": "dioar",
    "asal": "asl", "asl": "asl", "asar": "asr",
    " sukoon": "skon", "sukoon": "skon", "sukun": "skon",
    "khamoshi": "xamoSi", "khaamoshi": "xamoSi",
    "posheeda": "poSida", "poshida": "poSida",
    "hosh": "hoS", "khwaab": "xoab", "khwab": "xoab",
    "shaahid": "Sahd", "shahid": "Sahd", "mashhood": "mShod", "mashhud": "mShod",
    "tajalliyaat": "tjliat", "tajalliyat": "tjliat",
    "amaanat": "amant", "amanat": "amant", "paasbaan": "pasban", "pasban": "pasban",
    "imtihaan": "amthan", "imtihan": "amthan", "pehchaan": "phcan", "pehchan": "phcan",
    "izhaar": "azhar", "izhar": "azhar", "ibaadat": "abadt", "ibadat": "abadt",
    "hifaazat": "hfazt", "hifazat": "hfazt", "ishtihaar": "aSthar", "ishtihar": "aSthar",
}

URDU_RE = re.compile(r"[\u0600-\u06ff]")
DEVA_RE = re.compile(r"[\u0900-\u097f]")

def phonetic_forms(tok):
    """Returns (script_type, norm_tok, vocal_phonetic, consonant_skeleton)."""
    if not tok:
        return ("other", "", "", "")
    if URDU_RE.search(tok):
        script = "ur"
        clean = re.sub(r"[\u064b-\u065f\u0670\u06d6-\u06ed\u0640]", "", tok)
        buf = []
        n = len(clean)
        i = 0
        while i < n:
            ch = clean[i]
            nxt = clean[i + 1] if i + 1 < n else ""
            if nxt == "ھ":
                if ch in ("ک", "ك"):
                    buf.append("x")
                elif ch == "گ":
                    buf.append("G")
                elif ch == "پ":
                    buf.append("f")
                else:
                    buf.append(URDU_PHONETIC_MAP.get(ch, ""))
                i += 2
                continue
            buf.append(URDU_PHONETIC_MAP.get(ch, ""))
            i += 1
        vocal = "".join(buf)
    elif DEVA_RE.search(tok):
        script = "deva"
        buf = []
        n = len(tok)
        i = 0
        while i < n:
            pair = tok[i : i + 2]
            if len(pair) == 2 and pair in DEVA_PAIR_MAP:
                buf.append(DEVA_PAIR_MAP[pair])
                i += 2
                continue
            buf.append(DEVA_CHAR_MAP.get(tok[i], ""))
            i += 1
        vocal = "".join(buf)
    else:
        script = "lat"
        s = re.sub(r"[^a-z0-9]", "", tok.lower())
        if s in ROMAN_WORD_OVERRIDES:
            vocal = ROMAN_WORD_OVERRIDES[s]
        else:
            s = s.replace("chh", "c").replace("ch", "c")
            s = s.replace("sh", "S").replace("zh", "z")
            s = s.replace("kh", "x").replace("gh", "G").replace("ph", "f")
            s = re.sub(r"([bdjptgk])h", r"\1", s)
            s = s.replace("q", "k").replace("w", "o").replace("v", "o").replace("y", "i")
            s = re.sub(r"aa+", "a", s)
            s = re.sub(r"ee+", "i", s)
            s = re.sub(r"oo+", "o", s)
            s = re.sub(r"(?:ai|ay|ei|ey)", "e", s)
            s = re.sub(r"(?:au|aw|ou|ow)", "o", s)
            s = s.replace("u", "o")
            vocal = s

    vocal = re.sub(r"(.)\1+", r"\1", vocal)
    if not vocal:
        return (script, tok, "", "")

    # Build consonantal abjad skeleton: keep leading sound, drop medial vowels a/e/i/o, normalize weak final h
    if len(vocal) <= 2:
        skel = vocal
    else:
        head = "a" if vocal[0] in "aeio" else vocal[0]
        body = re.sub(r"[aeio]", "", vocal[1:])
        skel = head + body
        if len(skel) > 2 and skel.endswith("h"):
            skel = skel[:-1]
    skel = re.sub(r"(.)\1+", r"\1", skel)
    return (script, tok, vocal.lower(), skel.lower())

PAREN_SECTION_RE = re.compile(
    r"^(?:\*\*)?\(\s*(?:intro|outro|verse|chorus|pre-chorus|hook|bridge|interlude|refrain|solo|instrumental|"
    r"आग़ाज़|आगाज़|तराना|मुखड़ा|अंतरा|बंद|उरूज|दरमियान|अहद|इख़्तिताम|इख्तिताम|आख़िरी|आखिरी|पुल|"
    r"آغاز|ترانہ|مکھڑا|بند|عروج|درمیان|عہد|اختتام|آخری)(?:\s+[^)]*)?\s*\)(?:\*\*)?$",
    re.IGNORECASE,
)

def is_direction(line):
    t = re.sub(r"\\+$", "", (line or "").strip()).strip()
    if not t: return True
    if t.startswith("#"): return True
    if re.match(r"^\*\*\[.*\]\*\*$", t): return True
    if re.match(r"^\*\*.*:\*\*$", t): return True
    if re.match(r"^\[.*\]$", t): return True
    if PAREN_SECTION_RE.match(t): return True
    return False

def canonical_lines(text):
    out=[]
    for raw in text.splitlines():
        t = re.sub(r"\\+$", "", raw.strip()).strip()
        if is_direction(t): continue
        t=re.sub(r"^\*\*|\*\*$","",t).strip()
        t = re.sub(r"\\+$", "", t).strip()
        if not t: continue
        toks=tokenize(t)
        if toks: out.append({"text":t,"tokens":toks})
    return out

def _ratio(a, b):
    if a == b:
        return 1.0
    if not a or not b:
        return 0.0
    r = SequenceMatcher(None, a, b).ratio()
    if min(len(a), len(b)) >= 3 and (a in b or b in a):
        r = max(r, min(len(a), len(b)) / max(len(a), len(b)))
    return r

def token_similarity_forms(fa, fb, cache):
    key = (fa[1], fb[1])
    if key in cache:
        return cache[key]

    sa, ta, va, ka = fa
    sb, tb, vb, kb = fb

    if ta == tb and ta:
        cache[key] = 1.0
        return 1.0

    best = 0.0
    # Same-script lexical similarity
    if sa == sb:
        best = _ratio(ta, tb)

    # Cross-script & same-script vocalized phonetic similarity
    if va and vb:
        v_sim = _ratio(va, vb)
        if va == vb:
            v_sim = 0.98 if sa != sb else 1.0
        best = max(best, v_sim)

    # Consonantal abjad skeleton similarity (critical for Roman Urdu <-> Nastaliq short vowels)
    if ka and kb:
        if ka == kb:
            # Short 1-char skeletons (e.g. 'k' for 'ka'/'ki'/'ke') get slightly lower weight unless vocal also close
            if len(ka) == 1:
                k_sim = 0.86 if (va and vb and va[0] == vb[0]) else 0.72
            elif len(ka) == 2:
                k_sim = 0.93
            else:
                k_sim = 0.96
            best = max(best, k_sim)
        elif min(len(ka), len(kb)) >= 2:
            k_sim = _ratio(ka, kb) * 0.93
            best = max(best, k_sim)

    cache[key] = best
    return best

def global_token_alignment(canonical_tokens, asr_words):
    """Needleman-Wunsch alignment using multi-script Urdu/Roman/Devanagari phonetic similarity."""
    n, m = len(canonical_tokens), len(asr_words)
    can_forms = [phonetic_forms(t) for t in canonical_tokens]
    asr_forms = [w.get("_forms") or phonetic_forms(w["norm"]) for w in asr_words]
    sim_cache = {}

    gap = -0.32
    prev = [j * gap for j in range(m + 1)]
    trace = [bytearray(m + 1) for _ in range(n + 1)]
    for j in range(1, m + 1):
        trace[0][j] = 2
    for i in range(1, n + 1):
        curr = [i * gap] + [0.0] * m
        trace[i][0] = 1
        fa = can_forms[i - 1]
        for j in range(1, m + 1):
            sim = token_similarity_forms(fa, asr_forms[j - 1], sim_cache)
            diag = prev[j - 1] + (2.0 * sim - 1.0)
            up = prev[j] + gap
            left = curr[j - 1] + gap
            if diag >= up and diag >= left:
                curr[j] = diag
                trace[i][j] = 0
            elif up >= left:
                curr[j] = up
                trace[i][j] = 1
            else:
                curr[j] = left
                trace[i][j] = 2
        prev = curr

    mapping = {}
    similarities = {}
    i, j = n, m
    while i > 0 or j > 0:
        direction = trace[i][j] if i >= 0 and j >= 0 else 0
        if i > 0 and j > 0 and direction == 0:
            sim = token_similarity_forms(can_forms[i - 1], asr_forms[j - 1], sim_cache)
            # Require stronger threshold (0.42) so stray 1-letter noise cannot create false cross-script anchors
            if sim >= 0.42:
                mapping[i - 1] = j - 1
                similarities[i - 1] = sim
            i -= 1
            j -= 1
        elif i > 0 and (j == 0 or direction == 1):
            i -= 1
        elif j > 0:
            j -= 1
        else:
            break
    return mapping, similarities

def interpolate_word_timings(tokens, flat_indexes, mapping, asr_words, line_start, line_end):
    n = len(tokens)
    if n == 0:
        return []
    direct = {}
    for local_i, flat_i in enumerate(flat_indexes):
        if flat_i in mapping:
            w = asr_words[mapping[flat_i]]
            direct[local_i] = (float(w["start"]), float(w["end"]))

    out = []
    for i, tok in enumerate(tokens):
        if i in direct:
            st, en = direct[i]
        else:
            prev_i = max((k for k in direct if k < i), default=None)
            next_i = min((k for k in direct if k > i), default=None)
            left_t = direct[prev_i][1] if prev_i is not None else line_start
            right_t = direct[next_i][0] if next_i is not None else line_end
            left_pos = prev_i if prev_i is not None else -1
            right_pos = next_i if next_i is not None else n
            slots = max(1, right_pos - left_pos - 1)
            slot = i - left_pos - 1
            span = max(0.08 * slots, right_t - left_t)
            step = span / slots
            st = left_t + slot * step
            en = min(right_t, st + step)
        st = max(line_start, min(st, line_end - 0.02))
        en = max(st + 0.02, min(en, line_end))
        out.append({"text": tok, "startSeconds": round(st, 3), "endSeconds": round(en, 3)})
    if out:
        out[0]["startSeconds"] = round(line_start, 3)
        out[-1]["endSeconds"] = round(line_end, 3)
    return out

def build_aligned_lines(can, asr_words, duration):
    flat_tokens = []
    flat_meta = []
    for li, line in enumerate(can):
        for wi, tok in enumerate(line["tokens"]):
            flat_tokens.append(tok)
            flat_meta.append((li, wi))

    for w in asr_words:
        w["_forms"] = phonetic_forms(w["norm"])

    mapping, similarities = global_token_alignment(flat_tokens, asr_words)
    by_line = [[] for _ in can]
    flat_by_line = [[] for _ in can]
    for fi, (li, wi) in enumerate(flat_meta):
        flat_by_line[li].append(fi)
        if fi in mapping:
            by_line[li].append((wi, fi, mapping[fi], similarities[fi]))

    raw_times = [None] * len(can)
    anchor_scores = []
    anchor_count = 0
    for li, matches in enumerate(by_line):
        if not matches:
            continue
        anchors = [asr_words[aidx] for _, _, aidx, _ in matches]
        st = max(0.0, min(w["start"] for w in anchors) - 0.08)
        en = min(duration, max(w["end"] for w in anchors) + 0.08)
        if en <= st:
            en = min(duration, st + 0.15)
        score = sum(x[3] for x in matches) / len(matches)
        matched_asr_text = " ".join(w["text"] for w in anchors)
        raw_times[li] = [st, en, score, True, matched_asr_text]
        anchor_scores.extend(x[3] for x in matches)
        anchor_count += 1

    # Fill runs of unanchored lines between real audio anchors.
    i = 0
    while i < len(can):
        if raw_times[i] is not None:
            i += 1
            continue
        run_start = i
        while i < len(can) and raw_times[i] is None:
            i += 1
        run_end = i - 1
        prev_idx = run_start - 1 if run_start > 0 else None
        next_idx = i if i < len(can) else None
        # Never invent trailing lyric timing after the final recognized vocal anchor.
        if next_idx is None:
            continue
        right = raw_times[next_idx][0]
        weights = [max(1, len(can[k]["tokens"])) for k in range(run_start, run_end + 1)]
        total = sum(weights)
        # Physical vocal duration estimate so unanchored lines NEVER stretch across an instrumental introduction or bridge!
        natural_span = sum(max(0.75, 0.52 * w) for w in weights)
        if prev_idx is None:
            # Opening unanchored line(s) before first ASR anchor: preserve the instrumental introduction!
            left = max(0.0, right - min(4.5, natural_span))
        else:
            prev_end = raw_times[prev_idx][1] if raw_times[prev_idx] else 0.0
            # Mid-song unanchored line(s) across a long instrumental bridge (> natural_span + 2.8s): keep bridge empty!
            if right - prev_end > natural_span + 2.8:
                left = max(prev_end + 0.25, right - natural_span)
            else:
                left = prev_end
        if right <= left:
            right = min(duration, left + max(0.2, 0.25 * (run_end - run_start + 1)))
        cursor = left
        for k, weight in zip(range(run_start, run_end + 1), weights):
            frac = weight / total
            en = right if k == run_end else cursor + (right - left) * frac
            raw_times[k] = [cursor, max(cursor + 0.08, en), 0.0, False, ""]
            cursor = raw_times[k][1]

    # Enforce monotonic non-overlapping line boundaries only for performed lines.
    previous_valid_idx = None
    for li in range(len(raw_times)):
        if raw_times[li] is None:
            continue
        st, en, score, anchored, matched_txt = raw_times[li]
        if previous_valid_idx is not None:
            prev_end = raw_times[previous_valid_idx][1]
            if st < prev_end:
                boundary = (st + prev_end) / 2.0
                raw_times[previous_valid_idx][1] = max(raw_times[previous_valid_idx][0] + 0.05, boundary)
                st = max(boundary, raw_times[previous_valid_idx][1])
        if en <= st:
            en = min(duration, st + 0.08)
        raw_times[li][0] = max(0.0, st)
        raw_times[li][1] = min(duration, en)
        previous_valid_idx = li

    lines = []
    performed_token_count = 0
    unmatched_line_indices = []
    for li, line in enumerate(can):
        if raw_times[li] is None:
            unmatched_line_indices.append(li + 1)
            continue
        st, en, score, anchored, matched_txt = raw_times[li]
        if not anchored:
            unmatched_line_indices.append(li + 1)
        if en <= st:
            continue
        performed_token_count += len(line["tokens"])
        words = interpolate_word_timings(
            line["tokens"], flat_by_line[li], mapping, asr_words, st, en
        )
        lines.append({
            "lineIndex": li,
            "sourceLineIndex": li,
            "startSeconds": round(st, 3),
            "endSeconds": round(en, 3),
            "text": line["text"],
            "matchedAsrText": matched_txt,
            "confidence": round(score, 4),
            "alignmentMode": "asr_anchor" if anchored else "interpolated_between_anchors",
            "words": words,
        })

    for w in asr_words:
        w.pop("_forms", None)

    avg = sum(anchor_scores) / len(anchor_scores) if anchor_scores else 0.0
    performed_line_count = len(lines)
    performed_source_indexes = {line["sourceLineIndex"] for line in lines}
    performed_anchor_count = sum(1 for li in performed_source_indexes if by_line[li])
    performed_anchor_tokens = sum(
        len(by_line[li]) for li in performed_source_indexes
    )
    # Measure longest contiguous run of unanchored canonical lines (catches missing Part 2 blocks)
    max_unanchored_run = 0
    cur_unanchored = 0
    for li in range(len(can)):
        if not by_line[li]:
            cur_unanchored += 1
            if cur_unanchored > max_unanchored_run:
                max_unanchored_run = cur_unanchored
        else:
            cur_unanchored = 0

    return lines, {
        "anchorLineCount": performed_anchor_count,
        "interpolatedLineCount": max(0, performed_line_count - performed_anchor_count),
        "unsungTrailingLineCount": max(0, len(can) - performed_line_count),
        "performedLineCount": performed_line_count,
        "anchorTokenCount": performed_anchor_tokens,
        "canonicalTokenCount": performed_token_count,
        "fullCanonicalLineCount": len(can),
        "fullCanonicalTokenCount": len(flat_tokens),
        "averageTokenMatchConfidence": avg,
        "unmatchedLineIndices": unmatched_line_indices,
        "maxUnanchoredRunLength": max_unanchored_run,
    }

def ensure_ffmpeg_on_path():
    """audio-separator shells out to ffmpeg; a Node-launched Python may not have it on PATH."""
    import os, shutil
    if shutil.which("ffmpeg"):
        return
    candidates = []
    if os.environ.get("FFMPEG_BIN"):
        candidates.append(os.environ["FFMPEG_BIN"])
    local = os.environ.get("LOCALAPPDATA", "")
    if local:
        candidates.append(os.path.join(local, "Microsoft", "WinGet", "Links", "ffmpeg.exe"))
    for c in candidates:
        if c and os.path.exists(c):
            os.environ["PATH"] = os.path.dirname(c) + os.pathsep + os.environ.get("PATH", "")
            return

def isolate_vocals(audio_path, work_dir):
    """Strip the instruments so the speech model only hears the singing voice."""
    ensure_ffmpeg_on_path()
    try:
        from audio_separator.separator import Separator
    except Exception as e:
        print(f"[auto_align] vocal isolation unavailable: {e}", file=sys.stderr)
        return None
    work = Path(work_dir); work.mkdir(parents=True, exist_ok=True)
    existing = sorted(work.glob("*(Vocals)*.wav"))
    src = Path(audio_path)
    existing = [p for p in existing if p.stat().st_mtime >= src.stat().st_mtime]
    if existing:
        return str(existing[-1])
    try:
        try:
            sep = Separator(output_dir=str(work), output_single_stem="Vocals", log_level=30)
            sep.load_model("UVR-MDX-NET-Voc_FT.onnx")
        except (PermissionError, OSError):
            fallback_models = Path.cwd() / ".data" / "models" / "audio-separator"
            fallback_models.mkdir(parents=True, exist_ok=True)
            sep = Separator(
                output_dir=str(work),
                model_file_dir=str(fallback_models),
                output_single_stem="Vocals",
                log_level=30,
            )
            sep.load_model("UVR-MDX-NET-Voc_FT.onnx")
        out = sep.separate(str(src))
        for name in out:
            p = Path(name) if Path(name).is_absolute() else work / name
            if p.exists():
                return str(p)
    except Exception as e:
        print(f"[auto_align] vocal isolation failed, using full mix: {e}", file=sys.stderr)
    return None

def pcm_audio_fingerprint(audio_path):
    """Hash decoded PCM frames for WAV masters so metadata/header-only revisions reuse ASR safely."""
    try:
        h = hashlib.sha256()
        with wave.open(str(audio_path), "rb") as wf:
            params = f"{wf.getnchannels()}|{wf.getsampwidth()}|{wf.getframerate()}|{wf.getnframes()}".encode("ascii")
            h.update(params)
            while True:
                chunk = wf.readframes(65536)
                if not chunk:
                    break
                h.update(chunk)
        return h.hexdigest()
    except Exception:
        p = Path(audio_path)
        h = hashlib.sha256()
        with p.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b""):
                h.update(chunk)
        return h.hexdigest()

def _pid_alive(pid):
    """True if a process with this pid exists (Windows-safe: never sends a signal)."""
    import os
    if pid <= 0:
        return False
    if os.name == "nt":
        import ctypes
        PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
        STILL_ACTIVE = 259
        h = ctypes.windll.kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not h:
            return False
        try:
            code = ctypes.c_ulong()
            ok = ctypes.windll.kernel32.GetExitCodeProcess(h, ctypes.byref(code))
            return bool(ok) and code.value == STILL_ACTIVE
        finally:
            ctypes.windll.kernel32.CloseHandle(h)
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False

def acquire_alignment_lock(output_path):
    """One alignment per draft at a time, across ALL callers."""
    import os, json, atexit, time
    lock = Path(output_path).parent / ".align.lock"
    if lock.exists():
        try:
            info = json.loads(lock.read_text(encoding="utf-8"))
        except Exception:
            info = {}
        other = int(info.get("pid", 0) or 0)
        if other and other != os.getpid() and _pid_alive(other):
            raise RuntimeError(
                f"Another alignment is already running for this draft (pid {other}, started {info.get('startedAt')}). "
                "Wait for it to finish instead of starting a duplicate."
            )
    lock.write_text(json.dumps({"pid": os.getpid(), "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S")}), encoding="utf-8")
    def _release():
        try:
            if lock.exists() and json.loads(lock.read_text(encoding="utf-8")).get("pid") == os.getpid():
                lock.unlink()
        except Exception:
            pass
    atexit.register(_release)

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--audio",required=True)
    ap.add_argument("--lyrics",required=True)
    ap.add_argument("--output",required=True)
    ap.add_argument("--model",default="large-v3")
    ap.add_argument("--language",default=None)
    ap.add_argument("--force-transcribe", action="store_true")
    ap.add_argument("--no-isolate", action="store_true", help="Skip vocal isolation (use the full mix)")
    ap.add_argument("--use-prompt", action="store_true", help="Feed the lyrics to Whisper as a prompt")
    args=ap.parse_args()
    acquire_alignment_lock(args.output)

    lyrics=Path(args.lyrics).read_text(encoding="utf-8-sig")
    lyrics_sha = hashlib.sha256(lyrics.encode("utf-8")).hexdigest()
    can=canonical_lines(lyrics)
    if not can:
        raise RuntimeError("No canonical lyric lines found.")

    cache_path = Path(args.output).with_suffix(".asr.json")
    pcm_sha = pcm_audio_fingerprint(args.audio)
    fingerprint = f"{args.model}|{args.language or ''}|pcm={pcm_sha}|iso={not args.no_isolate}|prompt={args.use_prompt}"
    wildcard_prefix_ok = args.language in (None, "ur", "hi")
    asr_words=[]
    transcript=[]
    detected_language=args.language
    language_probability=1.0 if args.language else 0.0
    duration=0.0

    cached=None
    if cache_path.exists() and not args.force_transcribe:
        try:
            cached=json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            cached=None
        if cached:
            cached_fp = str(cached.get("fingerprint") or "")
            cached_lang = str(cached.get("detectedLanguage") or "")
            same_exact_fp = (cached_fp == fingerprint)
            # Also reuse an auto-detected ur/hi ASR checkpoint for the exact same audio PCM + model
            same_pcm_ur_hi = (
                wildcard_prefix_ok
                and cached_lang in ("ur", "hi")
                and f"|pcm={pcm_sha}|iso={not args.no_isolate}|prompt={args.use_prompt}" in cached_fp
                and cached_fp.startswith(f"{args.model}|")
            )
            if not (same_exact_fp or same_pcm_ur_hi) or not cached.get("asrWords"):
                cached = None

    if cached:
        asr_words=cached.get("asrWords",[])
        for w in asr_words:
            w["norm"] = norm(w.get("text") or w.get("norm") or "")
        asr_words = [w for w in asr_words if w["norm"]]
        transcript=[cached.get("transcript","")]
        detected_language=cached.get("detectedLanguage",detected_language)
        language_probability=float(cached.get("languageProbability",language_probability) or 0)
        duration=float(cached.get("durationSeconds",0) or 0)
    else:
        asr_audio = args.audio
        if not args.no_isolate:
            vocals = isolate_vocals(args.audio, Path(args.output).parent / "vocals")
            if vocals:
                asr_audio = vocals
                print(f"[auto_align] transcribing isolated vocals: {vocals}", file=sys.stderr)
        model=WhisperModel(args.model, device="cpu", compute_type="int8")
        segments, info=model.transcribe(
            asr_audio,
            language=args.language,
            beam_size=5,
            vad_filter=False,
            word_timestamps=True,
            condition_on_previous_text=False,
            no_speech_threshold=0.85,
            initial_prompt=(lyrics[:4000] if args.use_prompt else None)
        )
        for seg in segments:
            transcript.append(seg.text.strip())
            for w in (seg.words or []):
                n=norm(w.word)
                if not n: continue
                asr_words.append({"text":w.word.strip(),"norm":n,"start":float(w.start),"end":float(w.end),"probability":float(getattr(w,"probability",0) or 0)})

        # Automatic >12s dropped-window recovery
        if len(asr_words) >= 2:
            import os, subprocess, tempfile
            gaps = []
            for idx in range(len(asr_words) - 1):
                g_start = float(asr_words[idx]["end"])
                g_end = float(asr_words[idx + 1]["start"])
                if g_end - g_start >= 12.0:
                    gaps.append((g_start, g_end))
            if gaps:
                ffmpeg_bin = os.environ.get("FFMPEG_BIN", "ffmpeg")
                recovered_all = []
                with tempfile.TemporaryDirectory(prefix="align-gap-") as td:
                    for gi, (gs, ge) in enumerate(gaps):
                        cur = max(0.0, gs - 0.3)
                        while cur < ge - 0.5:
                            win_dur = min(12.0, (ge + 0.3) - cur)
                            clip = str(Path(td) / f"gap_{gi}_{int(cur)}.wav")
                            try:
                                subprocess.run(
                                    [ffmpeg_bin, "-hide_banner", "-loglevel", "error", "-y", "-ss", str(cur), "-t", str(win_dur), "-i", str(asr_audio), clip],
                                    check=True,
                                )
                                g_segs, _ = model.transcribe(
                                    clip,
                                    language=args.language,
                                    beam_size=5,
                                    vad_filter=False,
                                    word_timestamps=True,
                                    condition_on_previous_text=False,
                                    no_speech_threshold=1.0,
                                    log_prob_threshold=-10.0,
                                    compression_ratio_threshold=10.0,
                                )
                                for seg in g_segs:
                                    for w in (seg.words or []):
                                        n = norm(w.word)
                                        if not n:
                                            continue
                                        ws = round(float(w.start) + cur, 3)
                                        we = round(float(w.end) + cur, 3)
                                        if ws >= gs + 0.05 and we <= ge - 0.05:
                                            recovered_all.append({
                                                "text": w.word.strip(),
                                                "norm": n,
                                                "start": ws,
                                                "end": we,
                                                "probability": float(getattr(w, "probability", 0) or 0),
                                            })
                            except Exception as rec_err:
                                print(f"[auto_align] gap recovery skipped ({cur:.1f}s): {rec_err}", file=sys.stderr)
                            cur += 11.5
                if recovered_all:
                    asr_words.extend(recovered_all)
                    asr_words.sort(key=lambda x: (float(x["start"]), float(x["end"])))
                    print(f"[auto_align] recovered {len(recovered_all)} words across {len(gaps)} dropped Whisper window(s).", file=sys.stderr)
        detected_language=getattr(info,"language",args.language)
        language_probability=float(getattr(info,"language_probability",0) or 0)
        duration=float(getattr(info,"duration",0) or 0)
        cache_path.write_text(json.dumps({
            "fingerprint":fingerprint,
            "model":args.model,
            "detectedLanguage":detected_language,
            "languageProbability":language_probability,
            "durationSeconds":duration,
            "transcript":" ".join(transcript).strip(),
            "asrWords":asr_words,
        },ensure_ascii=False),encoding="utf-8")

    if not asr_words:
        raise RuntimeError("Speech engine returned no timestamped words.")
    if duration <= 0:
        duration=max(w["end"] for w in asr_words)

    lines, metrics = build_aligned_lines(can, asr_words, duration)
    if not lines:
        raise RuntimeError("Could not align canonical lyrics to recognized vocals.")

    # Coverage denominators: require coverage across FULL canonical lines as well when multi-part lyrics exceed audio!
    # Wait: anchorCoverage against full canonical lines ensures an incomplete Part-1-only recording
    # against a 2-part lyric sheet ALSO fails if >=45% of the song's canonical lines are missing!
    full_can_count = max(1, len(can))
    full_tok_count = max(1, metrics["fullCanonicalTokenCount"])
    anchor_cov = round(metrics["anchorLineCount"] / full_can_count, 4)
    performed_anchor_cov = round(metrics["anchorLineCount"] / max(1, metrics["performedLineCount"]), 4)
    token_cov = round(metrics["anchorTokenCount"] / full_tok_count, 4)
    performed_token_cov = round(metrics["anchorTokenCount"] / max(1, metrics["canonicalTokenCount"]), 4)
    avg_conf = round(metrics["averageTokenMatchConfidence"], 4)
    passed_gates = (anchor_cov >= 0.55 and token_cov >= 0.30 and avg_conf >= 0.45)

    payload={
        "alignerVersion": ALIGNER_VERSION,
        "engine":"faster-whisper",
        "model":args.model,
        "detectedLanguage":detected_language,
        "languageProbability":language_probability,
        "durationSeconds":duration,
        "masterPcmSha256": pcm_sha,
        "canonicalLyricsSha256": lyrics_sha,
        "passedQualityGates": passed_gates,
        "transcript":" ".join(transcript).strip(),
        "asrWordCount":len(asr_words),
        "canonicalLineCount":len(can),
        "performedLineCount":metrics["performedLineCount"],
        "unsungTrailingLineCount":metrics["unsungTrailingLineCount"],
        "alignedLineCount":len(lines),
        "anchorLineCount":metrics["anchorLineCount"],
        "interpolatedLineCount":metrics["interpolatedLineCount"],
        "anchorTokenCount":metrics["anchorTokenCount"],
        "canonicalTokenCount":metrics["canonicalTokenCount"],
        "fullCanonicalTokenCount":metrics["fullCanonicalTokenCount"],
        "anchorCoverage": anchor_cov,
        "performedAnchorCoverage": performed_anchor_cov,
        "tokenCoverage": token_cov,
        "performedTokenCoverage": performed_token_cov,
        "averageMatchConfidence": avg_conf,
        "maxUnanchoredRunLength": metrics["maxUnanchoredRunLength"],
        "unmatchedLineIndices": metrics["unmatchedLineIndices"],
        "lines":lines
    }
    Path(args.output).write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding="utf-8")

if __name__=="__main__":
    try:
        main()
    except Exception as e:
        print(str(e),file=sys.stderr)
        sys.exit(1)
