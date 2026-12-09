import test from "node:test";
import assert from "node:assert/strict";

function createMockDOM() {
    const makeEl = id => {
        const classes = new Set();
        return {
            id,
            textContent: "",
            disabled: false,
            srcObject: null,
            readyState: 4,
            videoWidth: 640,
            videoHeight: 480,
            currentTime: 0,
            style: {},
            dataset: {},
            classList: {
                toggle(name, force) {
                    if (force === undefined) {
                        if (classes.has(name)) classes.delete(name);
                        else classes.add(name);
                    } else if (force) {
                        classes.add(name);
                    } else {
                        classes.delete(name);
                    }
                },
                contains(name) {
                    return classes.has(name);
                }
            },
            async play() {},
            pause() {},
            addEventListener() {}
        };
    };

    const elements = {
        cameraPreview: makeEl("cameraPreview"),
        cameraStatus: makeEl("cameraStatus"),
        startCamera: makeEl("startCamera"),
        stopCamera: makeEl("stopCamera"),
        detectedGesture: makeEl("detectedGesture"),
        recognitionStatus: makeEl("recognitionStatus"),
        robotState: makeEl("robotState"),
        currentAction: makeEl("currentAction")
    };

    globalThis.document = {
        readyState: "complete",
        getElementById(id) {
            return elements[id] || null;
        },
        addEventListener() {}
    };

    globalThis.window = {
        addEventListener() {}
    };

    return elements;
}

function createHandLandmarks(pose = "OPEN_PALM", center = { x: 0.5, y: 0.6 }) {
    const cx = center.x;
    const cy = center.y;
    const pt = (dx, dy) => ({ x: cx + dx, y: cy + dy, z: 0 });
    const lm = new Array(21);
    lm[0] = pt(0, 0.16);
    lm[1] = pt(-0.05, 0.12);
    lm[2] = pt(-0.09, 0.07);
    lm[5] = pt(-0.06, 0.0);
    lm[9] = pt(-0.015, -0.01);
    lm[13] = pt(0.03, 0.0);
    lm[17] = pt(0.07, 0.02);

    const ext = (mcpIdx, pipIdx, dipIdx, tipIdx, xSpread = 0) => {
        const m = lm[mcpIdx];
        lm[pipIdx] = { x: m.x + xSpread * 0.35, y: m.y - 0.06, z: 0 };
        lm[dipIdx] = { x: m.x + xSpread * 0.7, y: m.y - 0.11, z: 0 };
        lm[tipIdx] = { x: m.x + xSpread, y: m.y - 0.16, z: 0 };
    };
    const curl = (mcpIdx, pipIdx, dipIdx, tipIdx) => {
        const m = lm[mcpIdx];
        lm[pipIdx] = { x: m.x, y: m.y - 0.045, z: 0 };
        lm[dipIdx] = { x: m.x, y: m.y + 0.01, z: 0 };
        lm[tipIdx] = { x: m.x, y: m.y + 0.04, z: 0 };
    };

    if (pose === "OPEN_PALM") {
        lm[3] = pt(-0.13, 0.02);
        lm[4] = pt(-0.17, -0.03);
        ext(5, 6, 7, 8, -0.025);
        ext(9, 10, 11, 12, 0);
        ext(13, 14, 15, 16, 0.02);
        ext(17, 18, 19, 20, 0.04);
    } else if (pose === "CLOSED_FIST") {
        lm[3] = pt(-0.04, 0.04);
        lm[4] = pt(0.01, 0.045);
        curl(5, 6, 7, 8);
        curl(9, 10, 11, 12);
        curl(13, 14, 15, 16);
        curl(17, 18, 19, 20);
    } else if (pose === "THUMBS_UP") {
        lm[2] = pt(-0.08, 0.04);
        lm[3] = pt(-0.085, -0.05);
        lm[4] = pt(-0.09, -0.14);
        curl(5, 6, 7, 8);
        curl(9, 10, 11, 12);
        curl(13, 14, 15, 16);
        curl(17, 18, 19, 20);
    } else if (pose === "POINTER_NEUTRAL") {
        lm[3] = pt(-0.04, 0.04);
        lm[4] = pt(0.0, 0.045);
        ext(5, 6, 7, 8, 0);
        curl(9, 10, 11, 12);
        curl(13, 14, 15, 16);
        curl(17, 18, 19, 20);
    }
    return lm;
}

const elements = createMockDOM();
let getUserMediaCount = 0;

Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
        mediaDevices: {
            async getUserMedia() {
                getUserMediaCount += 1;
                const track = {
                    readyState: "live",
                    onended: null,
                    stop() {
                        this.readyState = "ended";
                    }
                };
                return {
                    getTracks: () => [track],
                    getVideoTracks: () => [track]
                };
            }
        }
    }
});

const { startCamera, stopCamera } = await import("../sensor/camera.js");
const {
    initHandLandmarker,
    startHandTracking,
    stopHandTracking,
    processVideoFrame,
    isHandTrackingActive,
    resetHandTrackingForTests
} = await import("../sensor/handTracking.js");
const {
    initRoboSense,
    handleHandResults,
    defaultPipeline
} = await import("../script.js");
const { defaultRobotController, ROBOT_STATES } = await import("../robot/robotController.js");

