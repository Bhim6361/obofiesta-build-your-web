import test from "node:test";
import assert from "node:assert/strict";

import {
    GestureDetector,
    GESTURES,
    GESTURE_COMMANDS
} from "../sensor/gestureDetection.js";

import {
    RobotController,
    ROBOT_STATES
} from "../robot/robotController.js";

import {
    RoboSensePipeline,
    extractPrimaryHandLandmarks,
    setMirrorX,
    resetRoboSense
} from "../script.js";

/**
 * Generates geometrically realistic MediaPipe 21-point hand landmarks.
 * Image coordinates: x in [0, 1] left->right, y in [0, 1] top->bottom.
 */
function createHandLandmarks(pose = "OPEN_PALM", center = { x: 0.5, y: 0.6 }, scale = 1.0) {
    const s = scale;
    const cx = center.x;
    const cy = center.y;
    const pt = (dx, dy) => ({ x: cx + dx * s, y: cy + dy * s, z: 0 });

    // Base palm frame
    const wrist = pt(0, 0.16);
    const thumbCmc = pt(-0.05, 0.12);
    const thumbMcp = pt(-0.09, 0.07);
    const indexMcp = pt(-0.06, 0.0);
    const middleMcp = pt(-0.015, -0.01);
    const ringMcp = pt(0.03, 0.0);
    const pinkyMcp = pt(0.07, 0.02);

    const lm = new Array(21);
    lm[0] = wrist;
    lm[1] = thumbCmc;
    lm[2] = thumbMcp;
    lm[5] = indexMcp;
    lm[9] = middleMcp;
    lm[13] = ringMcp;
    lm[17] = pinkyMcp;

    const setExtendedFinger = (mcpIdx, pipIdx, dipIdx, tipIdx, xSpread = 0) => {
        const mcp = lm[mcpIdx];
        lm[pipIdx] = { x: mcp.x + xSpread * 0.35 * s, y: mcp.y - 0.06 * s, z: 0 };
        lm[dipIdx] = { x: mcp.x + xSpread * 0.7 * s, y: mcp.y - 0.11 * s, z: 0 };
        lm[tipIdx] = { x: mcp.x + xSpread * 1.0 * s, y: mcp.y - 0.16 * s, z: 0 };
    };

    const setCurledFinger = (mcpIdx, pipIdx, dipIdx, tipIdx) => {
        const mcp = lm[mcpIdx];
        // Finger bends sharply forward/down back toward wrist/palm
        lm[pipIdx] = { x: mcp.x, y: mcp.y - 0.045 * s, z: 0 };
        lm[dipIdx] = { x: mcp.x, y: mcp.y + 0.01 * s, z: 0 };
        lm[tipIdx] = { x: mcp.x, y: mcp.y + 0.04 * s, z: 0 };
    };

    if (pose === "OPEN_PALM") {
        // Thumb extended outward-upward
        lm[3] = pt(-0.13, 0.02);
        lm[4] = pt(-0.17, -0.03);
        setExtendedFinger(5, 6, 7, 8, -0.025);
        setExtendedFinger(9, 10, 11, 12, 0);
        setExtendedFinger(13, 14, 15, 16, 0.02);
        setExtendedFinger(17, 18, 19, 20, 0.04);
    } else if (pose === "CLOSED_FIST") {
        // Thumb tucked across curled fingers
        lm[3] = pt(-0.04, 0.04);
        lm[4] = pt(0.01, 0.045);
        setCurledFinger(5, 6, 7, 8);
        setCurledFinger(9, 10, 11, 12);
        setCurledFinger(13, 14, 15, 16);
        setCurledFinger(17, 18, 19, 20);
    } else if (pose === "THUMBS_UP") {
        // Thumb pointing straight up, 4 fingers curled
        lm[2] = pt(-0.08, 0.04);
        lm[3] = pt(-0.085, -0.05);
        lm[4] = pt(-0.09, -0.14);
        setCurledFinger(5, 6, 7, 8);
        setCurledFinger(9, 10, 11, 12);
        setCurledFinger(13, 14, 15, 16);
        setCurledFinger(17, 18, 19, 20);
    } else if (pose === "POINTER_NEUTRAL") {
        // Only index extended, others curled (used for neutral pose & lateral swiping)
        lm[3] = pt(-0.04, 0.04);
        lm[4] = pt(0.0, 0.045);
        setExtendedFinger(5, 6, 7, 8, 0);
        setCurledFinger(9, 10, 11, 12);
        setCurledFinger(13, 14, 15, 16);
        setCurledFinger(17, 18, 19, 20);
    } else {
        throw new Error(`Unknown test pose: ${pose}`);
    }

    return lm;
}

