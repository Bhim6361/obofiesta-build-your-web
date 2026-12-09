/**
 * RoboSense - Task 1: Gesture Detection Module
 * Classifies MediaPipe 21-point hand landmarks into robot control gestures
 * with scale-invariant finger-state math, lateral motion history,
 * temporal stability filtering, anti-repeat cooldowns, and emergency-stop priority.
 */

export const GESTURES = Object.freeze({
    OPEN_PALM: "OPEN_PALM",
    CLOSED_FIST: "CLOSED_FIST",
    HAND_MOVE_LEFT: "HAND_MOVE_LEFT",
    HAND_MOVE_RIGHT: "HAND_MOVE_RIGHT",
    THUMBS_UP: "THUMBS_UP",
    NEUTRAL: "NEUTRAL"
});

export const GESTURE_LABELS = Object.freeze({
    [GESTURES.OPEN_PALM]: "Open Palm",
    [GESTURES.CLOSED_FIST]: "Closed Fist",
    [GESTURES.HAND_MOVE_LEFT]: "Hand Moved Left",
    [GESTURES.HAND_MOVE_RIGHT]: "Hand Moved Right",
    [GESTURES.THUMBS_UP]: "Thumbs Up",
    [GESTURES.NEUTRAL]: "Neutral"
});

export const GESTURE_COMMANDS = Object.freeze({
    [GESTURES.OPEN_PALM]: "EMERGENCY_STOP",
    [GESTURES.CLOSED_FIST]: "ACTIVATE",
    [GESTURES.HAND_MOVE_LEFT]: "MOVE_LEFT",
    [GESTURES.HAND_MOVE_RIGHT]: "MOVE_RIGHT",
    [GESTURES.THUMBS_UP]: "HAPPY",
    [GESTURES.NEUTRAL]: "NONE"
});

const LANDMARK_INDEX = Object.freeze({
    WRIST: 0,
    THUMB_CMC: 1,
    THUMB_MCP: 2,
    THUMB_IP: 3,
    THUMB_TIP: 4,
    INDEX_MCP: 5,
    INDEX_PIP: 6,
    INDEX_DIP: 7,
    INDEX_TIP: 8,
    MIDDLE_MCP: 9,
    MIDDLE_PIP: 10,
    MIDDLE_DIP: 11,
    MIDDLE_TIP: 12,
    RING_MCP: 13,
    RING_PIP: 14,
    RING_DIP: 15,
    RING_TIP: 16,
    PINKY_MCP: 17,
    PINKY_PIP: 18,
    PINKY_DIP: 19,
    PINKY_TIP: 20
});

const FINGER_JOINTS = Object.freeze({
    index: [5, 6, 7, 8],
    middle: [9, 10, 11, 12],
    ring: [13, 14, 15, 16],
    pinky: [17, 18, 19, 20]
});

const DEFAULT_OPTIONS = Object.freeze({
    mirrorX: false,
    historyWindowMs: 550,
    minHistorySamples: 4,
    maxHistorySamples: 18,
    moveMinDisplacement: 0.08,
    moveMinPalmRatio: 0.45,
    moveMinConsistency: 0.7,
    moveMaxVerticalRatio: 0.75,
    stabilityFrames: 3,
    emergencyStabilityFrames: 1,
    minConfidence: 0.7,
    staticCooldownMs: 900,
    moveCooldownMs: 380,
    emergencyCooldownMs: 250
});

function isValidLandmark(pt) {
    return (
        pt != null &&
        typeof pt.x === "number" &&
        typeof pt.y === "number" &&
        Number.isFinite(pt.x) &&
        Number.isFinite(pt.y)
    );
}

export function isValidHandLandmarks(landmarks) {
    if (!Array.isArray(landmarks) || landmarks.length < 21) {
        return false;
    }
    for (let i = 0; i < 21; i += 1) {
        if (!isValidLandmark(landmarks[i])) {
            return false;
        }
    }
    return true;
}

function distance2D(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return Math.hypot(dx, dy);
}

/**
 * Computes interior angle (in degrees, 0..180) at vertex b formed by points a-b-c.
 */
