/**
 * RoboSense / ECHO - Step 2 Hardware Spike (Temporary Audio Test)
 * Verifies whether the laptop speaker + microphone can emit and capture
 * an ultrasonic/near-ultrasonic tone (19 kHz, with 14-18 kHz fallback)
 * with echoCancellation, noiseSuppression, and autoGainControl disabled.
 *
 * NOTE: Hardware spike only — does NOT implement sonar ranging or storage.
 */

export const TEST_FREQUENCIES_HZ = Object.freeze([19000, 18000, 17000, 16000, 15000, 14000]);
export const PRIORITY_SWEEP_FREQUENCIES_HZ = Object.freeze([19000, 17000, 16000, 14000]);
export const REFERENCE_FREQ_HZ = 12000;
export const DEFAULT_TARGET_FREQ_HZ = 19000;
export const DEFAULT_TONE_GAIN = 0.15;
export const ECHO_PASS_THRESHOLD_DB = 30;

export function frequencyToBin(freqHz, sampleRate, fftSize) {
    if (!sampleRate || !fftSize) return 0;
    const nyquist = sampleRate / 2;
    const clampedFreq = Math.max(0, Math.min(nyquist, freqHz));
    const maxBin = Math.floor(fftSize / 2) - 1;
    return Math.max(0, Math.min(maxBin, Math.round((clampedFreq * fftSize) / sampleRate)));
}

/**
 * Returns the peak dBFS value within +/- toleranceHz around centerFreqHz.
 */
export function measureBandPeakDb(freqData, centerFreqHz, sampleRate, fftSize, toleranceHz = 150) {
    if (!freqData || freqData.length === 0 || !sampleRate || !fftSize) {
        return -Infinity;
    }

    const binWidth = sampleRate / fftSize;
    const centerBin = frequencyToBin(centerFreqHz, sampleRate, fftSize);
    const binRadius = Math.max(1, Math.round(toleranceHz / binWidth));
    const startBin = Math.max(0, centerBin - binRadius);
    const endBin = Math.min(freqData.length - 1, centerBin + binRadius);

    let peak = -Infinity;
    for (let i = startBin; i <= endBin; i += 1) {
        const val = freqData[i];
        if (Number.isFinite(val) && val > peak) {
            peak = val;
        }
    }
    return peak;
}

/**
 * Compares target tone level against 12 kHz reference level against the ECHO guide's
 * >= 30 dB criterion (with echo cancellation disabled).
 */
export function evaluateSpectrumComparison(
    freqData,
    targetFreqHz,
    sampleRate,
    fftSize,
    trackSettings = null
) {
    const targetDb = measureBandPeakDb(freqData, targetFreqHz, sampleRate, fftSize);
    const ref12kDb = measureBandPeakDb(freqData, REFERENCE_FREQ_HZ, sampleRate, fftSize);

    const safeTarget = Number.isFinite(targetDb) ? targetDb : -120;
    const safeRef = Number.isFinite(ref12kDb) ? ref12kDb : -120;
    const deltaDb = safeTarget - safeRef;
    const nyquistHz = sampleRate / 2;
    const meetsDbCriterion = deltaDb >= ECHO_PASS_THRESHOLD_DB;
    const ecExplicitlyEnabled = trackSettings?.echoCancellationDisabled === false;

    let verdict = "FAIL";
    let passed = false;
    let recommendation =
        `FAIL: +${deltaDb.toFixed(1)} dB is below ECHO's +${ECHO_PASS_THRESHOLD_DB} dB requirement ` +
        `(short by ${(ECHO_PASS_THRESHOLD_DB - deltaDb).toFixed(1)} dB). Test 19, 17, 16, and 14 kHz; ` +
        `if none reach +${ECHO_PASS_THRESHOLD_DB} dB, use the camera-plus-audio fallback.`;

    if (targetFreqHz >= nyquistHz - 500) {
        verdict = "UNSUPPORTED_SAMPLE_RATE";
        recommendation = `FAIL: Sample rate (${sampleRate} Hz) is too low for ${targetFreqHz / 1000} kHz (Nyquist ${nyquistHz / 1000} kHz).`;
    } else if (ecExplicitlyEnabled) {
        verdict = "FAIL_EC_ENABLED";
        recommendation = "FAIL: Echo cancellation is still ENABLED by the browser/OS. Disable audio enhancements or use fallback.";
    } else if (meetsDbCriterion) {
        verdict = "PASS";
        passed = true;
        recommendation =
            `PASS: ${(targetFreqHz / 1000).toFixed(0)} kHz is +${deltaDb.toFixed(1)} dB over 12 kHz ` +
            `(>= +${ECHO_PASS_THRESHOLD_DB} dB ECHO criterion).`;
    }

    return {
        targetFreqHz,
        referenceFreqHz: REFERENCE_FREQ_HZ,
        requiredDeltaDb: ECHO_PASS_THRESHOLD_DB,
        targetDb: Number(safeTarget.toFixed(1)),
        ref12kDb: Number(safeRef.toFixed(1)),
        deltaDb: Number(deltaDb.toFixed(1)),
        nyquistHz,
        meetsDbCriterion,
        passed,
        verdict,
        recommendation
    };
}