function createMockDocument() {
    const makeEl = id => {
        const classes = new Set();
        return {
            id,
            textContent: "",
            style: {},
            dataset: {},
            listeners: {},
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
            addEventListener(type, fn) {
                this.listeners[type] = this.listeners[type] || [];
                this.listeners[type].push(fn);
            }
        };
    };

    const map = {
        detectedGesture: makeEl("detectedGesture"),
        robotState: makeEl("robotState"),
        currentAction: makeEl("currentAction"),
        recognitionStatus: makeEl("recognitionStatus"),
        virtualRobot: makeEl("virtualRobot"),
        stopCamera: makeEl("stopCamera")
    };

    return {
        elements: map,
        getElementById(id) {
            return map[id] || null;
        }
    };
}

test("1. Classifies all 5 gestures + neutral state from 21 hand landmarks", () => {
    const detector = new GestureDetector({ stabilityFrames: 3 });
    let t = 1000;

    // 1a. OPEN_PALM -> EMERGENCY_STOP (immediate emergency stability)
    const openRes = detector.detect(createHandLandmarks("OPEN_PALM"), t);
    assert.equal(openRes.gesture, GESTURES.OPEN_PALM);
    assert.equal(openRes.command, GESTURE_COMMANDS.OPEN_PALM);
    assert.equal(openRes.shouldTrigger, true);
    assert.ok(openRes.confidence >= 0.75);

    // 1b. CLOSED_FIST -> ACTIVATE (requires stabilityFrames=3)
    detector.reset();
    const fist1 = detector.detect(createHandLandmarks("CLOSED_FIST"), (t += 40));
    assert.equal(fist1.gesture, GESTURES.NEUTRAL);
    const fist2 = detector.detect(createHandLandmarks("CLOSED_FIST"), (t += 40));
    assert.equal(fist2.gesture, GESTURES.NEUTRAL);
    const fist3 = detector.detect(createHandLandmarks("CLOSED_FIST"), (t += 40));
    assert.equal(fist3.gesture, GESTURES.CLOSED_FIST);
    assert.equal(fist3.command, GESTURE_COMMANDS.CLOSED_FIST);
    assert.equal(fist3.shouldTrigger, true);

    // 1c. THUMBS_UP -> HAPPY
    detector.reset();
    let thumbsRes;
    for (let i = 0; i < 3; i += 1) {
        thumbsRes = detector.detect(createHandLandmarks("THUMBS_UP"), (t += 40));
    }
    assert.equal(thumbsRes.gesture, GESTURES.THUMBS_UP);
    assert.equal(thumbsRes.command, GESTURE_COMMANDS.THUMBS_UP);
    assert.equal(thumbsRes.shouldTrigger, true);

    // 1d. HAND_MOVE_LEFT -> MOVE_LEFT (triggers once cleanly, no repeated spam)
    detector.reset();
    let leftRes;
    let leftTriggers = 0;
    for (let i = 0; i < 6; i += 1) {
        const x = 0.70 - i * 0.04;
        leftRes = detector.detect(
            createHandLandmarks("POINTER_NEUTRAL", { x, y: 0.55 }),
            (t += 50)
        );
        if (leftRes.shouldTrigger && leftRes.gesture === GESTURES.HAND_MOVE_LEFT) {
            leftTriggers += 1;
        }
    }
    assert.equal(leftRes.gesture, GESTURES.HAND_MOVE_LEFT);
    assert.equal(leftRes.command, GESTURE_COMMANDS.HAND_MOVE_LEFT);
    assert.equal(leftTriggers, 1);

    // 1e. HAND_MOVE_RIGHT -> MOVE_RIGHT (triggers once cleanly, no repeated spam)
    detector.reset();
    let rightRes;
    let rightTriggers = 0;
    for (let i = 0; i < 6; i += 1) {
        const x = 0.30 + i * 0.04;
        rightRes = detector.detect(
            createHandLandmarks("POINTER_NEUTRAL", { x, y: 0.55 }),
            (t += 50)
        );
        if (rightRes.shouldTrigger && rightRes.gesture === GESTURES.HAND_MOVE_RIGHT) {
            rightTriggers += 1;
        }
    }
    assert.equal(rightRes.gesture, GESTURES.HAND_MOVE_RIGHT);
    assert.equal(rightRes.command, GESTURE_COMMANDS.HAND_MOVE_RIGHT);
    assert.equal(rightTriggers, 1);

    // 1f. NEUTRAL when pose doesn't match any command
    detector.reset();
    const neutralRes = detector.detect(createHandLandmarks("POINTER_NEUTRAL"), (t += 50));
    assert.equal(neutralRes.gesture, GESTURES.NEUTRAL);
    assert.equal(neutralRes.command, "NONE");
    assert.equal(neutralRes.shouldTrigger, false);
});