test("1. Reuses existing webcam stream and does not call getUserMedia again", async () => {
    resetHandTrackingForTests();
    getUserMediaCount = 0;

    // Cannot start hand tracking before camera is started
    const beforeCam = await startHandTracking({
        handLandmarker: { detectForVideo: () => ({ landmarks: [] }) }
    });
    assert.equal(beforeCam, false);
    assert.equal(getUserMediaCount, 0);
    assert.equal(elements.recognitionStatus.textContent, "Start the camera first");

    // Start camera once -> getUserMedia called exactly once
    await startCamera();
    assert.equal(getUserMediaCount, 1);

    // Start hand tracking -> reuses existing stream, getUserMediaCount remains 1
    const started = await startHandTracking({
        handLandmarker: { detectForVideo: () => ({ landmarks: [] }) },
        onResults: handleHandResults
    });
    assert.equal(started, true);
    assert.equal(isHandTrackingActive(), true);
    assert.equal(getUserMediaCount, 1);

    stopHandTracking();
    stopCamera();
    assert.equal(isHandTrackingActive(), false);
});

test("2. initHandLandmarker falls back from GPU to CPU delegate when GPU fails", async () => {
    resetHandTrackingForTests();
    const attemptedDelegates = [];

    const landmarker = await initHandLandmarker({
        visionLoader: async () => ({
            FilesetResolver: {
                forVisionTasks: async () => ({ wasm: true })
            },
            HandLandmarker: {
                createFromOptions: async (_resolver, opts) => {
                    attemptedDelegates.push(opts.baseOptions.delegate);
                    if (opts.baseOptions.delegate === "GPU") {
                        throw new Error("WebGL2 unavailable");
                    }
                    return { detectForVideo: () => ({ landmarks: [] }) };
                }
            }
        })
    });

    assert.ok(landmarker);
    assert.deepEqual(attemptedDelegates, ["GPU", "CPU"]);
});

test("3. Full MediaPipe HandLandmarker -> GestureDetection -> RobotController -> Frontend integration for all 5 gestures", async () => {
    resetHandTrackingForTests();
    defaultPipeline.detector.reset();
    defaultRobotController.reset();
    await initRoboSense();
    await startCamera();

    let nextFrameLandmarks = [];
    await initHandLandmarker({
        handLandmarker: {
            detectForVideo: () => ({ landmarks: nextFrameLandmarks })
        }
    });

    const video = elements.cameraPreview;
    let t = 20000;
    const stepFrame = (landmarksList, dt = 40) => {
        t += dt;
        video.currentTime += 0.04;
        nextFrameLandmarks = landmarksList;
        return processVideoFrame(video, handleHandResults, t);
    };

    // No hand detected
    stepFrame([]);
    assert.equal(elements.robotState.textContent, ROBOT_STATES.STOPPED);
    assert.equal(elements.recognitionStatus.textContent, "No hand detected");

    // 1) CLOSED_FIST -> Activate robot (3 stability frames)
    for (let i = 0; i < 3; i += 1) {
        stepFrame([createHandLandmarks("CLOSED_FIST")]);
    }
    assert.equal(elements.robotState.textContent, ROBOT_STATES.ACTIVE);
    assert.ok(elements.detectedGesture.textContent.startsWith("Closed Fist"));
    assert.equal(elements.currentAction.textContent, "Robot Activated");

    // 2) MOVE_LEFT -> Move robot left (50 -> 40)
    for (let i = 1; i <= 5; i += 1) {
        stepFrame([createHandLandmarks("POINTER_NEUTRAL", { x: 0.50 - i * 0.04, y: 0.55 })], 60);
    }
    assert.equal(defaultRobotController.getRobotState().position, 40);
    assert.equal(elements.currentAction.textContent, "Moving Left");
    assert.ok(elements.detectedGesture.textContent.startsWith("Hand Moved Left"));

    // 3) MOVE_RIGHT -> Move robot right (40 -> 50)
    t += 450;
    for (let i = 0; i < 6; i += 1) {
        stepFrame([createHandLandmarks("POINTER_NEUTRAL", { x: 0.30 + i * 0.04, y: 0.55 })], 60);
    }
    assert.equal(defaultRobotController.getRobotState().position, 50);
    assert.equal(elements.currentAction.textContent, "Moving Right");
    assert.ok(elements.detectedGesture.textContent.startsWith("Hand Moved Right"));

    // 4) THUMBS_UP -> Happy robot animation
    for (let i = 0; i < 3; i += 1) {
        stepFrame([createHandLandmarks("THUMBS_UP")]);
    }
    assert.equal(elements.robotState.textContent, ROBOT_STATES.HAPPY);
    assert.equal(elements.currentAction.textContent, "Happy Robot Animation");
    assert.ok(elements.detectedGesture.textContent.startsWith("Thumbs Up"));

    // 5) OPEN_PALM -> Emergency Stop overrides happy/active immediately
    stepFrame([createHandLandmarks("OPEN_PALM")]);
    assert.equal(elements.robotState.textContent, ROBOT_STATES.EMERGENCY_STOP);
    assert.equal(elements.currentAction.textContent, "Emergency Stop");
    assert.ok(elements.detectedGesture.textContent.startsWith("Open Palm"));

    stopHandTracking();
    stopCamera();
});
