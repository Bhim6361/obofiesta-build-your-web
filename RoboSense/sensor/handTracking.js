/**
 * RoboSense - Real-Time Hand Tracking Module (MediaPipe Hand Landmarker)
 * Reuses the existing webcam stream from sensor/camera.js without requesting
 * camera permissions again, runs inference locally in the browser, and forwards
 * 21-point hand landmarks to the gesture recognition pipeline.
 */

import { getCameraStream, isCameraActive } from "./camera.js";

const DEFAULT_VISION_BUNDLE_URL = new URL(
    "../assets/mediapipe/vision_bundle.mjs",
    import.meta.url
).href;
const DEFAULT_WASM_ROOT = new URL(
    "../assets/mediapipe/wasm",
    import.meta.url
).href;
const DEFAULT_HAND_LANDMARKER_MODEL = new URL(
    "../assets/mediapipe/hand_landmarker.task",
    import.meta.url
).href;

let handLandmarkerInstance = null;
let initPromise = null;
let isTracking = false;
let rafId = null;
let lastVideoTime = -1;
let lastTimestampMs = 0;
let registeredCallback = null;

function setRecognitionStatus(text) {
    if (typeof document === "undefined") return;
    const statusEl = document.getElementById("recognitionStatus");
    if (statusEl) {
        statusEl.textContent = text;
    }
}

async function defaultVisionLoader() {
    return import(DEFAULT_VISION_BUNDLE_URL);
}

/**
 * Registers a callback invoked on every processed video frame with MediaPipe HandLandmarker results.
 */
export function setHandResultsCallback(callback) {
    registeredCallback = typeof callback === "function" ? callback : null;
}

export function onHandResults(callback) {
    setHandResultsCallback(callback);
}

export function isHandTrackingActive() {
    return isTracking;
}

/**
 * Lazily initializes MediaPipe HandLandmarker in VIDEO mode (locally in browser WASM/WebGL).
 * Falls back from GPU to CPU delegate if WebGL delegate initialization fails.
 */
export async function initHandLandmarker(options = {}) {
    if (options.handLandmarker) {
        handLandmarkerInstance = options.handLandmarker;
        return handLandmarkerInstance;
    }

    if (handLandmarkerInstance) {
        return handLandmarkerInstance;
    }

    if (initPromise) {
        return initPromise;
    }

    const visionLoader = options.visionLoader || defaultVisionLoader;
    const wasmRoot = options.wasmRoot || DEFAULT_WASM_ROOT;
    const modelAssetPath = options.modelAssetPath || DEFAULT_HAND_LANDMARKER_MODEL;

    initPromise = (async () => {
        const vision = await visionLoader();
        const { FilesetResolver, HandLandmarker } = vision;
        if (!FilesetResolver || !HandLandmarker) {
            throw new Error("MediaPipe Tasks Vision exports (FilesetResolver, HandLandmarker) missing.");
        }

        const filesetResolver = await FilesetResolver.forVisionTasks(wasmRoot);

        const buildOptions = delegate => ({
            baseOptions: {
                modelAssetPath,
                delegate
            },
            runningMode: "VIDEO",
            numHands: 1,
            minHandDetectionConfidence: 0.6,
            minHandPresenceConfidence: 0.6,
            minTrackingConfidence: 0.55
        });

        try {
            handLandmarkerInstance = await HandLandmarker.createFromOptions(
                filesetResolver,
                buildOptions("GPU")
            );
        } catch (gpuError) {
            console.warn("HandLandmarker GPU delegate unavailable, falling back to CPU:", gpuError);
            handLandmarkerInstance = await HandLandmarker.createFromOptions(
                filesetResolver,
                buildOptions("CPU")
            );
        }

        return handLandmarkerInstance;
    })();

    try {
        return await initPromise;
    } finally {
        initPromise = null;
    }
}

/**
 * Processes a single video frame through HandLandmarker and dispatches results.
 * Never calls getUserMedia; requires an already-active camera stream.
 */
export function processVideoFrame(video, onResults = registeredCallback, nowMs = null) {
    if (!handLandmarkerInstance || !video || !isCameraActive()) {
        return null;
    }

    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return null;
    }

    if (video.currentTime === lastVideoTime) {
        return null;
    }
    lastVideoTime = video.currentTime;

    const rawNow = typeof nowMs === "number" && Number.isFinite(nowMs)
        ? nowMs
        : (typeof performance !== "undefined" ? performance.now() : Date.now());
    const timestampMs = Math.max(Math.round(rawNow), lastTimestampMs + 1);
    lastTimestampMs = timestampMs;

    const results = handLandmarkerInstance.detectForVideo(video, timestampMs);
    const activeCallback = typeof onResults === "function" ? onResults : registeredCallback;
    if (activeCallback) {
        activeCallback(results, timestampMs);
    }
    return results;
}

/**
 * Starts real-time hand tracking on the existing #cameraPreview video stream.
 * Does NOT request camera permission; expects camera.js startCamera() to be active.
 */
export async function startHandTracking(options = {}) {
    if (typeof options.onResults === "function") {
        setHandResultsCallback(options.onResults);
    }

    const video =
        options.videoElement ||
        (typeof document !== "undefined" ? document.getElementById("cameraPreview") : null);

    if (!isCameraActive() || !getCameraStream() || !video || !video.srcObject) {
        setRecognitionStatus("Start the camera first");
        return false;
    }

    if (isTracking) {
        return true;
    }

    setRecognitionStatus("Loading MediaPipe Hand Landmarker...");

    try {
        await initHandLandmarker(options);
    } catch (error) {
        console.error("Failed to initialize MediaPipe HandLandmarker:", error);
        setRecognitionStatus("Hand Landmarker failed to load");
        return false;
    }

    // Abort if camera was stopped while model was loading
    if (!isCameraActive() || !video.srcObject) {
        setRecognitionStatus("Camera OFF");
        return false;
    }

    isTracking = true;
    lastVideoTime = -1;
    setRecognitionStatus("Hand tracking active");

    const scheduleFrame =
        typeof requestAnimationFrame === "function"
            ? requestAnimationFrame
            : fn => setTimeout(fn, 16);

    const loop = () => {
        if (!isTracking) return;

        if (!isCameraActive() || !video.srcObject) {
            stopHandTracking();
            return;
        }

        try {
            processVideoFrame(video, registeredCallback);
        } catch (error) {
            console.error("Hand tracking frame error:", error);
        }

        if (isTracking) {
            rafId = scheduleFrame(loop);
        }
    };

    rafId = scheduleFrame(loop);
    return true;
}

/**
 * Stops the hand tracking loop and clears tracking state without touching camera permissions.
 */
export function stopHandTracking() {
    isTracking = false;
    lastVideoTime = -1;

    if (rafId !== null) {
        if (typeof cancelAnimationFrame === "function") {
            cancelAnimationFrame(rafId);
        } else {
            clearTimeout(rafId);
        }
        rafId = null;
    }

    if (registeredCallback) {
        registeredCallback(null, Date.now());
    }
}

export function resetHandTrackingForTests() {
    stopHandTracking();
    handLandmarkerInstance = null;
    initPromise = null;
    lastTimestampMs = 0;
    registeredCallback = null;
}
