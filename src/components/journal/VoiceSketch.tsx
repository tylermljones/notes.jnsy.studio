"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sketchSlot, type Journal, type Sketch, type SketchLayer } from "@/lib/journal";
import { deleteFile, getFile } from "@/lib/journalDb";
import { addDraft, removeDraft } from "@/lib/draft";
import type { Engine } from "@/lib/engine";
import { mixAudible, recordMode, removeLayerFromSketch, resampleLinear, setupLocked } from "@/lib/sketchCard";
import { audibleStems } from "@/lib/stems";
import { loopSeconds } from "@/lib/sketchTiming";
import { SketchPlayer } from "@/lib/sketchPlayer";
import { decodeWavMono, encodeWav } from "@/lib/wav";
import { saveTake } from "./sketchSave";
import type { UpdateJournal } from "./useJournal";

const SEEN_KEY = "voiceSketchHeadphonesSeen";
const COUNT_IN_BEATS = 4; // one bar

type Phase = "idle" | "starting" | "countIn" | "recording" | "saving";

/** A number box that only commits valid values, so typing "9" on the way to "90" doesn't fight you. */
function NumberField({ label, value, min, max, step = 1, disabled, onCommit }: { label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onCommit: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <label className="sketch-num">
      <span className="field-label">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={text}
        disabled={disabled}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== "" && Number.isFinite(n) && n >= min && n <= max) onCommit(n);
        }}
        onBlur={() => setText(String(value))}
      />
    </label>
  );
}

