/**
 * RoboSense - Task 3: Integration Bridge
 * Connects Member 2 (sensor/handTracking.js) -> Member 3 (sensor/gestureDetection.js
 * -> robot/robotController.js) -> Member 1 (frontend UI & virtual robot).
 *
 * Designed to integrate non-destructively without breaking existing UI or empty teammate stubs.
 */

import {
    GestureDetector,
    GESTURES,
    GESTURE_LABELS,
    isValidHandLandmarks
} from "./sensor/gestureDetection.js";

import {
    RobotController,
    ROBOT_STATES,
    defaultRobotController,
    resetRobot
} from "./robot/robotController.js";

import {
    ModeManager,
    MODE_IDS,
    SONAR_GATE_STATUS
} from "./modes/modeManager.js";

export const DEFAULT_DOM_IDS = Object.freeze({
    detectedGesture: "detectedGesture",
    robotState: "robotState",
    currentAction: "currentAction",
    recognitionStatus: "recognitionStatus",
    virtualRobot: "virtualRobot",
    modeCanvas: "modeCanvas",
    modeDescription: "modeDescription",
    sonarGateStatus: "sonarGateStatus",
    cameraStatus: "cameraStatus",
    stopCameraButton: "stopCamera",
    resetRobotButton: "resetRobot"
});

/**
 * Extracts the primary 21-point hand landmark array from various MediaPipe result formats.
 * Supports:
 * - @mediapipe/hands: { multiHandLandmarks: [[...21]] }
 * - @mediapipe/tasks-vision HandLandmarker: { landmarks: [[...21]] }
 * - Direct 21-point array: [...21]
 * - Empty / null / no-hand frames -> null
 */
export function extractPrimaryHandLandmarks(input) {
    if (!input) {
        return null;
    }

    if (Array.isArray(input)) {
        if (input.length === 0) {
            return null;
        }
        // Array of hands vs single 21-landmark array
        if (Array.isArray(input[0])) {
            return isValidHandLandmarks(input[0]) ? input[0] : null;
        }
        return isValidHandLandmarks(input) ? input : null;
    }

    if (Array.isArray(input.multiHandLandmarks)) {
        const firstHand = input.multiHandLandmarks[0];
        return isValidHandLandmarks(firstHand) ? firstHand : null;
    }

    if (Array.isArray(input.landmarks)) {
        const firstHand = Array.isArray(input.landmarks[0])
            ? input.landmarks[0]
            : input.landmarks;
        return isValidHandLandmarks(firstHand) ? firstHand : null;
    }

    return null;
}

/**
 * Resolves DOM elements safely (works in browser or with a mock document in tests).
 */
export function resolveFrontendElements(doc, domIds = DEFAULT_DOM_IDS) {
    if (!doc || typeof doc.getElementById !== "function") {
        return {};
    }

    const ids = { ...DEFAULT_DOM_IDS, ...domIds };
    return {
        detectedGestureEl: doc.getElementById(ids.detectedGesture) || null,
        robotStateEl: doc.getElementById(ids.robotState) || null,
        currentActionEl: doc.getElementById(ids.currentAction) || null,
        recognitionStatusEl: doc.getElementById(ids.recognitionStatus) || null,
        virtualRobotEl:
            doc.getElementById(ids.virtualRobot) ||
            doc.getElementById("robotElement") ||
            doc.getElementById("robot") ||
            null,
        modeCanvasEl: doc.getElementById(ids.modeCanvas) || null,
        modeDescriptionEl: doc.getElementById(ids.modeDescription) || null,
        sonarGateStatusEl: doc.getElementById(ids.sonarGateStatus) || null,
        stopCameraButtonEl: doc.getElementById(ids.stopCameraButton) || null,
        resetRobotButtonEl: doc.getElementById(ids.resetRobotButton) || null
    };
}

/**
 * Renders gesture, robot state, current action, recognition status,
 * and virtual robot visuals onto Member 1's frontend DOM.
 */
