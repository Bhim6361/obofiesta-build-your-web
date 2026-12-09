import test from "node:test";
import assert from "node:assert/strict";

import {
    AudioHardwareSpike,
    ECHO_PASS_THRESHOLD_DB,
    evaluateSpectrumComparison,
    frequencyToBin,
    inspectAudioTrackSettings,
    runFrequencySweep
} from "../sensor/audioSpike.js";

test("1. Enforces ECHO >= 30 dB criterion against 12 kHz reference (rejects +18.4 dB and +6.9 dB)", () => {
    assert.equal(ECHO_PASS_THRESHOLD_DB, 30);

    const sampleRate = 48000;
    const fftSize = 4096;
    const bins = new Float32Array(fftSize / 2).fill(-95);
    const ecOff = { echoCancellationDisabled: true };

    // 12 kHz ambient baseline around -88 dBFS
    const bin12k = frequencyToBin(12000, sampleRate, fftSize);
    bins[bin12k] = -88;

    // 18 kHz at +18.4 dB (-69.6 dBFS) -> MUST FAIL (< 30 dB)
    const bin18k = frequencyToBin(18000, sampleRate, fftSize);
    bins[bin18k] = -69.6;
    const res18 = evaluateSpectrumComparison(bins, 18000, sampleRate, fftSize, ecOff);
    assert.equal(res18.deltaDb, 18.4);
    assert.equal(res18.passed, false);
    assert.equal(res18.verdict, "FAIL");

    // 15 kHz at +6.9 dB (-81.1 dBFS) -> MUST FAIL (< 30 dB)
    const bin15k = frequencyToBin(15000, sampleRate, fftSize);
    bins[bin15k] = -81.1;
    const res15 = evaluateSpectrumComparison(bins, 15000, sampleRate, fftSize, ecOff);
    assert.equal(res15.deltaDb, 6.9);
    assert.equal(res15.passed, false);
    assert.equal(res15.verdict, "FAIL");

    // 19 kHz at +30.0 dB (-58.0 dBFS) with EC disabled -> MUST PASS
    const bin19k = frequencyToBin(19000, sampleRate, fftSize);
    bins[bin19k] = -58;
    const res19 = evaluateSpectrumComparison(bins, 19000, sampleRate, fftSize, ecOff);
    assert.equal(res19.deltaDb, 30);
    assert.equal(res19.passed, true);
    assert.equal(res19.verdict, "PASS");

    // Even +40 dB MUST FAIL if echoCancellation is still enabled
    bins[bin19k] = -48;
    const resEcOn = evaluateSpectrumComparison(bins, 19000, sampleRate, fftSize, {
        echoCancellationDisabled: false
    });
    assert.equal(resEcOn.passed, false);
    assert.equal(resEcOn.verdict, "FAIL_EC_ENABLED");
});

test("2. Inspects MediaStreamTrack settings to confirm echoCancellation is disabled", () => {
    const disabledTrack = {
        getSettings: () => ({
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            sampleRate: 48000
        })
    };
    const res1 = inspectAudioTrackSettings(disabledTrack);
    assert.equal(res1.echoCancellationDisabled, true);
    assert.equal(res1.noiseSuppression, false);
    assert.equal(res1.autoGainControl, false);

    const forcedOnTrack = {
        getSettings: () => ({
            echoCancellation: true,
            noiseSuppression: false,
            autoGainControl: false,
            sampleRate: 48000
        })
    };
    const res2 = inspectAudioTrackSettings(forcedOnTrack);
    assert.equal(res2.echoCancellationDisabled, false);
});

test("3. AudioHardwareSpike + runFrequencySweep tests 19, 17, 16, 14 kHz and releases all resources on Stop", async () => {
    let capturedConstraints = null;
    let oscStarted = false;
    let oscStopped = false;
    let ctxClosed = false;
    let trackStopped = false;
    let latestFreq = 19000;

    const levelsByFreq = {
        19000: -70, // +15 dB over -85 -> FAIL
        17000: -68, // +17 dB -> FAIL
        16000: -52, // +33 dB -> PASS
        14000: -60  // +25 dB -> FAIL
    };

    const fakeTrack = {
        getSettings: () => ({
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            sampleRate: 48000
        }),
        stop() {
            trackStopped = true;
        }
    };

    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {
            mediaDevices: {
                async getUserMedia(constraints) {
                    capturedConstraints = constraints;
                    return {
                        getAudioTracks: () => [fakeTrack],
                        getTracks: () => [fakeTrack]
                    };
                }
            }
        }
    });

    globalThis.AudioContext = class FakeAudioContext {
        constructor() {
            this.sampleRate = 48000;
            this.currentTime = 0;
            this.state = "running";
            this.destination = {};
        }
        createMediaStreamSource() {
            return { connect() {}, disconnect() {} };
        }
        createAnalyser() {
            const sampleRate = this.sampleRate;
            return {
                fftSize: 4096,
                frequencyBinCount: 2048,
                smoothingTimeConstant: 0.25,
                getFloatFrequencyData(buf) {
                    buf.fill(-92);
                    buf[frequencyToBin(12000, sampleRate, 4096)] = -85;
                    buf[frequencyToBin(latestFreq, sampleRate, 4096)] =
                        levelsByFreq[latestFreq] ?? -85;
                }
            };
        }
        createOscillator() {
            return {
                type: "sine",
                frequency: {
                    setValueAtTime(val) {
                        latestFreq = val;
                    }
                },
                connect() {},
                disconnect() {},
                start() {
                    oscStarted = true;
                },
                stop() {
                    oscStopped = true;
                }
            };
        }
        createGain() {
            return {
                gain: { setValueAtTime() {} },
                connect() {},
                disconnect() {}
            };
        }
        async close() {
            ctxClosed = true;
            this.state = "closed";
        }
    };

    const spike = new AudioHardwareSpike();
    await spike.start(19000);

    assert.deepEqual(capturedConstraints, {
        audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
        },
        video: false
    });
    assert.equal(oscStarted, true);

    const sweep = await runFrequencySweep(spike, [19000, 17000, 16000, 14000], {
        settleMs: 1,
        sampleIntervalMs: 1,
        sampleCount: 3
    });

    assert.equal(sweep.results.length, 4);
    assert.equal(sweep.passedAny, true);
    assert.equal(sweep.bestPassingFreqHz, 16000);

    await spike.stop();
    assert.equal(oscStopped, true);
    assert.equal(ctxClosed, true);
    assert.equal(trackStopped, true);
    assert.equal(spike.isRunning, false);
});