/**
 * Inspects MediaStreamTrack.getSettings() to verify whether echoCancellation,
 * noiseSuppression, and autoGainControl are actually disabled.
 */
export function inspectAudioTrackSettings(track) {
    if (!track || typeof track.getSettings !== "function") {
        return {
            echoCancellation: null,
            noiseSuppression: null,
            autoGainControl: null,
            sampleRate: null,
            echoCancellationDisabled: null
        };
    }

    const settings = track.getSettings() || {};
    const ec = typeof settings.echoCancellation === "boolean" ? settings.echoCancellation : null;
    const ns = typeof settings.noiseSuppression === "boolean" ? settings.noiseSuppression : null;
    const agc = typeof settings.autoGainControl === "boolean" ? settings.autoGainControl : null;

    return {
        echoCancellation: ec,
        noiseSuppression: ns,
        autoGainControl: agc,
        sampleRate: typeof settings.sampleRate === "number" ? settings.sampleRate : null,
        echoCancellationDisabled: ec === null ? null : ec === false
    };
}

export class AudioHardwareSpike {
    constructor(options = {}) {
        this.targetFreqHz = options.targetFreqHz || DEFAULT_TARGET_FREQ_HZ;
        this.toneGain = typeof options.toneGain === "number" ? options.toneGain : DEFAULT_TONE_GAIN;
        this.fftSize = options.fftSize || 4096;
        this.onUpdate = typeof options.onUpdate === "function" ? options.onUpdate : null;

        this.stream = null;
        this.audioContext = null;
        this.oscillator = null;
        this.gainNode = null;
        this.micSource = null;
        this.analyser = null;
        this.freqBuffer = null;
        this.rafId = null;
        this.isRunning = false;
        this.isToneMuted = false;
        this.trackSettings = null;
    }

    async start(freqHz = this.targetFreqHz) {
        if (this.isRunning) {
            this.setFrequency(freqHz);
            return this.getSnapshot();
        }

        const mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : null;
        if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
            throw new Error("Microphone API unavailable. Open over localhost or HTTPS.");
        }

        const AudioCtx =
            (typeof window !== "undefined" && (window.AudioContext || window.webkitAudioContext)) ||
            globalThis.AudioContext;
        if (typeof AudioCtx !== "function") {
            throw new Error("Web Audio API (AudioContext) is unavailable in this browser.");
        }

        this.targetFreqHz = freqHz;
        let acquiredStream = null;
        let createdContext = null;