/** One voice sketch: a loop you record layers onto, one pass at a time. */
export function VoiceSketch({ journal, sketch, update, engine }: { journal: Journal; sketch: Sketch; update: UpdateJournal; engine: Engine }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState(false);
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [makingDraft, setMakingDraft] = useState(false);
  const [draftMessage, setDraftMessage] = useState<string | null>(null);

  // The card is async-heavy, so handlers read the newest props through refs rather than stale closures.
  const sketchRef = useRef(sketch);
  sketchRef.current = sketch;
  const updateRef = useRef(update);
  updateRef.current = update;
  const playerRef = useRef<SketchPlayer | null>(null);
  const modeRef = useRef<"free" | "pass">("pass");
  const loadedSig = useRef("");
  const chain = useRef<Promise<void>>(Promise.resolve());
  // Cut-short handling: a take is open from pressing Record until its layer is saved.
  const takeOpen = useRef(false);
  const wantCancel = useRef(false); // asked to end before the mic had opened, so end it the moment it does
  const unmounted = useRef(false);
  const loopStartRef = useRef(0); // ctx time the take's loop begins, to count down to
  const [countdown, setCountdown] = useState<number | null>(null);

  const editSketch = (patch: Partial<Sketch>) =>
    update((j) => ({ ...j, lastStage: "assets", sketches: (j.sketches ?? []).map((s) => (s.id === sketch.id ? { ...s, ...patch } : s)) }));
  const editLayer = (id: string, patch: Partial<SketchLayer>) =>
    update((j) => ({
      ...j,
      lastStage: "assets",
      sketches: (j.sketches ?? []).map((s) => (s.id === sketch.id ? { ...s, layers: s.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) } : s)),
    }));

  // The player (and its AudioContext) is made on the first Play or Record: browsers want a tap first.
  const ensurePlayer = () => {
    if (playerRef.current) return playerRef.current;
    const p = new SketchPlayer();
    p.onStateChange = (s, loopStart) => {
      loopStartRef.current = loopStart;
      setPhase(s);
      // The take's end hook is only set just after this fires, hence the microtask.
      if (wantCancel.current && s !== "idle") queueMicrotask(() => p.cancel());
    };
    playerRef.current = p;
    return p;
  };

  // Layers whose audio lives on another device have no file here, so they're never loaded.
  const sig = `${loopSeconds(sketch)}|${sketch.layers.map((l) => `${l.id}:${l.nudgeMs}:${l.fileElsewhere ? 1 : 0}`).join(",")}`;

  /** Read each layer's WAV and hand them to the player. Does nothing if what's loaded is already current. */
  const loadLayers = useCallback((p: SketchPlayer) => {
    chain.current = chain.current.then(async () => {
      const s = sketchRef.current;
      const want = `${loopSeconds(s)}|${s.layers.map((l) => `${l.id}:${l.nudgeMs}:${l.fileElsewhere ? 1 : 0}`).join(",")}`;
      if (want === loadedSig.current) return;
      const buffers = new Map<string, Float32Array>();
      const gone = new Set<string>();
      const rate = p.ctx.sampleRate;
      for (const l of s.layers) {
        if (l.fileElsewhere) continue;
        try {
          const blob = await getFile(journal.id, sketchSlot(s.id, l.id));
          if (!blob) { gone.add(l.id); continue; }
          const wav = decodeWavMono(await blob.arrayBuffer());
          // A layer saved on a device with another audio rate is resampled (linearly) to this one's.
          buffers.set(l.id, resampleLinear(wav.samples, wav.sampleRate, rate));
        } catch {
          gone.add(l.id);
        }
      }
      p.setSketch(s, buffers, rate);
      loadedSig.current = want;
      setMissing(gone);
      setPlaying(false);
    });
    return chain.current;
  }, [journal.id]);

  // Layers added, removed or nudged: reload (only once a player exists, i.e. after the first Play/Record).
  useEffect(() => {
    if (playerRef.current) void loadLayers(playerRef.current);
  }, [sig, loadLayers]);

  // A take that ends by itself must still be kept: the page is hidden or closed (tab switch, phone call,
  // locking the phone) or the card is going away. Cancelling resolves the take with what was captured,
  // and startTake saves that as "Layer N (cut short)".
  const cutShort = useCallback(() => {
    if (!takeOpen.current) return;
    wantCancel.current = true;
    playerRef.current?.cancel();
  }, []);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") cutShort();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", cutShort);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", cutShort);
    };
  }, [cutShort]);

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
      if (takeOpen.current) cutShort(); // startTake saves it, then disposes the player
      else {
        playerRef.current?.dispose();
        playerRef.current = null;
      }
    };
  }, [cutShort]);

  // Count down to the loop start. With the click on it counts beats (the same ones you hear); with it
  // off there is nothing to hear, so it counts whole seconds. Drawn from the audio clock, not a timer's own count.
  useEffect(() => {
    if (phase !== "countIn") {
      setCountdown(null);
      return;
    }
    const tick = () => {
      const p = playerRef.current;
      if (!p) return;
      const left = loopStartRef.current - p.ctx.currentTime;
      const s = sketchRef.current;
      const n = s.click ? Math.min(COUNT_IN_BEATS, Math.ceil((left * s.bpm) / 60)) : Math.ceil(left);
      setCountdown(n >= 1 ? n : null);
    };
    tick();
    const id = setInterval(tick, 50);
    return () => clearInterval(id);
  }, [phase]);

  const recording = phase !== "idle";
  const mode = recordMode(sketch);
  const playable = sketch.layers.some((l) => !l.fileElsewhere && !missing.has(l.id));

  const startTake = async () => {
    setError(null);
    setNotice(false);
    setPhase("starting");
    const p = ensurePlayer();
    takeOpen.current = true;
    wantCancel.current = false;
    const finish = () => {
      takeOpen.current = false;
      wantCancel.current = false;
      // The card left the screen mid-take; the player was kept alive only to finish this.
      if (unmounted.current) {
        p.dispose();
        if (playerRef.current === p) playerRef.current = null;
      }
    };
    modeRef.current = recordMode(sketchRef.current);
    let take;
    try {
      await loadLayers(p);
      const s = sketchRef.current;
      take = modeRef.current === "free" ? await p.recordFree() : await p.recordPass({ sketch: s, countInBeats: COUNT_IN_BEATS });
    } catch (e) {
      finish();
      setPhase("idle");
      setError(e instanceof Error ? e.message : "Couldn't start recording.");
      return;
    }
    setPhase("saving");
    const err = await saveTake({ journalId: journal.id, sketchId: sketchRef.current.id, take, update: updateRef.current });
    finish();
    setPhase("idle");
    setError(err);
  };

  const onRecord = () => {
    if (!localStorage.getItem(SEEN_KEY)) setNotice(true);
    else void startTake();
  };
  const dismissNotice = () => {
    localStorage.setItem(SEEN_KEY, "1");
    void startTake();
  };

  const stopTake = () => {
    const p = playerRef.current;
    if (!p) return;
    // Free takes end by pressing Stop (that length is the loop). A pass stopped early is cut short.
    if (modeRef.current === "free") p.finish();
    else p.cancel();
  };

  const togglePlay = async () => {
    setError(null);
    if (playing) {
      playerRef.current?.stop();
      setPlaying(false);
      return;
    }
    const p = ensurePlayer();
    await loadLayers(p);
    await p.play();
    setPlaying(true);
  };

  // Same rule as the stems: any solo means only soloed layers are heard. A heard layer with no file here can't be mixed.
  const audible = audibleStems(sketch.layers);
  const heard = sketch.layers.filter((l) => audible.has(l.id));
  const heardElsewhere = heard.some((l) => l.fileElsewhere || missing.has(l.id));
  const draftHint =
    sketch.layers.length === 0 ? "Record a layer first."
    : heard.length === 0 ? "No layer is audible. Unmute a layer first."
    : heardElsewhere ? "A layer you can hear has its file on your other device."
    : "";

  const useAsDraft = async () => {
    setDraftMessage(null);
    const previous = journal;
    if (previous.draft && !window.confirm("Using this as the draft replaces the current draft and removes its audit notes. Carry on?")) return;
    setMakingDraft(true);
    try {
      const layers: (SketchLayer & { samples: Float32Array })[] = [];
      let rate = 0;
      for (const l of sketch.layers) {
        if (!audible.has(l.id)) continue;
        const blob = await getFile(journal.id, sketchSlot(sketch.id, l.id));
        if (!blob) throw new Error(`${l.name || "A layer"}'s audio is missing on this device.`);
        const wav = decodeWavMono(await blob.arrayBuffer());
        rate ||= wav.sampleRate;
        layers.push({ ...l, samples: resampleLinear(wav.samples, wav.sampleRate, rate) });
      }
      const mixed = mixAudible(layers, rate);
      if (!mixed) throw new Error("No layer is audible.");
      // File names can't hold slashes, and a leading dot would be skipped as a hidden file.
      const base = (sketch.name.trim().replace(/[\\/:*?"<>|]+/g, " ").replace(/^\.+/, "").trim()) || "Voice sketch";
      const file = new File([encodeWav(mixed, rate)], `${base}.wav`, { type: "audio/wav" });
      const { draft } = await addDraft(journal, file, engine, () => {}, new AbortController().signal);
      // The old draft goes only once the new one is safely in, so a failure keeps it.
      if (previous.draft) await removeDraft(previous);
      // A new draft starts a fresh audit: the old draft's notes no longer line up with it.
      updateRef.current((j) => ({ ...j, lastStage: "draft", draft, auditNotes: [] }));
    } catch (e) {
      setDraftMessage(e instanceof Error && e.message ? e.message : "Couldn't make the draft.");
    } finally {
      setMakingDraft(false);
    }
  };

  const removeLayer = async (l: SketchLayer) => {
    if (!window.confirm(`Delete ${l.name || "this layer"}? This can't be undone.`)) return;
    await deleteFile(journal.id, sketchSlot(sketch.id, l.id));
    update((j) => removeLayerFromSketch(j, sketch.id, l.id));
  };

  const removeSketch = async () => {
    if (sketch.layers.length > 0 && !window.confirm(`Delete ${sketch.name || "this voice sketch"} and its ${sketch.layers.length} layer${sketch.layers.length === 1 ? "" : "s"}? This can't be undone.`)) return;
    for (const l of sketch.layers) await deleteFile(journal.id, sketchSlot(sketch.id, l.id));
    update((j) => ({ ...j, sketches: (j.sketches ?? []).filter((s) => s.id !== sketch.id) }));
  };

  const status =
    phase === "starting" ? "Opening the microphone…"
    : phase === "countIn" ? (countdown ? `Count-in ${countdown}` : "Count-in")
    : phase === "recording" ? "Recording"
    : phase === "saving" ? "Saving…"
    : "";

  const locked = setupLocked(sketch);

  return (
    <div className="sketch-card" data-testid="voice-sketch">
      <div className="sketch-head">
        <label className="field sketch-name">
          <span className="field-label">Sketch name</span>
          <input value={sketch.name} onChange={(e) => editSketch({ name: e.target.value })} />
        </label>
        <button type="button" className="link danger" aria-label={`Delete ${sketch.name || "voice sketch"}`} onClick={() => void removeSketch()} disabled={recording}>
          Delete sketch
        </button>
      </div>

      <div className="sketch-setup">
        <NumberField label="BPM" value={sketch.bpm} min={30} max={300} disabled={locked || recording} onCommit={(n) => editSketch({ bpm: n })} />
        <NumberField label="Bars" value={sketch.bars} min={1} max={16} disabled={locked || recording} onCommit={(n) => editSketch({ bars: n })} />
        <label className="sketch-click">
          <input type="checkbox" checked={sketch.click} disabled={locked || recording} onChange={(e) => editSketch({ click: e.target.checked })} />
          <span>Click</span>
        </label>
      </div>
      {locked && <p className="field-hint muted">BPM, bars and click are fixed once there is a layer. Delete every layer to change them.</p>}
      {!sketch.click && !locked && <p className="field-hint muted">With the click off, press Record, then Stop. How long you record sets the loop length.</p>}

      <div className="sketch-controls">
        {recording ? (
          <button type="button" className="btn primary" onClick={stopTake} disabled={phase === "starting" || phase === "saving"}>
            Stop
          </button>
        ) : (
          <button type="button" className="btn primary" onClick={onRecord}>
            Record layer
          </button>
        )}
        <button type="button" className="btn" onClick={() => void togglePlay()} disabled={recording || (!playing && !playable)}>
          {playing ? "Stop playing" : "Play"}
        </button>
        <span role="status" className={`sketch-status${phase === "recording" ? " rec" : phase === "countIn" ? " count" : ""}`}>
          {(phase === "recording" || phase === "countIn") && <span className="sketch-dot" aria-hidden="true" />}
          {status}
        </span>
      </div>
      <p className="field-hint muted">Use headphones.</p>

      {notice && (
        <div className="sketch-notice" role="group" aria-label="Before you record">
          <p>Use headphones, or the earlier layers will bleed into the new one.</p>
          <button type="button" className="btn" onClick={dismissNotice}>OK</button>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {sketch.layers.length > 0 && (
        <ul className="sketch-layers">
          {sketch.layers.map((l) => {
            const elsewhere = l.fileElsewhere || missing.has(l.id);
            return (
              <li key={l.id} className="sketch-layer">
                <input className="sketch-layer-name" aria-label="Layer name" value={l.name} onChange={(e) => editLayer(l.id, { name: e.target.value })} />
                {elsewhere ? (
                  <span className="muted sketch-elsewhere">File is on your other device</span>
                ) : (
                  <>
                    <input
                      type="range"
                      className="sketch-vol"
                      aria-label={`Volume for ${l.name || "layer"}`}
                      min={-60}
                      max={6}
                      step={1}
                      value={l.volumeDb}
                      onChange={(e) => {
                        const volumeDb = Number(e.target.value);
                        editLayer(l.id, { volumeDb });
                        playerRef.current?.setLayerState(l.id, { volumeDb });
                      }}
                    />
                    <button
                      type="button"
                      className="btn sketch-ms"
                      aria-pressed={l.muted}
                      aria-label={`Mute ${l.name || "layer"}`}
                      onClick={() => {
                        editLayer(l.id, { muted: !l.muted });
                        playerRef.current?.setLayerState(l.id, { muted: !l.muted });
                      }}
                    >
                      M
                    </button>
                    <button
                      type="button"
                      className="btn sketch-ms"
                      aria-pressed={l.soloed}
                      aria-label={`Solo ${l.name || "layer"}`}
                      onClick={() => {
                        editLayer(l.id, { soloed: !l.soloed });
                        playerRef.current?.setLayerState(l.id, { soloed: !l.soloed });
                      }}
                    >
                      S
                    </button>
                    <label className="sketch-nudge">
                      <span className="field-label">Nudge (ms)</span>
                      <input
                        type="number"
                        step={5}
                        min={-200}
                        max={200}
                        value={l.nudgeMs}
                        aria-label={`Nudge for ${l.name || "layer"} in milliseconds`}
                        onChange={(e) => {
                          const n = Math.max(-200, Math.min(200, Math.round(Number(e.target.value) || 0)));
                          editLayer(l.id, { nudgeMs: n });
                        }}
                      />
                    </label>
                  </>
                )}
                <button type="button" className="link danger" aria-label={`Delete ${l.name || "layer"}`} disabled={recording} onClick={() => void removeLayer(l)}>
                  Delete
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {sketch.layers.length > 0 && (
        <div className="sketch-draft">
          <button type="button" className="btn" onClick={() => void useAsDraft()} disabled={recording || makingDraft || draftHint !== ""}>
            {makingDraft ? "Making the draft…" : "Use as draft"}
          </button>
          <p className="field-hint muted">{draftHint || "Mixes the layers you can hear into one pass and puts it in step 3, Assemble draft."}</p>
          {draftMessage && <p className="error" role="alert">{draftMessage}</p>}
        </div>
      )}
    </div>
  );
}