function jointAngleDegrees(a, b, c) {
    const abx = a.x - b.x;
    const aby = a.y - b.y;
    const cbx = c.x - b.x;
    const cby = c.y - b.y;

    const magAB = Math.hypot(abx, aby);
    const magCB = Math.hypot(cbx, cby);
    if (magAB < 1e-6 || magCB < 1e-6) {
        return 0;
    }

    const cosTheta = Math.max(-1, Math.min(1, (abx * cbx + aby * cby) / (magAB * magCB)));
    return (Math.acos(cosTheta) * 180) / Math.PI;
}

function clamp01(value) {
    return Math.max(0, Math.min(1, value));
}

function computePalmSize(landmarks) {
    const wrist = landmarks[LANDMARK_INDEX.WRIST];
    const mcpIndices = [
        LANDMARK_INDEX.INDEX_MCP,
        LANDMARK_INDEX.MIDDLE_MCP,
        LANDMARK_INDEX.RING_MCP,
        LANDMARK_INDEX.PINKY_MCP
    ];
    let total = 0;
    for (const idx of mcpIndices) {
        total += distance2D(wrist, landmarks[idx]);
    }
    return total / mcpIndices.length;
}

function computePalmCenter(landmarks) {
    const anchorIndices = [
        LANDMARK_INDEX.WRIST,
        LANDMARK_INDEX.INDEX_MCP,
        LANDMARK_INDEX.MIDDLE_MCP,
        LANDMARK_INDEX.RING_MCP,
        LANDMARK_INDEX.PINKY_MCP
    ];
    let sumX = 0;
    let sumY = 0;
    for (const idx of anchorIndices) {
        sumX += landmarks[idx].x;
        sumY += landmarks[idx].y;
    }
    return {
        x: sumX / anchorIndices.length,
        y: sumY / anchorIndices.length
    };
}

/**
 * Evaluates extension vs curl for index, middle, ring, and pinky fingers
 * using both wrist-radial ratios and PIP joint straightness.
 */
function evaluateNonThumbFinger(landmarks, indices, palmSize) {
    const wrist = landmarks[LANDMARK_INDEX.WRIST];
    const [mcpIdx, pipIdx, dipIdx, tipIdx] = indices;
    const mcp = landmarks[mcpIdx];
    const pip = landmarks[pipIdx];
    const dip = landmarks[dipIdx];
    const tip = landmarks[tipIdx];

    const wristToMcp = distance2D(wrist, mcp);
    const wristToPip = distance2D(wrist, pip);
    const wristToTip = distance2D(wrist, tip);

    const pipAngle = jointAngleDegrees(mcp, pip, tip);
    const dipAngle = jointAngleDegrees(pip, dip, tip);
    const radialRatio = wristToPip > 1e-5 ? wristToTip / wristToPip : 0;
    const mcpRatio = wristToMcp > 1e-5 ? wristToTip / wristToMcp : 0;

    const isExtended =
        radialRatio > 1.12 &&
        mcpRatio > 1.32 &&
        pipAngle > 140 &&
        dipAngle > 135;

    const isCurled =
        (radialRatio < 1.04 || pipAngle < 120) &&
        wristToTip < wristToMcp * 1.45;

    // Normalized extension score in [0, 1]
    const angleScore = clamp01((pipAngle - 95) / 75);
    const radialScore = clamp01((radialRatio - 0.85) / 0.5);
    const extensionScore = clamp01(0.55 * angleScore + 0.45 * radialScore);

    // Clear curl score in [0, 1]
    const curlScore = clamp01(1 - extensionScore);

    // Distance from palm center to tip helps disambiguate tight fist vs half-open
    const tipToMcpNorm = distance2D(tip, mcp) / Math.max(palmSize, 1e-5);

    return {
        extended: isExtended,
        curled: isCurled || (!isExtended && tipToMcpNorm < 0.72),
        extensionScore,
        curlScore,
        pipAngle,
        radialRatio
    };
}

/**
 * Evaluates thumb extension and upward orientation for Open Palm vs Closed Fist vs Thumbs Up.
 */
