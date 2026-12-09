/**
 * RoboSense + ECHO Unified Mode Manager
 * Manages RoboSense Robot Mode and the 4 ECHO interactive canvas modes
 * using local MediaPipe (X, Y) landmarks and gestures while respecting
 * OPEN_PALM emergency-stop priority and the Step 2 sonar hardware gate.
 *
 * NOTE: Sonar Z and Sensor Fusion remain locked until Step 2 (>= +30 dB) passes.
 */

import { GESTURES } from "../sensor/gestureDetection.js";
import { ROBOT_STATES } from "../robot/robotController.js";

export const SONAR_GATE_STATUS = Object.freeze({
    LOCKED: "LOCKED_PENDING_STEP2",
    LABEL: "Sonar Z: Locked (Pending Step 2 >= +30 dB Laptop Mic Test)"
});

export const MODE_IDS = Object.freeze({
    ROBOT_PLAYGROUND: "robot-playground",
    ECHO_AIR_CANVAS: "echo-air-canvas",
    ECHO_FORCE_FIELD: "echo-force-field",
    ECHO_SPATIAL_TARGETS: "echo-spatial-targets",
    ECHO_TELEMETRY: "echo-telemetry"
});

const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20], [0, 17]
];

function mirrorCoordX(x, mirrorX) {
    return mirrorX ? 1 - x : x;
}

