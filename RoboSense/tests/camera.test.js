import test from "node:test";
import assert from "node:assert/strict";

function setupMockBrowser() {
    const createEl = id => ({
        id,
        textContent: "",
        disabled: false,
        srcObject: null,
        playCalls: 0,
        pauseCalls: 0,
        async play() {
            this.playCalls += 1;
        },
        pause() {
            this.pauseCalls += 1;
        }
    });

    const elements = {
        cameraPreview: createEl("cameraPreview"),
        cameraStatus: createEl("cameraStatus"),
        startCamera: createEl("startCamera"),
        stopCamera: createEl("stopCamera")
    };
    elements.cameraStatus.textContent = "Camera OFF";

    globalThis.document = {
        readyState: "complete",
        getElementById(id) {
            return elements[id] || null;
        },
        addEventListener() {}
    };

    const windowListeners = {};
    globalThis.window = {
        addEventListener(type, fn) {
            windowListeners[type] = fn;
        },
        listeners: windowListeners
    };

    return elements;
}

function createMockStream() {
    const track = {
        kind: "video",
        readyState: "live",
        stopped: false,
        onended: null,
        stop() {
            this.stopped = true;
            this.readyState = "ended";
        }
    };
    const stream = {
        id: "mock-stream",
        getTracks() {
            return [track];
        },
        getVideoTracks() {
            return [track];
        },
        _track: track
    };
    return stream;
}

const elements = setupMockBrowser();

// Set up navigator mock BEFORE importing camera.js to verify no getUserMedia call on import
let getUserMediaCalls = 0;
let getUserMediaImpl = async () => createMockStream();

Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
        mediaDevices: {
            async getUserMedia(constraints) {
                getUserMediaCalls += 1;
                return getUserMediaImpl(constraints);
            }
        }
    }
});

const cameraModule = await import("../sensor/camera.js");
const {
    startCamera,
    stopCamera,
    getCameraStream,
    isCameraActive
} = cameraModule;

test("1. Does not request camera permission on module load", () => {
    assert.equal(getUserMediaCalls, 0);
    assert.equal(isCameraActive(), false);
    assert.equal(elements.startCamera.disabled, false);
    assert.equal(elements.stopCamera.disabled, true);
});

test("2. startCamera requests permission on click, attaches preview, and stopCamera releases tracks", async () => {
    getUserMediaCalls = 0;
    const mockStream = createMockStream();
    getUserMediaImpl = async () => mockStream;

    const stream = await startCamera();
    assert.equal(getUserMediaCalls, 1);
    assert.equal(stream, mockStream);
    assert.equal(elements.cameraPreview.srcObject, mockStream);
    assert.equal(elements.cameraPreview.playCalls, 1);
    assert.equal(elements.cameraStatus.textContent, "Camera ON");
    assert.equal(elements.startCamera.disabled, true);
    assert.equal(elements.stopCamera.disabled, false);
    assert.equal(isCameraActive(), true);

    // Calling startCamera again while active should not open a second stream
    await startCamera();
    assert.equal(getUserMediaCalls, 1);

    // stopCamera immediately stops tracks and detaches preview
    stopCamera();
    assert.equal(mockStream._track.stopped, true);
    assert.equal(elements.cameraPreview.srcObject, null);
    assert.equal(elements.cameraPreview.pauseCalls, 1);
    assert.equal(elements.cameraStatus.textContent, "Camera OFF");
    assert.equal(elements.startCamera.disabled, false);
    assert.equal(elements.stopCamera.disabled, true);
    assert.equal(getCameraStream(), null);
    assert.equal(isCameraActive(), false);
});

test("3. Handles camera permission denial (NotAllowedError) and unavailable cameras (NotFoundError / NotReadableError)", async () => {
    // Permission denied
    getUserMediaImpl = async () => {
        const err = new Error("Permission denied");
        err.name = "NotAllowedError";
        throw err;
    };
    const res1 = await startCamera();
    assert.equal(res1, null);
    assert.match(elements.cameraStatus.textContent, /permission denied/i);
    assert.equal(isCameraActive(), false);
    assert.equal(elements.startCamera.disabled, false);

    // No camera found
    getUserMediaImpl = async () => {
        const err = new Error("Requested device not found");
        err.name = "NotFoundError";
        throw err;
    };
    const res2 = await startCamera();
    assert.equal(res2, null);
    assert.match(elements.cameraStatus.textContent, /no camera found/i);

    // Camera in use by another app
    getUserMediaImpl = async () => {
        const err = new Error("Could not start video source");
        err.name = "NotReadableError";
        throw err;
    };
    const res3 = await startCamera();
    assert.equal(res3, null);
    assert.match(elements.cameraStatus.textContent, /unavailable|in use/i);
});

test("4. Falls back on OverconstrainedError and handles Stop clicked while permission prompt is pending", async () => {
    // 4a. OverconstrainedError fallback
    let calls = 0;
    const fallbackStream = createMockStream();
    getUserMediaImpl = async constraints => {
        calls += 1;
        if (calls === 1) {
            assert.equal(constraints.video.facingMode, "user");
            const err = new Error("Overconstrained");
            err.name = "OverconstrainedError";
            throw err;
        }
        assert.equal(constraints.video, true);
        return fallbackStream;
    };

    const started = await startCamera();
    assert.equal(started, fallbackStream);
    assert.equal(elements.cameraStatus.textContent, "Camera ON");
    stopCamera();

    // 4b. Stop clicked mid-getUserMedia
    let resolvePending;
    const lateStream = createMockStream();
    getUserMediaImpl = () =>
        new Promise(resolve => {
            resolvePending = () => resolve(lateStream);
        });

    const pendingPromise = startCamera();
    stopCamera();
    resolvePending();
    const lateResult = await pendingPromise;

    assert.equal(lateResult, null);
    assert.equal(lateStream._track.stopped, true);
    assert.equal(elements.cameraStatus.textContent, "Camera OFF");
    assert.equal(isCameraActive(), false);
});

test("5. Handles missing MediaDevices API and external track disconnect", async () => {
    // External disconnect
    const stream = createMockStream();
    getUserMediaImpl = async () => stream;
    await startCamera();
    stream._track.onended();
    assert.equal(elements.cameraStatus.textContent, "Camera disconnected");
    assert.equal(isCameraActive(), false);

    // Missing mediaDevices
    const originalNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: {}
    });
    const res = await startCamera();
    assert.equal(res, null);
    assert.match(elements.cameraStatus.textContent, /localhost or HTTPS/i);
    Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: originalNavigator
    });
});