function evaluateThumb(landmarks, palmSize) {
    const wrist = landmarks[LANDMARK_INDEX.WRIST];
    const cmc = landmarks[LANDMARK_INDEX.THUMB_CMC];
    const mcp = landmarks[LANDMARK_INDEX.THUMB_MCP];
    const ip = landmarks[LANDMARK_INDEX.THUMB_IP];
    const tip = landmarks[LANDMARK_INDEX.THUMB_TIP];
    const indexMcp = landmarks[LANDMARK_INDEX.INDEX_MCP];
    const pinkyMcp = landmarks[LANDMARK_INDEX.PINKY_MCP];

    const safePalm = Math.max(palmSize, 1e-5);
    const tipToIndexMcp = distance2D(tip, indexMcp) / safePalm;
    const tipToPinkyMcp = distance2D(tip, pinkyMcp) / safePalm;
    const mcpToPinkyMcp = distance2D(mcp, pinkyMcp) / safePalm;
    const tipToMcp = distance2D(tip, mcp) / safePalm;
    const ipAngle = jointAngleDegrees(mcp, ip, tip);
    const cmcAngle = jointAngleDegrees(cmc, mcp, ip);

    const extended =
        tipToMcp > 0.42 &&
        ipAngle > 130 &&
        cmcAngle > 125 &&
        (tipToIndexMcp > 0.45 || tipToPinkyMcp > mcpToPinkyMcp * 1.15);

    // Upward vector in image coordinates (y decreases upward)
    const dx = tip.x - mcp.x;
    const dy = tip.y - mcp.y;
    const len = Math.hypot(dx, dy);
    const upwardRatio = len > 1e-5 ? -dy / len : 0;

    const pointingUp =
        extended &&
        upwardRatio > 0.58 &&
        tip.y < ip.y &&
        ip.y < mcp.y &&
        tip.y < indexMcp.y &&
        tip.y < wrist.y;

    const extensionScore = clamp01(
        0.5 * clamp01((tipToMcp - 0.3) / 0.4) +
        0.5 * clamp01((ipAngle - 110) / 60)
    );

    return {
        extended,
        curled: !extended,
        pointingUp,
        upwardRatio,
        extensionScore,
        tipToIndexMcp,
        tipToPinkyMcp
    };
}

/**
 * Extracts per-finger states and summary metrics from 21 hand landmarks.
 */
export function analyzeHandState(landmarks) {
    if (!isValidHandLandmarks(landmarks)) {
        return null;
    }

    const palmSize = computePalmSize(landmarks);
    if (palmSize < 1e-4) {
        return null;
    }

    const palmCenter = computePalmCenter(landmarks);
    const thumb = evaluateThumb(landmarks, palmSize);
    const index = evaluateNonThumbFinger(landmarks, FINGER_JOINTS.index, palmSize);
    const middle = evaluateNonThumbFinger(landmarks, FINGER_JOINTS.middle, palmSize);
    const ring = evaluateNonThumbFinger(landmarks, FINGER_JOINTS.ring, palmSize);
    const pinky = evaluateNonThumbFinger(landmarks, FINGER_JOINTS.pinky, palmSize);

    const nonThumb = [index, middle, ring, pinky];
    const extendedNonThumbCount = nonThumb.filter(f => f.extended).length;
    const curledNonThumbCount = nonThumb.filter(f => f.curled).length;

    return {
        palmSize,
        palmCenter,
        thumb,
        index,
        middle,
        ring,
        pinky,
        extendedNonThumbCount,
        curledNonThumbCount
    };
}

/**
 * Classifies static pose (OPEN_PALM, THUMBS_UP, CLOSED_FIST, or NEUTRAL)
 * from analyzed finger states.
 */
function classifyStaticPose(handState) {
    const {
        thumb,
        index,
        middle,
        ring,
        pinky,
        extendedNonThumbCount,
        curledNonThumbCount
    } = handState;

    const avgNonThumbExt =
        (index.extensionScore + middle.extensionScore + ring.extensionScore + pinky.extensionScore) / 4;
    const avgNonThumbCurl =
        (index.curlScore + middle.curlScore + ring.curlScore + pinky.curlScore) / 4;

    // 1. OPEN PALM (Emergency Stop priority): all 4 non-thumb fingers extended,
    // and thumb extended (or open spread).
    if (extendedNonThumbCount === 4 && thumb.extended) {
        const confidence = clamp01(0.75 + 0.15 * avgNonThumbExt + 0.1 * thumb.extensionScore);
        return { gesture: GESTURES.OPEN_PALM, confidence };
    }
    if (extendedNonThumbCount === 4 && avgNonThumbExt > 0.78) {
        const confidence = clamp01(0.72 + 0.15 * avgNonThumbExt);
        return { gesture: GESTURES.OPEN_PALM, confidence };
    }

    // 2. THUMBS UP: 4 fingers curled + thumb extended strongly upward.
    if (curledNonThumbCount === 4 && thumb.pointingUp) {
        const confidence = clamp01(
            0.65 + 0.2 * avgNonThumbCurl + 0.15 * clamp01(thumb.upwardRatio)
        );
        return { gesture: GESTURES.THUMBS_UP, confidence };
    }

    // 3. CLOSED FIST: all 4 fingers curled and thumb NOT pointing upward.
    if (curledNonThumbCount === 4 && !thumb.pointingUp) {
        // Slightly higher confidence when thumb is tucked/curled too.
        const thumbPenalty = thumb.extended ? 0.08 : 0;
        const confidence = clamp01(0.72 + 0.23 * avgNonThumbCurl - thumbPenalty);
        return { gesture: GESTURES.CLOSED_FIST, confidence };
    }

    return { gesture: GESTURES.NEUTRAL, confidence: 0 };
}