test("2. Emergency Stop (Open Palm) has priority even during lateral movement", () => {
    const detector = new GestureDetector();
    let t = 2000;
    let res;

    // Move hand rapidly across screen while showing OPEN_PALM
    for (let i = 0; i < 5; i += 1) {
        const x = 0.25 + i * 0.06;
        res = detector.detect(createHandLandmarks("OPEN_PALM", { x, y: 0.55 }), (t += 40));
    }

    assert.equal(res.gesture, GESTURES.OPEN_PALM);
    assert.equal(res.command, GESTURE_COMMANDS.OPEN_PALM);
});

test("3. RobotController enforces stopped safety invariants and emergency stop", () => {
    const robot = new RobotController({ happyDurationMs: 0 });

    // Initial state is STOPPED; movement & happy must be blocked
    assert.equal(robot.getRobotState().state, ROBOT_STATES.STOPPED);
    const startPos = robot.getRobotState().position;

    const blockedLeft = robot.moveLeft();
    assert.equal(blockedLeft.lastCommandAccepted, false);
    assert.equal(blockedLeft.position, startPos);

    const blockedRight = robot.moveRight();
    assert.equal(blockedRight.lastCommandAccepted, false);
    assert.equal(blockedRight.position, startPos);

    const blockedHappy = robot.showHappy(0);
    assert.equal(blockedHappy.lastCommandAccepted, false);
    assert.equal(blockedHappy.isHappy, false);

    // Activate robot -> movement & happy allowed
    robot.activateRobot();
    assert.equal(robot.getRobotState().state, ROBOT_STATES.ACTIVE);

    robot.moveLeft(15);
    assert.equal(robot.getRobotState().position, startPos - 15);
    assert.equal(robot.getRobotState().facing, "left");

    robot.moveRight(25);
    assert.equal(robot.getRobotState().position, startPos + 10);
    assert.equal(robot.getRobotState().facing, "right");

    robot.showHappy(0);
    assert.equal(robot.getRobotState().state, ROBOT_STATES.HAPPY);
    assert.equal(robot.getRobotState().isHappy, true);

    // Emergency Stop immediately halts happy & blocks further movement
    const estop = robot.stopRobot({ emergency: true });
    assert.equal(estop.state, ROBOT_STATES.EMERGENCY_STOP);
    assert.equal(estop.isActive, false);
    assert.equal(estop.isHappy, false);

    const frozenPos = estop.position;
    const afterEstopMove = robot.moveRight();
    assert.equal(afterEstopMove.lastCommandAccepted, false);
    assert.equal(afterEstopMove.position, frozenPos);

    // resetRobot() restores initial STOPPED center state
    const resetState = robot.reset();
    assert.equal(resetState.state, ROBOT_STATES.STOPPED);
    assert.equal(resetState.position, 50);
    assert.equal(resetState.facing, "center");
    assert.equal(resetState.emergencyStopped, false);
});

test("4. Filters noisy/oscillating movements, single-frame glitches, and command spam", () => {
    const detector = new GestureDetector({ stabilityFrames: 3, staticCooldownMs: 900 });
    let t = 5000;

    // 4a. Oscillating jitter left-right-left-right must NOT trigger move commands
    const jitterPositions = [0.50, 0.56, 0.48, 0.57, 0.47, 0.58, 0.49];
    for (const x of jitterPositions) {
        const res = detector.detect(createHandLandmarks("POINTER_NEUTRAL", { x, y: 0.55 }), (t += 45));
        assert.notEqual(res.gesture, GESTURES.HAND_MOVE_LEFT);
        assert.notEqual(res.gesture, GESTURES.HAND_MOVE_RIGHT);
    }

    // 4b. Single-frame glitch of CLOSED_FIST surrounded by NEUTRAL must NOT trigger
    detector.reset();
    detector.detect(createHandLandmarks("POINTER_NEUTRAL"), (t += 40));
    const glitch = detector.detect(createHandLandmarks("CLOSED_FIST"), (t += 40));
    assert.equal(glitch.gesture, GESTURES.NEUTRAL);
    assert.equal(glitch.shouldTrigger, false);
    const afterGlitch = detector.detect(createHandLandmarks("POINTER_NEUTRAL"), (t += 40));
    assert.equal(afterGlitch.gesture, GESTURES.NEUTRAL);
    assert.equal(afterGlitch.shouldTrigger, false);

    // 4c. Holding THUMBS_UP across 10 rapid frames triggers only once due to cooldown
    detector.reset();
    let triggerCount = 0;
    for (let i = 0; i < 10; i += 1) {
        const res = detector.detect(createHandLandmarks("THUMBS_UP"), (t += 35));
        if (res.shouldTrigger) triggerCount += 1;
    }
    assert.equal(triggerCount, 1);
});

