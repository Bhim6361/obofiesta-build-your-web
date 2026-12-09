/**
 * RoboSense - Task 2: Robot Controller Module
 * Manages virtual robot state, safe movement bounds, emergency-stop priority,
 * happy animation state, and subscriber updates for Member 1's frontend.
 */

export const ROBOT_STATES = Object.freeze({
    STOPPED: "STOPPED",
    ACTIVE: "ACTIVE",
    EMERGENCY_STOP: "EMERGENCY_STOP",
    HAPPY: "HAPPY"
});

const DEFAULT_CONFIG = Object.freeze({
    initialPosition: 50,
    minPosition: 0,
    maxPosition: 100,
    stepSize: 10,
    happyDurationMs: 2000
});

function clampPosition(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export class RobotController {
    constructor(config = {}) {
        this.config = { ...DEFAULT_CONFIG, ...config };
        this._listeners = new Set();
        this._happyTimer = null;
        this.state = this._createInitialState();
    }

    _createInitialState() {
        return {
            state: ROBOT_STATES.STOPPED,
            isActive: false,
            emergencyStopped: false,
            position: this.config.initialPosition,
            minPosition: this.config.minPosition,
            maxPosition: this.config.maxPosition,
            stepSize: this.config.stepSize,
            facing: "center",
            currentAction: "Idle (Stopped)",
            isHappy: false,
            lastGesture: "NEUTRAL",
            lastCommandAccepted: true,
            lastUpdatedAt: Date.now()
        };
    }

    _clearHappyTimer() {
        if (this._happyTimer !== null) {
            clearTimeout(this._happyTimer);
            this._happyTimer = null;
        }
    }

    _emit() {
        const snapshot = this.getRobotState();
        for (const listener of this._listeners) {
            try {
                listener(snapshot);
            } catch (error) {
                console.error("RobotController listener error:", error);
            }
        }
        return snapshot;
    }

    getRobotState() {
        return { ...this.state };
    }

    subscribe(listener) {
        if (typeof listener !== "function") {
            return () => {};
        }
        this._listeners.add(listener);
        listener(this.getRobotState());
        return () => {
            this._listeners.delete(listener);
        };
    }

    reset() {
        this._clearHappyTimer();
        this.state = this._createInitialState();
        return this._emit();
    }

    /**
     * Updates robot state safely while preserving safety invariants.
     */
    updateRobotState(patch = {}) {
        const next = { ...this.state, ...patch };

        if (typeof next.position === "number" && Number.isFinite(next.position)) {
            next.position = clampPosition(
                next.position,
                this.config.minPosition,
                this.config.maxPosition
            );
        } else {
            next.position = this.state.position;
        }

        if (
            next.state === ROBOT_STATES.STOPPED ||
            next.state === ROBOT_STATES.EMERGENCY_STOP
        ) {
            next.isActive = false;
            next.isHappy = false;
            if (next.state === ROBOT_STATES.EMERGENCY_STOP) {
                next.emergencyStopped = true;
            }
        }

        next.lastUpdatedAt = Date.now();
        this.state = next;
        return this._emit();
    }

    /**
     * Activates the robot so movement and happy animations are permitted.
     */
    activateRobot() {
        this._clearHappyTimer();
        return this.updateRobotState({
            state: ROBOT_STATES.ACTIVE,
            isActive: true,
            emergencyStopped: false,
            isHappy: false,
            currentAction: "Robot Activated",
            lastCommandAccepted: true
        });
    }

    /**
     * Stops the robot immediately. With `{ emergency: true }`, sets EMERGENCY_STOP priority.
     */
    stopRobot(options = {}) {
        const isEmergency = Boolean(options?.emergency);
        this._clearHappyTimer();

        return this.updateRobotState({
            state: isEmergency ? ROBOT_STATES.EMERGENCY_STOP : ROBOT_STATES.STOPPED,
            isActive: false,
            emergencyStopped: isEmergency,
            isHappy: false,
            currentAction: isEmergency ? "Emergency Stop" : "Robot Stopped",
            lastCommandAccepted: true
        });
    }

    /**
     * Moves the robot left if active. Strictly blocked while stopped.
     */
    moveLeft(step = this.config.stepSize) {
        if (!this.state.isActive) {
            return this.updateRobotState({
                currentAction: this.state.emergencyStopped
                    ? "Blocked: Emergency Stop Active"
                    : "Blocked: Robot Stopped",
                lastCommandAccepted: false
            });
        }

        this._clearHappyTimer();
        const delta = Math.abs(typeof step === "number" && Number.isFinite(step) ? step : this.config.stepSize);
        const nextPosition = clampPosition(
            this.state.position - delta,
            this.config.minPosition,
            this.config.maxPosition
        );
        const atBoundary = nextPosition === this.config.minPosition && this.state.position === this.config.minPosition;

        return this.updateRobotState({
            state: ROBOT_STATES.ACTIVE,
            isHappy: false,
            position: nextPosition,
            facing: "left",
            currentAction: atBoundary ? "At Left Boundary" : "Moving Left",
            lastCommandAccepted: true
        });
    }

    /**
     * Moves the robot right if active. Strictly blocked while stopped.
     */
    moveRight(step = this.config.stepSize) {
        if (!this.state.isActive) {
            return this.updateRobotState({
                currentAction: this.state.emergencyStopped
                    ? "Blocked: Emergency Stop Active"
                    : "Blocked: Robot Stopped",
                lastCommandAccepted: false
            });
        }

        this._clearHappyTimer();
        const delta = Math.abs(typeof step === "number" && Number.isFinite(step) ? step : this.config.stepSize);
        const nextPosition = clampPosition(
            this.state.position + delta,
            this.config.minPosition,
            this.config.maxPosition
        );
        const atBoundary = nextPosition === this.config.maxPosition && this.state.position === this.config.maxPosition;

        return this.updateRobotState({
            state: ROBOT_STATES.ACTIVE,
            isHappy: false,
            position: nextPosition,
            facing: "right",
            currentAction: atBoundary ? "At Right Boundary" : "Moving Right",
            lastCommandAccepted: true
        });
    }

    /**
     * Triggers the happy robot animation if active. Blocked while stopped.
     */
    showHappy(durationMs = this.config.happyDurationMs) {
        if (!this.state.isActive) {
            return this.updateRobotState({
                currentAction: this.state.emergencyStopped
                    ? "Blocked: Emergency Stop Active"
                    : "Blocked: Robot Stopped",
                lastCommandAccepted: false
            });
        }

        this._clearHappyTimer();
        const snapshot = this.updateRobotState({
            state: ROBOT_STATES.HAPPY,
            isHappy: true,
            currentAction: "Happy Robot Animation",
            lastCommandAccepted: true
        });

        if (typeof durationMs === "number" && durationMs > 0) {
            this._happyTimer = setTimeout(() => {
                this._happyTimer = null;
                if (this.state.isActive && this.state.state === ROBOT_STATES.HAPPY) {
                    this.updateRobotState({
                        state: ROBOT_STATES.ACTIVE,
                        isHappy: false,
                        currentAction: "Ready"
                    });
                }
            }, durationMs);
            if (typeof this._happyTimer.unref === "function") {
                this._happyTimer.unref();
            }
        }

        return snapshot;
    }

    /**
     * Dispatches a gestureDetection result to the appropriate robot controller method.
     * Enforces Emergency Stop priority regardless of shouldTrigger cooldowns on transitions.
     */
    applyGestureResult(gestureResult) {
        if (!gestureResult || typeof gestureResult !== "object") {
            return this.getRobotState();
        }

        const { gesture, command, shouldTrigger } = gestureResult;

        // Always record the latest recognized gesture label without disrupting stopped state
        if (gesture && gesture !== this.state.lastGesture) {
            this.state = {
                ...this.state,
                lastGesture: gesture,
                lastUpdatedAt: Date.now()
            };
        }

        // Emergency stop priority: OPEN_PALM stops the robot immediately whenever triggered
        // or if the robot is still marked active while an OPEN_PALM is observed.
        if (command === "EMERGENCY_STOP" && (shouldTrigger || this.state.isActive)) {
            return this.stopRobot({ emergency: true });
        }

        if (!shouldTrigger) {
            return this._emit();
        }

        switch (command) {
            case "ACTIVATE":
                return this.activateRobot();
            case "MOVE_LEFT":
                return this.moveLeft();
            case "MOVE_RIGHT":
                return this.moveRight();
            case "HAPPY":
                return this.showHappy();
            case "NONE":
            default:
                return this._emit();
        }
    }
}

export const defaultRobotController = new RobotController();

export function activateRobot() {
    return defaultRobotController.activateRobot();
}

export function stopRobot(options) {
    return defaultRobotController.stopRobot(options);
}

export function moveLeft(step) {
    return defaultRobotController.moveLeft(step);
}

export function moveRight(step) {
    return defaultRobotController.moveRight(step);
}

export function showHappy(durationMs) {
    return defaultRobotController.showHappy(durationMs);
}

export function updateRobotState(patch) {
    return defaultRobotController.updateRobotState(patch);
}

export function getRobotState() {
    return defaultRobotController.getRobotState();
}

export function resetRobot() {
    return defaultRobotController.reset();
}

export function subscribeRobotState(listener) {
    return defaultRobotController.subscribe(listener);
}

export function applyGestureResult(gestureResult) {
    return defaultRobotController.applyGestureResult(gestureResult);
}