/**
 * Stateful gesture detector handling landmark analysis, lateral motion history,
 * temporal stability filtering, emergency-stop priority, and command cooldowns.
 */
export class GestureDetector {
    constructor(options = {}) {
        this.options = { ...DEFAULT_OPTIONS, ...options };
        this.positionHistory = [];
        this.rawGestureBuffer = [];
        this.lastEmittedGesture = GESTURES.NEUTRAL;
        this.lastEmittedAt = 0;
        this.lastMoveEmittedAt = 0;
        this.lastMoveTriggerCenter = null;
        this.lastEmergencyEmittedAt = 0;
    }

    reset() {
        this.positionHistory = [];
        this.rawGestureBuffer = [];
        this.lastEmittedGesture = GESTURES.NEUTRAL;
        this.lastEmittedAt = 0;
        this.lastMoveEmittedAt = 0;
        this.lastMoveTriggerCenter = null;
        this.lastEmergencyEmittedAt = 0;
    }

    /**
     * Records current palm center and detects intentional left/right hand motion.
     */
    _detectMotion(palmCenter, palmSize, now) {
        const {
            mirrorX,
            historyWindowMs,
            minHistorySamples,
            maxHistorySamples,
            moveMinDisplacement,
            moveMinPalmRatio,
            moveMinConsistency,
            moveMaxVerticalRatio
        } = this.options;

        this.positionHistory.push({ x: palmCenter.x, y: palmCenter.y, t: now });
        this.positionHistory = this.positionHistory.filter(
            sample => now - sample.t <= historyWindowMs
        );
        if (this.positionHistory.length > maxHistorySamples) {
            this.positionHistory = this.positionHistory.slice(-maxHistorySamples);
        }

        if (this.positionHistory.length < minHistorySamples) {
            return null;
        }

        const first = this.positionHistory[0];
        const last = this.positionHistory[this.positionHistory.length - 1];
        const rawDx = last.x - first.x;
        const dx = mirrorX ? -rawDx : rawDx;
        const dy = last.y - first.y;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);

        const requiredDx = Math.max(moveMinDisplacement, palmSize * moveMinPalmRatio);
        if (absDx < requiredDx) {
            return null;
        }

        // Reject predominantly vertical movements
        if (absDy > absDx * moveMaxVerticalRatio) {
            return null;
        }

        // Directional consistency & path efficiency guard against jitter/oscillation
        let totalAbsStepX = 0;
        let sameSignSteps = 0;
        let nonZeroSteps = 0;
        const sign = Math.sign(dx);

        for (let i = 1; i < this.positionHistory.length; i += 1) {
            const stepRaw = this.positionHistory[i].x - this.positionHistory[i - 1].x;
            const stepDx = mirrorX ? -stepRaw : stepRaw;
            totalAbsStepX += Math.abs(stepDx);
            if (Math.abs(stepDx) > 0.002) {
                nonZeroSteps += 1;
                if (Math.sign(stepDx) === sign) {
                    sameSignSteps += 1;
                }
            }
        }

        const pathEfficiency = totalAbsStepX > 1e-5 ? absDx / totalAbsStepX : 0;
        const stepConsistency = nonZeroSteps > 0 ? sameSignSteps / nonZeroSteps : 0;

        if (pathEfficiency < moveMinConsistency || stepConsistency < moveMinConsistency) {
            return null;
        }

        const displacementScore = clamp01(absDx / (requiredDx * 1.8));
        const confidence = clamp01(
            0.55 + 0.25 * pathEfficiency + 0.2 * displacementScore
        );