test("5. Handles no-hand-detected and malformed landmarks safely", () => {
    const detector = new GestureDetector();

    for (const badInput of [null, undefined, [], new Array(10).fill({ x: 0.5, y: 0.5 })]) {
        const res = detector.detect(badInput, 1000);
        assert.equal(res.gesture, GESTURES.NEUTRAL);
        assert.equal(res.command, "NONE");
        assert.equal(res.handDetected, false);
        assert.equal(res.shouldTrigger, false);
        assert.equal(res.recognitionStatus, "No hand detected");
    }

    // MediaPipe empty result wrapper extraction
    assert.equal(extractPrimaryHandLandmarks({ multiHandLandmarks: [] }), null);
    assert.equal(extractPrimaryHandLandmarks({ landmarks: [] }), null);
});

test("6. End-to-end integration: handTracking -> gestureDetection -> robotController -> frontend DOM", () => {
    const mockDoc = createMockDocument();
    const controller = new RobotController({ happyDurationMs: 0 });
    const detector = new GestureDetector({ stabilityFrames: 3 });
    const pipeline = new RoboSensePipeline({
        detector,
        controller,
        document: mockDoc
    });

    let t = 10000;

    // Step 1: No hand detected
    pipeline.handleHandResults({ multiHandLandmarks: [] }, (t += 40));
    assert.equal(mockDoc.elements.robotState.textContent, ROBOT_STATES.STOPPED);
    assert.equal(mockDoc.elements.recognitionStatus.textContent, "No hand detected");

    // Step 2: Closed fist activates robot
    for (let i = 0; i < 3; i += 1) {
        pipeline.handleHandResults(
            { multiHandLandmarks: [createHandLandmarks("CLOSED_FIST")] },
            (t += 40)
        );
    }
    assert.equal(mockDoc.elements.robotState.textContent, ROBOT_STATES.ACTIVE);
    assert.equal(mockDoc.elements.currentAction.textContent, "Robot Activated");
    assert.ok(mockDoc.elements.detectedGesture.textContent.startsWith("Closed Fist"));
    assert.equal(mockDoc.elements.virtualRobot.classList.contains("is-active"), true);

    // Step 3: Hand moves left continuously from x=0.50 -> robot moves left from 50% to 40%
    for (let i = 1; i <= 5; i += 1) {
        const x = 0.50 - i * 0.04;
        pipeline.handleHandResults(
            { landmarks: [createHandLandmarks("POINTER_NEUTRAL", { x, y: 0.55 })] },
            (t += 60)
        );
    }
    assert.equal(controller.getRobotState().position, 40);
    assert.equal(mockDoc.elements.virtualRobot.style.left, "40%");
    assert.equal(mockDoc.elements.currentAction.textContent, "Moving Left");

    // Step 4: Brief pause, then hand moves right from x=0.30 -> robot moves right from 40% to 50%
    t += 450;
    for (let i = 0; i < 6; i += 1) {
        const x = 0.30 + i * 0.04;
        pipeline.handleHandResults(
            { landmarks: [createHandLandmarks("POINTER_NEUTRAL", { x, y: 0.55 })] },
            (t += 60)
        );
    }
    assert.equal(controller.getRobotState().position, 50);
    assert.equal(mockDoc.elements.virtualRobot.style.left, "50%");
    assert.equal(mockDoc.elements.currentAction.textContent, "Moving Right");

    // Step 5: Thumbs up -> Happy animation
    for (let i = 0; i < 3; i += 1) {
        pipeline.handleHandResults(
            { multiHandLandmarks: [createHandLandmarks("THUMBS_UP")] },
            (t += 40)
        );
    }
    assert.equal(mockDoc.elements.robotState.textContent, ROBOT_STATES.HAPPY);
    assert.equal(mockDoc.elements.virtualRobot.classList.contains("is-happy"), true);

    // Step 6: Open palm -> Immediate Emergency Stop
    pipeline.handleHandResults(
        { multiHandLandmarks: [createHandLandmarks("OPEN_PALM")] },
        (t += 40)
    );
    assert.equal(mockDoc.elements.robotState.textContent, ROBOT_STATES.EMERGENCY_STOP);
    assert.equal(mockDoc.elements.currentAction.textContent, "Emergency Stop");
    assert.equal(mockDoc.elements.virtualRobot.classList.contains("is-emergency-stop"), true);
    assert.equal(mockDoc.elements.virtualRobot.classList.contains("is-happy"), false);

    // Step 7: Attempt to move left while emergency stopped -> blocked & position stays 50%
    t += 450;
    for (let i = 0; i < 6; i += 1) {
        const x = 0.50 - i * 0.04;
        pipeline.handleHandResults(
            { landmarks: [createHandLandmarks("POINTER_NEUTRAL", { x, y: 0.55 })] },
            (t += 60)
        );
    }
    assert.equal(controller.getRobotState().position, 50);
    assert.equal(mockDoc.elements.virtualRobot.style.left, "50%");

    // Step 8: Re-activate with Closed Fist, then shutdown resets cleanly
    t += 450;
    for (let i = 0; i < 3; i += 1) {
        pipeline.handleHandResults(
            { multiHandLandmarks: [createHandLandmarks("CLOSED_FIST")] },
            (t += 40)
        );
    }
    assert.equal(mockDoc.elements.robotState.textContent, ROBOT_STATES.ACTIVE);

    pipeline.shutdown();
    assert.equal(mockDoc.elements.robotState.textContent, ROBOT_STATES.STOPPED);
    assert.equal(mockDoc.elements.recognitionStatus.textContent, "Camera OFF");

    pipeline.destroy();
});

