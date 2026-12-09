let cameraStream = null;
let isStarting = false;
let requestCounter = 0;

function getCameraElements(doc = typeof document !== "undefined" ? document : null) {
    if (!doc || typeof doc.getElementById !== "function") {
        return { video: null, status: null, startBtn: null, stopBtn: null };
    }
    return {
        video: doc.getElementById("cameraPreview"),
        status: doc.getElementById("cameraStatus"),
        startBtn: doc.getElementById("startCamera"),
        stopBtn: doc.getElementById("stopCamera")
    };
}

function setStatus(statusEl, message) {
    if (statusEl) {
        statusEl.textContent = message;
    }
}

function syncButtonStates({ startBtn, stopBtn }, { active, starting }) {
    if (startBtn) {
        startBtn.disabled = Boolean(active || starting);
    }
    if (stopBtn) {
        stopBtn.disabled = !active && !starting;
    }
}

function releaseStream(stream) {
    if (!stream) return;
    const tracks = typeof stream.getTracks === "function" ? stream.getTracks() : [];
    for (const track of tracks) {
        try {
            track.onended = null;
            track.stop();
        } catch (err) {
            console.warn("Error stopping media track:", err);
        }
    }
}

export function getCameraErrorMessage(error) {
    const name = error?.name || "";

    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        return "Camera permission denied. Please allow camera access and try again.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        return "No camera found. Please connect a webcam and try again.";
    }
    if (name === "NotReadableError" || name === "TrackStartError") {
        return "Camera unavailable. It may be in use by another application.";
    }
    if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
        return "Camera does not support the requested video settings.";
    }
    if (name === "SecurityError") {
        return "Camera access blocked. Please open RoboSense over localhost or HTTPS.";
    }

    return error?.message || "Camera unavailable.";
}

export function getCameraStream() {
    return cameraStream;
}

export function isCameraActive() {
    return Boolean(
        cameraStream &&
        typeof cameraStream.getTracks === "function" &&
        cameraStream.getTracks().some(track => track.readyState !== "ended")
    );
}

/**
 * Requests webcam access only when invoked (Start Camera click) and attaches
 * the live stream to #cameraPreview.
 */
export async function startCamera() {
    const elements = getCameraElements();
    const { video, status } = elements;

    if (isStarting || isCameraActive()) {
        return cameraStream;
    }

    const requestId = ++requestCounter;
    isStarting = true;
    syncButtonStates(elements, { active: false, starting: true });
    setStatus(status, "Requesting camera permission...");

    let acquiredStream = null;

    try {
        const mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : null;
        if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
            throw new Error("Camera API unavailable. Use localhost or HTTPS.");
        }

        if (!video) {
            throw new Error("Camera preview element (#cameraPreview) not found.");
        }

        try {
            acquiredStream = await mediaDevices.getUserMedia({
                video: {
                    facingMode: "user",
                    width: { ideal: 640 },
                    height: { ideal: 480 }
                },
                audio: false
            });
        } catch (constraintError) {
            if (
                constraintError?.name === "OverconstrainedError" ||
                constraintError?.name === "ConstraintNotSatisfiedError"
            ) {
                acquiredStream = await mediaDevices.getUserMedia({
                    video: true,
                    audio: false
                });
            } else {
                throw constraintError;
            }
        }

        // If Stop Camera was clicked while awaiting permission, release immediately
        if (requestId !== requestCounter) {
            releaseStream(acquiredStream);
            return null;
        }

        cameraStream = acquiredStream;

        if (typeof cameraStream.getVideoTracks === "function") {
            for (const track of cameraStream.getVideoTracks()) {
                track.onended = () => {
                    if (cameraStream === acquiredStream) {
                        stopCamera("Camera disconnected");
                    }
                };
            }
        }

        video.srcObject = cameraStream;
        if (typeof video.play === "function") {
            await video.play();
        }

        if (requestId !== requestCounter) {
            stopCamera();
            return null;
        }

        isStarting = false;
        syncButtonStates(elements, { active: true, starting: false });
        setStatus(status, "Camera ON");
        console.log("Camera started successfully");
        return cameraStream;
    } catch (error) {
        releaseStream(acquiredStream);
        cameraStream = null;
        isStarting = false;

        if (video) {
            video.srcObject = null;
        }

        syncButtonStates(elements, { active: false, starting: false });
        const message = getCameraErrorMessage(error);
        setStatus(status, message);
        console.error("Camera error:", error);
        return null;
    }
}

/**
 * Immediately stops all active camera tracks, detaches the preview, and resets status.
 */
export function stopCamera(statusMessage = "Camera OFF") {
    requestCounter += 1;
    isStarting = false;

    releaseStream(cameraStream);
    cameraStream = null;

    const elements = getCameraElements();
    const { video, status } = elements;

    if (video) {
        if (typeof video.pause === "function") {
            try {
                video.pause();
            } catch {
                // Ignore pause errors when stream is already detached
            }
        }
        video.srcObject = null;
    }

    syncButtonStates(elements, { active: false, starting: false });
    setStatus(status, typeof statusMessage === "string" ? statusMessage : "Camera OFF");
    console.log("Camera stopped");
}

// Initialize button states cleanly without requesting camera permission on load
if (typeof document !== "undefined") {
    const syncInitialUI = () => {
        const elements = getCameraElements();
        syncButtonStates(elements, { active: isCameraActive(), starting: isStarting });
    };

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", syncInitialUI);
    } else {
        syncInitialUI();
    }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", () => {
        if (cameraStream) {
            stopCamera();
        }
    });
}