export function renderFrontendState(elements, payload) {
    if (!elements || !payload) {
        return;
    }

    const { gestureResult, robotState } = payload;
    const {
        detectedGestureEl,
        robotStateEl,
        currentActionEl,
        recognitionStatusEl,
        virtualRobotEl
    } = elements;

    if (detectedGestureEl && gestureResult) {
        const confText =
            gestureResult.confidence > 0
                ? ` (${Math.round(gestureResult.confidence * 100)}%)`
                : "";
        detectedGestureEl.textContent = `${gestureResult.label}${confText}`;
    }

    if (robotStateEl && robotState) {
        robotStateEl.textContent = robotState.state;
    }

    if (currentActionEl && robotState) {
        currentActionEl.textContent = robotState.currentAction;
    }

    if (recognitionStatusEl && gestureResult) {
        recognitionStatusEl.textContent = gestureResult.recognitionStatus;
    }

    if (virtualRobotEl && robotState) {
        if (virtualRobotEl.style) {
            virtualRobotEl.style.left = `${robotState.position}%`;
        }
        if (virtualRobotEl.dataset) {
            virtualRobotEl.dataset.state = robotState.state;
            virtualRobotEl.dataset.facing = robotState.facing;
            virtualRobotEl.dataset.happy = String(robotState.isHappy);
            virtualRobotEl.dataset.position = String(robotState.position);
        }
        if (virtualRobotEl.classList) {
            virtualRobotEl.classList.toggle("is-active", robotState.isActive);
            virtualRobotEl.classList.toggle(
                "is-stopped",
                robotState.state === ROBOT_STATES.STOPPED
            );
            virtualRobotEl.classList.toggle(
                "is-emergency-stop",
                robotState.state === ROBOT_STATES.EMERGENCY_STOP
            );
            virtualRobotEl.classList.toggle("is-happy", robotState.isHappy);
            virtualRobotEl.classList.toggle("facing-left", robotState.facing === "left");
            virtualRobotEl.classList.toggle("facing-right", robotState.facing === "right");
            virtualRobotEl.classList.toggle("facing-center", robotState.facing === "center");
        }
    }
}

/**
 * End-to-end pipeline connecting hand landmark frames -> GestureDetector -> RobotController -> Frontend.
 */
export class RoboSensePipeline {
    constructor(options = {}) {
        this.detector = options.detector || new GestureDetector(options.detectorOptions);
        this.controller = options.controller || defaultRobotController;
        this.modeManager = options.modeManager || new ModeManager();
        this.domIds = { ...DEFAULT_DOM_IDS, ...options.domIds };
        this.doc = options.document !== undefined
            ? options.document
            : (typeof document !== "undefined" ? document : null);
        this.elements = resolveFrontendElements(this.doc, this.domIds);
        this.lastLandmarks = null;
        this.lastGestureResult = {
            gesture: GESTURES.NEUTRAL,
            label: GESTURE_LABELS[GESTURES.NEUTRAL],
            command: "NONE",
            confidence: 0,
            shouldTrigger: false,
            handDetected: false,
            recognitionStatus: "Waiting for hand tracking..."
        };
        this.onUpdate = typeof options.onUpdate === "function" ? options.onUpdate : null;

        this._unsubscribeRobot = this.controller.subscribe(robotState => {
            this._syncUI(this.lastGestureResult, robotState);
        });
    }

    refreshElements() {
        this.elements = resolveFrontendElements(this.doc, this.domIds);
        if (this.elements.sonarGateStatusEl) {
            this.elements.sonarGateStatusEl.textContent = SONAR_GATE_STATUS.LABEL;
        }
        const activeMode = this.modeManager.getActiveMode();
        if (this.elements.modeDescriptionEl && activeMode) {
            this.elements.modeDescriptionEl.textContent = activeMode.description;
        }
    }

    setMode(modeId) {
        const changed = this.modeManager.setMode(modeId);
        if (changed) {
            const activeMode = this.modeManager.getActiveMode();
            if (this.elements.modeDescriptionEl && activeMode) {
                this.elements.modeDescriptionEl.textContent = activeMode.description;
            }
            this._renderActiveMode(this.lastLandmarks, this.lastGestureResult, this.controller.getRobotState());
        }
        return changed;
    }

    _renderActiveMode(landmarks, gestureResult, robotState) {
        const canvas = this.elements.modeCanvasEl;
        const ctx = canvas && typeof canvas.getContext === "function"
            ? canvas.getContext("2d")
            : null;
        const width = canvas?.width || 640;
        const height = canvas?.height || 360;

        this.modeManager.update({
            ctx,
            width,
            height,
            landmarks,
            gestureResult,
            robotState,
            mirrorX: Boolean(this.detector?.options?.mirrorX)
        });
    }

    _syncUI(gestureResult, robotState) {
        renderFrontendState(this.elements, { gestureResult, robotState });
        this._renderActiveMode(this.lastLandmarks, gestureResult, robotState);
        if (this.onUpdate) {
            this.onUpdate({ gestureResult, robotState });
        }
    }

    /**
     * Processes one frame of MediaPipe hand results or raw 21-point landmarks.
     */
    handleHandResults(results, timestamp = Date.now()) {
        const landmarks = extractPrimaryHandLandmarks(results);
        this.lastLandmarks = landmarks;
        const gestureResult = this.detector.detect(landmarks, timestamp);
        this.lastGestureResult = gestureResult;

        const robotState = this.controller.applyGestureResult(gestureResult);
        this._syncUI(gestureResult, robotState);

        return {
            gestureResult,
            robotState
        };
    }