        try {
            acquiredStream = await mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false
                },
                video: false
            });

            createdContext = new AudioCtx();
            if (createdContext.state === "suspended" && typeof createdContext.resume === "function") {
                await createdContext.resume();
            }

            const audioTracks = typeof acquiredStream.getAudioTracks === "function"
                ? acquiredStream.getAudioTracks()
                : [];
            const primaryTrack = audioTracks[0] || null;
            this.trackSettings = inspectAudioTrackSettings(primaryTrack);

            // Mic -> Analyser ONLY (never connect mic to destination to avoid feedback howl)
            const micSource = createdContext.createMediaStreamSource(acquiredStream);
            const analyser = createdContext.createAnalyser();
            analyser.fftSize = this.fftSize;
            analyser.smoothingTimeConstant = 0.25;
            micSource.connect(analyser);

            // Oscillator -> Gain -> Destination (modest volume speaker emission)
            const oscillator = createdContext.createOscillator();
            const gainNode = createdContext.createGain();
            oscillator.type = "sine";
            oscillator.frequency.setValueAtTime(this.targetFreqHz, createdContext.currentTime);
            gainNode.gain.setValueAtTime(
                this.isToneMuted ? 0 : this.toneGain,
                createdContext.currentTime
            );
            oscillator.connect(gainNode);
            gainNode.connect(createdContext.destination);
            oscillator.start();

            this.stream = acquiredStream;
            this.audioContext = createdContext;
            this.micSource = micSource;
            this.analyser = analyser;
            this.oscillator = oscillator;
            this.gainNode = gainNode;
            this.freqBuffer = new Float32Array(analyser.frequencyBinCount);
            this.isRunning = true;

            this._startLoop();
            return this.getSnapshot();
        } catch (error) {
            if (acquiredStream && typeof acquiredStream.getTracks === "function") {
                acquiredStream.getTracks().forEach(t => {
                    try { t.stop(); } catch {}
                });
            }
            if (createdContext && typeof createdContext.close === "function") {
                try { await createdContext.close(); } catch {}
            }
            throw error;
        }
    }

    setFrequency(freqHz) {
        this.targetFreqHz = freqHz;
        if (this.oscillator && this.audioContext) {
            this.oscillator.frequency.setValueAtTime(
                freqHz,
                this.audioContext.currentTime
            );
        }
    }

    setToneMuted(muted) {
        this.isToneMuted = Boolean(muted);
        if (this.gainNode && this.audioContext) {
            this.gainNode.gain.setValueAtTime(
                this.isToneMuted ? 0 : this.toneGain,
                this.audioContext.currentTime
            );
        }
    }

    getSnapshot() {
        if (!this.analyser || !this.audioContext || !this.freqBuffer) {
            return null;
        }
        this.analyser.getFloatFrequencyData(this.freqBuffer);
        const comparison = evaluateSpectrumComparison(
            this.freqBuffer,
            this.targetFreqHz,
            this.audioContext.sampleRate,
            this.analyser.fftSize,
            this.trackSettings
        );
        return {
            isRunning: this.isRunning,
            isToneMuted: this.isToneMuted,
            sampleRate: this.audioContext.sampleRate,
            fftSize: this.analyser.fftSize,
            trackSettings: this.trackSettings,
            comparison,
            freqBuffer: this.freqBuffer
        };
    }

    _startLoop() {
        const schedule =
            typeof requestAnimationFrame === "function"
                ? requestAnimationFrame
                : fn => setTimeout(fn, 50);

        const tick = () => {
            if (!this.isRunning) return;
            const snapshot = this.getSnapshot();
            if (snapshot && this.onUpdate) {
                this.onUpdate(snapshot);
            }
            if (this.isRunning) {
                this.rafId = schedule(tick);
            }
        };

        this.rafId = schedule(tick);
    }

    async stop() {
        this.isRunning = false;

        if (this.rafId !== null) {
            if (typeof cancelAnimationFrame === "function") {
                cancelAnimationFrame(this.rafId);
            } else {
                clearTimeout(this.rafId);
            }
            this.rafId = null;
        }

        if (this.oscillator) {
            try {
                this.oscillator.stop();
                this.oscillator.disconnect();
            } catch {}
            this.oscillator = null;
        }

        if (this.gainNode) {
            try { this.gainNode.disconnect(); } catch {}
            this.gainNode = null;
        }

        if (this.micSource) {
            try { this.micSource.disconnect(); } catch {}
            this.micSource = null;
        }

        this.analyser = null;
        this.freqBuffer = null;

        if (this.audioContext) {
            const ctx = this.audioContext;
            this.audioContext = null;
            if (typeof ctx.close === "function" && ctx.state !== "closed") {
                try {
                    await ctx.close();
                } catch {}
            }
        }

        if (this.stream) {
            const tracks = typeof this.stream.getTracks === "function" ? this.stream.getTracks() : [];
            for (const track of tracks) {
                try {
                    track.stop();
                } catch {}
            }
            this.stream = null;
        }

        this.trackSettings = null;
    }
}

/**
 * Steps through candidate frequencies on a running AudioHardwareSpike instance,
 * recording stabilized readings against the ECHO >= 30 dB criterion.
 */
export async function runFrequencySweep(
    spike,
    frequencies = PRIORITY_SWEEP_FREQUENCIES_HZ,
    options = {}
) {
    if (!spike || !spike.isRunning) {
        throw new Error("Start the audio hardware test before running a sweep.");
    }

    const settleMs = typeof options.settleMs === "number" ? options.settleMs : 400;
    const sampleIntervalMs = typeof options.sampleIntervalMs === "number" ? options.sampleIntervalMs : 120;
    const sampleCount = typeof options.sampleCount === "number" ? options.sampleCount : 8;
    const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

    const results = [];

    for (const freqHz of frequencies) {
        if (!spike.isRunning) break;
        spike.setToneMuted(false);
        spike.setFrequency(freqHz);
        await sleep(settleMs);

        const samples = [];
        for (let i = 0; i < sampleCount; i += 1) {
            if (!spike.isRunning) break;
            const snap = spike.getSnapshot();
            if (snap?.comparison) {
                samples.push(snap.comparison);
            }
            if (i < sampleCount - 1) {
                await sleep(sampleIntervalMs);
            }
        }

        if (samples.length === 0) continue;

        const sortedByDelta = [...samples].sort((a, b) => a.deltaDb - b.deltaDb);
        const median = sortedByDelta[Math.floor(sortedByDelta.length / 2)];
        const peak = sortedByDelta[sortedByDelta.length - 1];

        const entry = {
            freqHz,
            medianDeltaDb: median.deltaDb,
            peakDeltaDb: peak.deltaDb,
            targetDb: median.targetDb,
            ref12kDb: median.ref12kDb,
            passed: median.passed,
            verdict: median.verdict
        };
        results.push(entry);
        if (onProgress) {
            onProgress(entry, [...results]);
        }
    }

    const passing = results.filter(r => r.passed);
    const bestOverall = [...results].sort((a, b) => b.medianDeltaDb - a.medianDeltaDb)[0] || null;

    return {
        passedAny: passing.length > 0,
        bestPassingFreqHz: passing[0]?.freqHz ?? null,
        bestOverall,
        results
    };
}