        return {
            gesture: dx < 0 ? GESTURES.HAND_MOVE_LEFT : GESTURES.HAND_MOVE_RIGHT,
            confidence,
            dx,
            dy,
            pathEfficiency
        };
    }

    /**
     * Applies temporal stability check across recent frames.
     * OPEN_PALM uses a faster stability threshold for emergency-stop safety.
     */
    _stabilizeGesture(rawGesture, confidence) {
        const bufferLimit = Math.max(this.options.stabilityFrames, 3);
        this.rawGestureBuffer.push({ gesture: rawGesture, confidence });
        if (this.rawGestureBuffer.length > bufferLimit) {
            this.rawGestureBuffer = this.rawGestureBuffer.slice(-bufferLimit);
        }

        if (rawGesture === GESTURES.NEUTRAL || confidence < this.options.minConfidence) {
            return {
                stableGesture: GESTURES.NEUTRAL,
                stableConfidence: 0,
                isStabilizing: rawGesture !== GESTURES.NEUTRAL
            };
        }

        // Motion gestures already aggregate multi-frame history, so allow fast confirmation
        const isMotionGesture =
            rawGesture === GESTURES.HAND_MOVE_LEFT ||
            rawGesture === GESTURES.HAND_MOVE_RIGHT;

        const requiredCount =
            rawGesture === GESTURES.OPEN_PALM
                ? this.options.emergencyStabilityFrames
                : isMotionGesture
                    ? 1
                    : this.options.stabilityFrames;

        const recent = this.rawGestureBuffer.slice(-requiredCount);
        const allMatch =
            recent.length >= requiredCount &&
            recent.every(
                item => item.gesture === rawGesture && item.confidence >= this.options.minConfidence
            );

        if (!allMatch) {
            return {
                stableGesture: GESTURES.NEUTRAL,
                stableConfidence: 0,
                isStabilizing: true
            };
        }

        const avgConfidence =
            recent.reduce((sum, item) => sum + item.confidence, 0) / recent.length;

        return {
            stableGesture: rawGesture,
            stableConfidence: Number(avgConfidence.toFixed(3)),
            isStabilizing: false
        };
    }

    /**
     * Prevents repeated noisy command firing while always prioritizing Emergency Stop transitions.
     */
    _evaluateTrigger(stableGesture, handState, now) {
        if (stableGesture === GESTURES.NEUTRAL) {
            this.lastEmittedGesture = GESTURES.NEUTRAL;
            return { shouldTrigger: false, cooldownActive: false };
        }

        if (stableGesture === GESTURES.OPEN_PALM) {
            const isTransition = this.lastEmittedGesture !== GESTURES.OPEN_PALM;
            const cooldownElapsed = now - this.lastEmergencyEmittedAt >= this.options.emergencyCooldownMs;
            if (isTransition || cooldownElapsed) {
                this.lastEmittedGesture = GESTURES.OPEN_PALM;
                this.lastEmittedAt = now;
                this.lastEmergencyEmittedAt = now;
                return { shouldTrigger: true, cooldownActive: false };
            }
            return { shouldTrigger: false, cooldownActive: true };
        }

        const isMotion =
            stableGesture === GESTURES.HAND_MOVE_LEFT ||
            stableGesture === GESTURES.HAND_MOVE_RIGHT;

        if (isMotion) {
            const cooldownElapsed = now - this.lastMoveEmittedAt >= this.options.moveCooldownMs;
            const requiredStepDx = Math.max(
                this.options.moveMinDisplacement,
                handState.palmSize * this.options.moveMinPalmRatio
            );
            const movedEnoughSinceLast =
                !this.lastMoveTriggerCenter ||
                now - this.lastMoveEmittedAt >= this.options.historyWindowMs ||
                Math.abs(handState.palmCenter.x - this.lastMoveTriggerCenter.x) >= requiredStepDx;

            if (cooldownElapsed && movedEnoughSinceLast) {
                this.lastEmittedGesture = stableGesture;
                this.lastEmittedAt = now;
                this.lastMoveEmittedAt = now;
                this.lastMoveTriggerCenter = { ...handState.palmCenter };
                return { shouldTrigger: true, cooldownActive: false };
            }
            return { shouldTrigger: false, cooldownActive: true };
        }

        // Static gestures (CLOSED_FIST, THUMBS_UP)
        const isTransition = this.lastEmittedGesture !== stableGesture;
        const cooldownElapsed = now - this.lastEmittedAt >= this.options.staticCooldownMs;
        if (isTransition || cooldownElapsed) {
            this.lastEmittedGesture = stableGesture;
            this.lastEmittedAt = now;
            return { shouldTrigger: true, cooldownActive: false };
        }

        return { shouldTrigger: false, cooldownActive: true };
    }

    /**
     * Main entry point: classifies 21 MediaPipe hand landmarks into a stabilized gesture result.
     * @param {Array<{x: number, y: number, z?: number}> | null} landmarks
     * @param {number} [timestamp=Date.now()]
     */
    detect(landmarks, timestamp = Date.now()) {
        const now = typeof timestamp === "number" && Number.isFinite(timestamp)
            ? timestamp
            : Date.now();

        const handState = analyzeHandState(landmarks);
        if (!handState) {
            this.positionHistory = [];
            this.rawGestureBuffer = [];
            this.lastEmittedGesture = GESTURES.NEUTRAL;

            return {
                gesture: GESTURES.NEUTRAL,
                rawGesture: GESTURES.NEUTRAL,
                label: GESTURE_LABELS[GESTURES.NEUTRAL],
                command: GESTURE_COMMANDS[GESTURES.NEUTRAL],
                confidence: 0,
                shouldTrigger: false,
                handDetected: false,
                recognitionStatus: "No hand detected",
                fingerStates: null,
                timestamp: now
            };
        }

        const staticResult = classifyStaticPose(handState);
        const motionResult = this._detectMotion(handState.palmCenter, handState.palmSize, now);

        // Priority resolution:
        // 1. OPEN_PALM always has emergency-stop priority (even during movement).
        // 2. Deliberate lateral motion overrides neutral or ambiguous poses,
        //    and also avoids overriding a stationary CLOSED_FIST / THUMBS_UP unless not matched.
        let chosen = staticResult;
        if (staticResult.gesture === GESTURES.OPEN_PALM) {
            chosen = staticResult;
        } else if (motionResult && staticResult.gesture === GESTURES.NEUTRAL) {
            chosen = motionResult;
        } else if (
            motionResult &&
            motionResult.confidence >= 0.78 &&
            staticResult.gesture !== GESTURES.THUMBS_UP
        ) {
            // Allow clear intentional swipe even if hand curls slightly while swiping,
            // except when holding a static fist without strong swipe or thumbs-up.
            if (Math.abs(motionResult.dx) >= this.options.moveMinDisplacement * 1.4) {
                chosen = motionResult;
            }
        }

        const { stableGesture, stableConfidence, isStabilizing } = this._stabilizeGesture(
            chosen.gesture,
            chosen.confidence
        );

        const { shouldTrigger, cooldownActive } = this._evaluateTrigger(stableGesture, handState, now);

        let recognitionStatus = "Hand detected (Neutral)";
        if (stableGesture !== GESTURES.NEUTRAL) {
            recognitionStatus = cooldownActive
                ? `Recognized: ${GESTURE_LABELS[stableGesture]} (Cooldown)`
                : `Recognized: ${GESTURE_LABELS[stableGesture]}`;
        } else if (isStabilizing) {
            recognitionStatus = "Stabilizing gesture...";
        }

        return {
            gesture: stableGesture,
            rawGesture: chosen.gesture,
            label: GESTURE_LABELS[stableGesture],
            command: GESTURE_COMMANDS[stableGesture],
            confidence: stableConfidence,
            shouldTrigger,
            handDetected: true,
            recognitionStatus,
            fingerStates: {
                thumbExtended: handState.thumb.extended,
                thumbUp: handState.thumb.pointingUp,
                indexExtended: handState.index.extended,
                middleExtended: handState.middle.extended,
                ringExtended: handState.ring.extended,
                pinkyExtended: handState.pinky.extended
            },
            palmCenter: handState.palmCenter,
            timestamp: now
        };
    }
}

const defaultDetector = new GestureDetector();

/**
 * Convenience function using a shared GestureDetector instance.
 */
export function detectGesture(landmarks, timestamp = Date.now()) {
    return defaultDetector.detect(landmarks, timestamp);
}

export function resetGestureDetector() {
    defaultDetector.reset();
}