    /**
     * Safely halts robot and clears gesture history (e.g., when camera stops).
     */
    shutdown() {
        this.detector.reset();
        this.lastLandmarks = null;
        this.lastGestureResult = {
            gesture: GESTURES.NEUTRAL,
            label: GESTURE_LABELS[GESTURES.NEUTRAL],
            command: "NONE",
            confidence: 0,
            shouldTrigger: false,
            handDetected: false,
            recognitionStatus: "Camera OFF"
        };
        const robotState = this.controller.stopRobot({ emergency: false });
        this._syncUI(this.lastGestureResult, robotState);
        return { gestureResult: this.lastGestureResult, robotState };
    }

    destroy() {
        if (this._unsubscribeRobot) {
            this._unsubscribeRobot();
            this._unsubscribeRobot = null;
        }
    }
}

export const defaultPipeline = new RoboSensePipeline({
    controller: defaultRobotController
});

/**
 * Primary callback for Member 2's handTracking.js to invoke on each MediaPipe frame.
 */
export function handleHandResults(results, timestamp = Date.now()) {
    return defaultPipeline.handleHandResults(results, timestamp);
}

/**
 * Alias for direct 21-landmark array callers.
 */
export function processHandLandmarks(landmarks, timestamp = Date.now()) {
    return defaultPipeline.handleHandResults(landmarks, timestamp);
}

export function setMirrorX(enabled) {
    defaultPipeline.detector.options.mirrorX = Boolean(enabled);
    defaultPipeline.detector.positionHistory = [];
}

export function setActiveMode(modeId) {
    return defaultPipeline.setMode(modeId);
}

export function resetActiveMode() {
    defaultPipeline.modeManager.resetActiveMode();
    defaultPipeline._renderActiveMode(
        defaultPipeline.lastLandmarks,
        defaultPipeline.lastGestureResult,
        defaultPipeline.controller.getRobotState()
    );
}

export { MODE_IDS, SONAR_GATE_STATUS };

export function resetRoboSense() {
    defaultPipeline.detector.reset();
    defaultPipeline.lastLandmarks = null;
    defaultPipeline.modeManager.resetActiveMode();
    defaultPipeline.lastGestureResult = {
        gesture: GESTURES.NEUTRAL,
        label: GESTURE_LABELS[GESTURES.NEUTRAL],
        command: "NONE",
        confidence: 0,
        shouldTrigger: false,
        handDetected: false,
        recognitionStatus: "Robot reset"
    };
    const robotState = resetRobot();
    defaultPipeline._syncUI(defaultPipeline.lastGestureResult, robotState);
    return robotState;
}

/**
 * Initializes browser event listeners and optionally connects to Member 2's handTracking.js
 * if it exports a callback registration function.
 */
export async function initRoboSense(options = {}) {
    if (options.domIds) {
        defaultPipeline.domIds = { ...DEFAULT_DOM_IDS, ...options.domIds };
    }
    if (typeof options.mirrorX === "boolean") {
        setMirrorX(options.mirrorX);
    }
    defaultPipeline.refreshElements();

    if (typeof window !== "undefined") {
        window.RoboSense = {
            pipeline: defaultPipeline,
            controller: defaultRobotController,
            detector: defaultPipeline.detector,
            handleHandResults,
            processHandLandmarks,
            setMirrorX,
            setActiveMode,
            resetActiveMode,
            resetRobot: resetRoboSense,
            modeManager: defaultPipeline.modeManager,
            MODE_IDS,
            SONAR_GATE_STATUS,
            ROBOT_STATES,
            GESTURES
        };

        window.addEventListener("robosense:hand-landmarks", event => {
            handleHandResults(event.detail);
        });
    }

    const stopBtn = defaultPipeline.elements.stopCameraButtonEl;
    if (stopBtn && typeof stopBtn.addEventListener === "function") {
        stopBtn.addEventListener("click", () => {
            defaultPipeline.shutdown();
        });
    }

    const resetBtn = defaultPipeline.elements.resetRobotButtonEl;
    if (resetBtn && typeof resetBtn.addEventListener === "function") {
        resetBtn.addEventListener("click", () => {
            resetRoboSense();
        });
    }

    // Safely probe Member 2's handTracking.js for any standard callback registration hook
    try {
        const handTrackingModule = await import("./sensor/handTracking.js");
        if (typeof handTrackingModule.setHandResultsCallback === "function") {
            handTrackingModule.setHandResultsCallback(handleHandResults);
        } else if (typeof handTrackingModule.onHandResults === "function") {
            handTrackingModule.onHandResults(handleHandResults);
        }
    } catch (error) {
        console.warn("RoboSense: handTracking.js integration hook skipped:", error?.message || error);
    }

    return defaultPipeline;
}

if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => {
            initRoboSense();
        });
    } else {
        initRoboSense();
    }
}