test("7. Scale invariance, vertical-wave rejection, and mirrorX support", () => {
    // 7a. Scale invariance (far vs close hand)
    for (const scale of [0.6, 1.4]) {
        const d = new GestureDetector({ stabilityFrames: 2 });
        assert.equal(
            d.detect(createHandLandmarks("OPEN_PALM", { x: 0.5, y: 0.6 }, scale), 1000).gesture,
            GESTURES.OPEN_PALM
        );
        d.reset();
        d.detect(createHandLandmarks("CLOSED_FIST", { x: 0.5, y: 0.6 }, scale), 1100);
        assert.equal(
            d.detect(createHandLandmarks("CLOSED_FIST", { x: 0.5, y: 0.6 }, scale), 1140).gesture,
            GESTURES.CLOSED_FIST
        );
        d.reset();
        d.detect(createHandLandmarks("THUMBS_UP", { x: 0.5, y: 0.6 }, scale), 1200);
        assert.equal(
            d.detect(createHandLandmarks("THUMBS_UP", { x: 0.5, y: 0.6 }, scale), 1240).gesture,
            GESTURES.THUMBS_UP
        );
    }

    // 7b. Predominantly vertical movement does not trigger left/right
    const vertDetector = new GestureDetector();
    let t = 3000;
    for (let i = 0; i < 6; i += 1) {
        const res = vertDetector.detect(
            createHandLandmarks("POINTER_NEUTRAL", { x: 0.5 + i * 0.015, y: 0.75 - i * 0.06 }),
            (t += 50)
        );
        assert.notEqual(res.gesture, GESTURES.HAND_MOVE_LEFT);
        assert.notEqual(res.gesture, GESTURES.HAND_MOVE_RIGHT);
    }

    // 7c. mirrorX flips lateral direction cleanly
    const mirrored = new GestureDetector({ mirrorX: true });
    let mirroredRes;
    for (let i = 0; i < 6; i += 1) {
        mirroredRes = mirrored.detect(
            createHandLandmarks("POINTER_NEUTRAL", { x: 0.70 - i * 0.04, y: 0.55 }),
            (t += 50)
        );
    }
    assert.equal(mirroredRes.gesture, GESTURES.HAND_MOVE_RIGHT);

    // 7d. script.js helpers setMirrorX & resetRoboSense work cleanly
    setMirrorX(true);
    const resetState = resetRoboSense();
    assert.equal(resetState.state, ROBOT_STATES.STOPPED);
    assert.equal(resetState.position, 50);
    setMirrorX(false);
});
