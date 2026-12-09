import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
    ModeManager,
    MODE_IDS,
    SONAR_GATE_STATUS
} from "../modes/modeManager.js";
import { GESTURES } from "../sensor/gestureDetection.js";
import { ROBOT_STATES } from "../robot/robotController.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const roboSenseRoot = path.resolve(__dirname, "..");

function makeMockCanvasCtx() {
    const calls = [];
    return {
        calls,
        clearRect() {},
        save() {},
        restore() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        arc() {},
        fill() {},
        stroke() {},
        fillText(text) {
            calls.push(String(text));
        }
    };
}

function makeDummyLandmarks(x = 0.4, y = 0.5) {
    return Array.from({ length: 21 }, (_, i) => ({
        x: x + (i === 8 ? 0.05 : 0),
        y: y + (i === 8 ? -0.05 : 0),
        z: 0
    }));
}

test("1. ModeManager exposes RoboSense Robot Mode + 4 ECHO modes without enabling gated sonar", () => {
    const manager = new ModeManager();
    const list = manager.listModes();

    assert.equal(list.length, 5);
    assert.deepEqual(
        list.map(m => m.id),
        [
            MODE_IDS.ROBOT_PLAYGROUND,
            MODE_IDS.ECHO_AIR_CANVAS,
            MODE_IDS.ECHO_FORCE_FIELD,
            MODE_IDS.ECHO_SPATIAL_TARGETS,
            MODE_IDS.ECHO_TELEMETRY
        ]
    );
    assert.equal(list.every(m => m.usesSonar === false), true);
});

test("2. Switching modes and OPEN_PALM emergency stop locks ECHO modes safely", () => {
    const manager = new ModeManager();
    const ctx = makeMockCanvasCtx();
    const landmarks = makeDummyLandmarks(0.5, 0.35);

    // ECHO 1: Air Canvas draws, then pauses on OPEN_PALM
    assert.equal(manager.setMode(MODE_IDS.ECHO_AIR_CANVAS), true);
    manager.update({
        ctx,
        width: 640,
        height: 260,
        landmarks,
        gestureResult: { gesture: GESTURES.CLOSED_FIST, label: "Closed Fist", shouldTrigger: true },
        robotState: { state: ROBOT_STATES.ACTIVE },
        mirrorX: true
    });
    assert.ok(ctx.calls.some(t => t.includes("Air Canvas Active")));

    ctx.calls.length = 0;
    manager.update({
        ctx,
        width: 640,
        height: 260,
        landmarks,
        gestureResult: { gesture: GESTURES.OPEN_PALM, label: "Open Palm", shouldTrigger: true },
        robotState: { state: ROBOT_STATES.EMERGENCY_STOP },
        mirrorX: true
    });
    assert.ok(ctx.calls.some(t => t.includes("PAUSED (Emergency Stop)")));

    // ECHO 2: Force Field freezes on EMERGENCY_STOP
    assert.equal(manager.setMode(MODE_IDS.ECHO_FORCE_FIELD), true);
    ctx.calls.length = 0;
    manager.update({
        ctx,
        width: 640,
        height: 260,
        landmarks,
        gestureResult: { gesture: GESTURES.OPEN_PALM, label: "Open Palm", shouldTrigger: true },
        robotState: { state: ROBOT_STATES.EMERGENCY_STOP },
        mirrorX: true
    });
    assert.ok(ctx.calls.some(t => t.includes("Frozen (Emergency Stop)")));

    // ECHO 3: Spatial Targets locks on EMERGENCY_STOP
    assert.equal(manager.setMode(MODE_IDS.ECHO_SPATIAL_TARGETS), true);
    ctx.calls.length = 0;
    manager.update({
        ctx,
        width: 640,
        height: 260,
        landmarks,
        gestureResult: { gesture: GESTURES.OPEN_PALM, label: "Open Palm", shouldTrigger: true },
        robotState: { state: ROBOT_STATES.EMERGENCY_STOP },
        mirrorX: true
    });
    assert.ok(ctx.calls.some(t => t.includes("Locked (Emergency Stop)")));

    // ECHO 4: Telemetry displays explicit Sonar Gate Locked message
    assert.equal(manager.setMode(MODE_IDS.ECHO_TELEMETRY), true);
    ctx.calls.length = 0;
    manager.update({
        ctx,
        width: 640,
        height: 260,
        landmarks,
        gestureResult: {
            gesture: GESTURES.NEUTRAL,
            label: "Neutral",
            recognitionStatus: "Hand detected (Neutral)",
            palmCenter: { x: 0.5, y: 0.5 }
        },
        robotState: { state: ROBOT_STATES.STOPPED },
        mirrorX: true
    });
    assert.ok(ctx.calls.some(t => t.includes(SONAR_GATE_STATUS.LABEL)));
});

test("3. Privacy & Self-Hosting: MediaPipe assets exist locally and zero external CDNs remain in app code", () => {
    const requiredAssets = [
        "assets/mediapipe/vision_bundle.mjs",
        "assets/mediapipe/hand_landmarker.task",
        "assets/mediapipe/wasm/vision_wasm_internal.js",
        "assets/mediapipe/wasm/vision_wasm_internal.wasm",
        "assets/mediapipe/wasm/vision_wasm_nosimd_internal.js",
        "assets/mediapipe/wasm/vision_wasm_nosimd_internal.wasm"
    ];

    for (const rel of requiredAssets) {
        const full = path.join(roboSenseRoot, rel);
        assert.equal(fs.existsSync(full), true, `Missing self-hosted asset: ${rel}`);
        assert.ok(fs.statSync(full).size > 1000, `Asset unexpectedly small: ${rel}`);
    }

    const appFiles = [
        "index.html",
        "style.css",
        "script.js",
        "spike-audio.html",
        "test-webcam.html",
        "sensor/camera.js",
        "sensor/handTracking.js",
        "sensor/gestureDetection.js",
        "sensor/audioSpike.js",
        "robot/robotController.js",
        "modes/modeManager.js"
    ];

    for (const rel of appFiles) {
        const content = fs.readFileSync(path.join(roboSenseRoot, rel), "utf8");
        assert.equal(/cdn\.jsdelivr\.net|storage\.googleapis\.com|unpkg\.com/i.test(content), false, `External CDN found in ${rel}`);
    }

    // Sonar / sensorFusion modules must NOT exist before Step 2 passes
    assert.equal(fs.existsSync(path.join(roboSenseRoot, "sensor/sonar.js")), false);
    assert.equal(fs.existsSync(path.join(roboSenseRoot, "sensor/sensorFusion.js")), false);
});