function drawSkeleton(ctx, landmarks, width, height, mirrorX, color = "#38bdf8") {
    if (!ctx || !landmarks || landmarks.length < 21) return;

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    for (const [a, b] of HAND_CONNECTIONS) {
        const p1 = landmarks[a];
        const p2 = landmarks[b];
        if (!p1 || !p2) continue;
        ctx.beginPath();
        ctx.moveTo(mirrorCoordX(p1.x, mirrorX) * width, p1.y * height);
        ctx.lineTo(mirrorCoordX(p2.x, mirrorX) * width, p2.y * height);
        ctx.stroke();
    }

    ctx.fillStyle = "#22c55e";
    for (const pt of landmarks) {
        ctx.beginPath();
        ctx.arc(mirrorCoordX(pt.x, mirrorX) * width, pt.y * height, 3.5, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

export function createRobotPlaygroundMode() {
    return {
        id: MODE_IDS.ROBOT_PLAYGROUND,
        name: "Robot Playground",
        category: "RoboSense",
        description: "Control the virtual robot with 5 gestures (Closed Fist to activate, Left/Right, Thumbs Up, Open Palm Emergency Stop).",
        usesSonar: false,
        onReset() {},
        onFrame({ ctx, width, height, landmarks, gestureResult, robotState, mirrorX }) {
            if (!ctx) return;
            ctx.clearRect(0, 0, width, height);

            if (landmarks) {
                const color = robotState?.state === ROBOT_STATES.EMERGENCY_STOP ? "#ef4444" : "#38bdf8";
                drawSkeleton(ctx, landmarks, width, height, mirrorX, color);
            }

            ctx.fillStyle = "#94a3b8";
            ctx.font = "13px system-ui, sans-serif";
            ctx.fillText(
                `Robot: ${robotState?.state || "STOPPED"} | Pos: ${robotState?.position ?? 50}% | Gesture: ${gestureResult?.label || "Neutral"}`,
                12,
                22
            );
        }
    };
}

export function createEchoAirCanvasMode() {
    let strokes = [];
    let currentStroke = null;
    let paused = false;

    return {
        id: MODE_IDS.ECHO_AIR_CANVAS,
        name: "ECHO 1: Air Canvas",
        category: "ECHO",
        description: "Draw in air using index landmark (X, Y). Closed Fist resumes, Thumbs Up clears, Open Palm emergency-pauses.",
        usesSonar: false,
        onReset() {
            strokes = [];
            currentStroke = null;
            paused = false;
        },
        onFrame({ ctx, width, height, landmarks, gestureResult, robotState, mirrorX }) {
            const isEstop =
                gestureResult?.gesture === GESTURES.OPEN_PALM ||
                robotState?.state === ROBOT_STATES.EMERGENCY_STOP;

            if (isEstop) {
                paused = true;
                currentStroke = null;
            } else if (gestureResult?.gesture === GESTURES.CLOSED_FIST) {
                paused = false;
            } else if (gestureResult?.gesture === GESTURES.THUMBS_UP && gestureResult?.shouldTrigger) {
                strokes = [];
                currentStroke = null;
            }

            if (!paused && landmarks && landmarks[8]) {
                const px = mirrorCoordX(landmarks[8].x, mirrorX) * width;
                const py = landmarks[8].y * height;
                if (!currentStroke) {
                    currentStroke = [];
                    strokes.push(currentStroke);
                }
                currentStroke.push({ x: px, y: py });
                if (currentStroke.length > 250) {
                    currentStroke.shift();
                }
            } else {
                currentStroke = null;
            }

            if (!ctx) return;
            ctx.clearRect(0, 0, width, height);

            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.lineWidth = 4;
            ctx.strokeStyle = paused ? "#ef4444" : "#38bdf8";

            for (const stroke of strokes) {
                if (stroke.length < 2) continue;
                ctx.beginPath();
                ctx.moveTo(stroke[0].x, stroke[0].y);
                for (let i = 1; i < stroke.length; i += 1) {
                    ctx.lineTo(stroke[i].x, stroke[i].y);
                }
                ctx.stroke();
            }

            if (landmarks) {
                drawSkeleton(ctx, landmarks, width, height, mirrorX, "rgba(148,163,184,0.45)");
            }

            ctx.fillStyle = paused ? "#fca5a5" : "#94a3b8";
            ctx.font = "13px system-ui, sans-serif";
            ctx.fillText(
                paused
                    ? "PAUSED (Emergency Stop) — Show Closed Fist to draw"
                    : "Air Canvas Active (2D X/Y; Sonar Z locked)",
                12,
                22
            );
        }
    };
}

export function createEchoForceFieldMode() {
    const particles = Array.from({ length: 36 }, (_, idx) => ({
        x: ((idx * 73) % 100) / 100,
        y: ((idx * 41) % 100) / 100,
        vx: 0,
        vy: 0
    }));
    let frozen = false;

    return {
        id: MODE_IDS.ECHO_FORCE_FIELD,
        name: "ECHO 2: Force Field",
        category: "ECHO",
        description: "Palm center (X, Y) attracts particles; Thumbs Up pulses outward; Open Palm freezes field.",
        usesSonar: false,
        onReset() {
            frozen = false;
            particles.forEach((p, idx) => {
                p.x = ((idx * 73) % 100) / 100;
                p.y = ((idx * 41) % 100) / 100;
                p.vx = 0;
                p.vy = 0;
            });
        },
        onFrame({ ctx, width, height, landmarks, gestureResult, robotState, mirrorX }) {
            const isEstop =
                gestureResult?.gesture === GESTURES.OPEN_PALM ||
                robotState?.state === ROBOT_STATES.EMERGENCY_STOP;

            if (isEstop) {
                frozen = true;
            } else if (gestureResult?.gesture === GESTURES.CLOSED_FIST) {
                frozen = false;
            }

            const target = landmarks && landmarks[9]
                ? { x: mirrorCoordX(landmarks[9].x, mirrorX), y: landmarks[9].y }
                : null;
            const repel = gestureResult?.gesture === GESTURES.THUMBS_UP;

            if (!frozen) {
                for (const p of particles) {
                    if (target) {
                        const dx = target.x - p.x;
                        const dy = target.y - p.y;
                        const dist = Math.max(0.04, Math.hypot(dx, dy));
                        const force = (repel ? -0.004 : 0.0025) / dist;
                        p.vx = p.vx * 0.9 + (dx / dist) * force;
                        p.vy = p.vy * 0.9 + (dy / dist) * force;
                    } else {
                        p.vx *= 0.95;
                        p.vy *= 0.95;
                    }
                    p.x = Math.max(0.03, Math.min(0.97, p.x + p.vx));
                    p.y = Math.max(0.05, Math.min(0.95, p.y + p.vy));
                }
            }

            if (!ctx) return;
            ctx.clearRect(0, 0, width, height);

            if (target) {
                ctx.strokeStyle = frozen ? "#ef4444" : repel ? "#22c55e" : "#38bdf8";
                ctx.beginPath();
                ctx.arc(target.x * width, target.y * height, 24, 0, Math.PI * 2);
                ctx.stroke();
            }

            for (const p of particles) {
                ctx.fillStyle = frozen ? "#f87171" : repel ? "#4ade80" : "#38bdf8";
                ctx.beginPath();
                ctx.arc(p.x * width, p.y * height, 5, 0, Math.PI * 2);
                ctx.fill();
            }

            ctx.fillStyle = "#94a3b8";
            ctx.font = "13px system-ui, sans-serif";
            ctx.fillText(
                frozen ? "Field Frozen (Emergency Stop)" : repel ? "Repel Burst (Thumbs Up)" : "Attracting Particles (X/Y)",
                12,
                22
            );
        }
    };
}

export function createEchoSpatialTargetsMode() {
    const targets = [
        { id: 1, x: 0.22, y: 0.35, hits: 0 },
        { id: 2, x: 0.5, y: 0.25, hits: 0 },
        { id: 3, x: 0.78, y: 0.35, hits: 0 },
        { id: 4, x: 0.35, y: 0.7, hits: 0 },
        { id: 5, x: 0.65, y: 0.7, hits: 0 }
    ];
    let locked = false;
    let lastHitTargetId = null;

    return {
        id: MODE_IDS.ECHO_SPATIAL_TARGETS,
        name: "ECHO 3: Spatial Targets",
        category: "ECHO",
        description: "Move index finger (X, Y) over targets to trigger them. Open Palm locks interaction.",
        usesSonar: false,
        onReset() {
            locked = false;
            lastHitTargetId = null;
            targets.forEach(t => { t.hits = 0; });
        },
        onFrame({ ctx, width, height, landmarks, gestureResult, robotState, mirrorX }) {
            const isEstop =
                gestureResult?.gesture === GESTURES.OPEN_PALM ||
                robotState?.state === ROBOT_STATES.EMERGENCY_STOP;

            if (isEstop) {
                locked = true;
            } else if (gestureResult?.gesture === GESTURES.CLOSED_FIST) {
                locked = false;
            }

            const cursor = landmarks && landmarks[8]
                ? { x: mirrorCoordX(landmarks[8].x, mirrorX), y: landmarks[8].y }
                : null;

            let activeTargetId = null;
            if (!locked && cursor) {
                for (const t of targets) {
                    if (Math.hypot(cursor.x - t.x, cursor.y - t.y) < 0.085) {
                        activeTargetId = t.id;
                        if (lastHitTargetId !== t.id) {
                            t.hits += 1;
                        }
                        break;
                    }
                }
            }
            lastHitTargetId = activeTargetId;

            if (!ctx) return;
            ctx.clearRect(0, 0, width, height);

            for (const t of targets) {
                const isActive = t.id === activeTargetId;
                ctx.fillStyle = isActive ? "rgba(34,197,94,0.35)" : "rgba(56,189,248,0.16)";
                ctx.strokeStyle = locked ? "#ef4444" : isActive ? "#22c55e" : "#38bdf8";
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(t.x * width, t.y * height, 24, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();

                ctx.fillStyle = "#f8fafc";
                ctx.font = "12px system-ui, sans-serif";
                ctx.fillText(`T${t.id}: ${t.hits}`, t.x * width - 16, t.y * height + 4);
            }

            if (cursor) {
                ctx.fillStyle = locked ? "#ef4444" : "#facc15";
                ctx.beginPath();
                ctx.arc(cursor.x * width, cursor.y * height, 7, 0, Math.PI * 2);
                ctx.fill();
            }

            ctx.fillStyle = "#94a3b8";
            ctx.font = "13px system-ui, sans-serif";
            ctx.fillText(
                locked ? "Targets Locked (Emergency Stop)" : "Touch targets with index landmark (X/Y)",
                12,
                22
            );
        }
    };
}

export function createEchoTelemetryMode() {
    return {
        id: MODE_IDS.ECHO_TELEMETRY,
        name: "ECHO 4: Telemetry & Gate",
        category: "ECHO",
        description: "Inspect live 21-point landmarks (X, Y), finger states, and Sonar Z hardware gate status.",
        usesSonar: false,
        onReset() {},
        onFrame({ ctx, width, height, landmarks, gestureResult, mirrorX }) {
            if (!ctx) return;
            ctx.clearRect(0, 0, width, height);

            if (landmarks) {
                drawSkeleton(ctx, landmarks, width, height, mirrorX, "#38bdf8");
            }

            const palm = gestureResult?.palmCenter;
            const palmX = palm ? mirrorCoordX(palm.x, mirrorX).toFixed(2) : "--";
            const palmY = palm ? palm.y.toFixed(2) : "--";

            ctx.fillStyle = "#f8fafc";
            ctx.font = "13px system-ui, sans-serif";
            ctx.fillText(`Palm (X, Y): (${palmX}, ${palmY})`, 12, 24);
            ctx.fillStyle = "#f59e0b";
            ctx.fillText(SONAR_GATE_STATUS.LABEL, 12, 46);
            ctx.fillStyle = "#94a3b8";
            ctx.fillText(`Gesture: ${gestureResult?.label || "Neutral"} | ${gestureResult?.recognitionStatus || ""}`, 12, 68);
        }
    };
}

export class ModeManager {
    constructor(modes = null) {
        const list = modes || [
            createRobotPlaygroundMode(),
            createEchoAirCanvasMode(),
            createEchoForceFieldMode(),
            createEchoSpatialTargetsMode(),
            createEchoTelemetryMode()
        ];
        this.modes = new Map(list.map(m => [m.id, m]));
        this.activeModeId = list[0]?.id || MODE_IDS.ROBOT_PLAYGROUND;
    }

    listModes() {
        return Array.from(this.modes.values()).map(({ id, name, category, description, usesSonar }) => ({
            id,
            name,
            category,
            description,
            usesSonar
        }));
    }

    getActiveMode() {
        return this.modes.get(this.activeModeId) || null;
    }

    setMode(modeId) {
        if (!this.modes.has(modeId)) {
            return false;
        }
        this.activeModeId = modeId;
        return true;
    }

    resetActiveMode() {
        const mode = this.getActiveMode();
        if (mode && typeof mode.onReset === "function") {
            mode.onReset();
        }
    }

    update(frameCtx) {
        const mode = this.getActiveMode();
        if (mode && typeof mode.onFrame === "function") {
            mode.onFrame(frameCtx);
        }
        return mode;
    }
}
