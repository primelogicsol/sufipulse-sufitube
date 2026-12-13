# SUAAE Phase 04: Native Studio media sources

Read-only local source inspection. No rendering or publication is performed.

Use the exact recorded native orientation/format. Never use a blurred landscape
fallback for portrait, a clean master in place of a lyric master, or an
unversioned file. For existing masters, use current Studio dependency fingerprints,
the disk checksum, verified dimensions and A/B/C boundaries. Lyric sources
additionally require the current caption report and progressive gold mode.

Time coordinates: clip plans use Part B master-audio seconds. Native master
video seconds = Part A duration + selected Part B seconds, only for supported
audio policies. Clips cannot enter Part C. The source service exposes a gated
administrator read-only API; no local paths are returned by that API.

The source fingerprint records current artwork/background/audio file hashes
and the selected native master identities. It is not a cryptographic receipt of
the original upload. Before production rendering/distribution, bind the actual
approved artwork and native sources to the genuine upload session; recheck
source identity before and after rendering. The original landscape master for
Noor Ka Tarjuman has a missing dependency fingerprint and remains blocked.
Do not backfill unverifiable metadata.

No automated crop, new Canva design, full-length master re-render, caption
rewriting, or social publish is performed by this phase. Responsive cover
derivatives and verified range rendering are later phases.
