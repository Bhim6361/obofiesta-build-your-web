// RoboSense – Dashboard, Camera & Gesture Integration Bridge
// Connects existing camera/gesture UI with the modular RoboSenseRobot controller.

const webcamVideo = document.getElementById("webcamVideo");
const overlayCanvas = document.getElementById("overlayCanvas");
const webcamStage = document.getElementById("webcamStage");
const liveTag = document.getElementById("liveTag");
const placeholderTitle = document.getElementById("placeholderTitle");
const placeholderDesc = document.getElementById("placeholderDesc");

const startCameraBtn = document.getElementById("startCameraBtn");
const stopCameraBtn = document.getElementById("stopCameraBtn");
const resetRobotBtn = document.getElementById("resetRobotBtn");

const navStatusDot = document.getElementById("navStatusDot");
const navCameraText = document.getElementById("navCameraText");
const panelStatusDot = document.getElementById("panelStatusDot");
const cameraStatusText = document.getElementById("cameraStatusText");

const detectedGestureText = document.getElementById("detectedGestureText");
const robotCommandBadge = document.getElementById("robotCommandBadge");
const commandLog = document.getElementById("commandLog");

const dirIndicators = {
  forward: document.getElementById("dirForward"),
  backward: document.getElementById("dirBackward"),
  left: document.getElementById("dirLeft"),
  right: document.getElementById("dirRight"),
  stop: document.getElementById("dirStop"),
};

const gestureCards = document.querySelectorAll(".gesture-card");

let activeStream = null;
let currentGesture = null;

const GESTURE_MAP = {
  "open palm": { label: "Open Palm", command: "STOP", direction: "stop" },
  "thumbs up": { label: "Thumbs Up", command: "MOVE FORWARD", direction: "forward" },
  "hand left": { label: "Hand Left", command: "TURN LEFT", direction: "left" },
  "hand right": { label: "Hand Right", command: "TURN RIGHT", direction: "right" },
  "closed fist": { label: "Closed Fist", command: "MOVE BACKWARD", direction: "backward" },
};

function updateCameraStatus(state, label) {
  [navStatusDot, panelStatusDot].forEach((dot) => {
    if (!dot) return;
    dot.classList.remove("active", "connecting", "error");
    if (state !== "offline") {
      dot.classList.add(state);
    }
  });

  if (cameraStatusText) cameraStatusText.textContent = label;
  if (navCameraText) navCameraText.textContent = `Camera ${label}`;
}

function appendLog(message) {
  if (!commandLog) return;
  const time = new Date().toTimeString().slice(0, 8);
  const entry = document.createElement("li");
  entry.className = "log-entry";

  const timeSpan = document.createElement("span");
  timeSpan.className = "log-time";
  timeSpan.textContent = time;

  const msgSpan = document.createElement("span");
  msgSpan.className = "log-msg";
  msgSpan.textContent = message;

  entry.append(timeSpan, msgSpan);
  commandLog.prepend(entry);

  while (commandLog.children.length > 8) {
    commandLog.removeChild(commandLog.lastElementChild);
  }
}

function clearActiveIndicators() {
  Object.values(dirIndicators).forEach((el) => el && el.classList.remove("active"));
  gestureCards.forEach((card) => card.classList.remove("active"));
}

function dispatchToVirtualRobot(direction) {
  if (!window.RoboSenseRobot) return;
  if (direction === "stop") window.RoboSenseRobot.stop();
  else if (direction === "forward") {
    window.RoboSenseRobot.activate();
    window.RoboSenseRobot.moveUp();
  } else if (direction === "backward") {
    window.RoboSenseRobot.activate();
    window.RoboSenseRobot.moveDown();
  } else if (direction === "left") {
    window.RoboSenseRobot.moveLeft();
  } else if (direction === "right") {
    window.RoboSenseRobot.moveRight();
  }
}

/**
 * Public handler ready for Team Member 3 gesture recognition integration.
 */
function handleDetectedGesture(gesture) {
  if (!gesture || typeof gesture !== "string") {
    currentGesture = null;
    if (detectedGestureText) detectedGestureText.textContent = "None";
    if (robotCommandBadge) robotCommandBadge.textContent = "IDLE";
    clearActiveIndicators();
    return;
  }

  const normalized = gesture.trim().toLowerCase().replace(/[_-]+/g, " ");
  const mapped = GESTURE_MAP[normalized];

  if (!mapped) {
    if (detectedGestureText) detectedGestureText.textContent = gesture.trim();
    if (robotCommandBadge) robotCommandBadge.textContent = "UNKNOWN";
    clearActiveIndicators();
    appendLog(`Unrecognized gesture: ${gesture.trim()}`);
    return;
  }

  currentGesture = mapped.label;
  if (detectedGestureText) detectedGestureText.textContent = mapped.label;
  if (robotCommandBadge) robotCommandBadge.textContent = mapped.command;

  clearActiveIndicators();
  const dirEl = dirIndicators[mapped.direction];
  if (dirEl) dirEl.classList.add("active");

  gestureCards.forEach((card) => {
    if (card.dataset.gesture === mapped.label) {
      card.classList.add("active");
    }
  });

  dispatchToVirtualRobot(mapped.direction);
  appendLog(`${mapped.label} -> ${mapped.command}`);
}

window.handleDetectedGesture = handleDetectedGesture;

async function startCamera() {
  if (activeStream) return;

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    updateCameraStatus("error", "Unsupported");
    placeholderTitle.textContent = "Camera API Unavailable";
    placeholderDesc.textContent =
      "Your browser does not support navigator.mediaDevices.getUserMedia or requires a secure HTTPS/localhost context.";
    appendLog("Camera start failed: Browser Camera API unavailable.");
    return;
  }

  updateCameraStatus("connecting", "Starting...");
  startCameraBtn.disabled = true;

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });

    activeStream = stream;
    webcamVideo.srcObject = stream;
    await webcamVideo.play();

    overlayCanvas.width = webcamVideo.videoWidth || 1280;
    overlayCanvas.height = webcamVideo.videoHeight || 720;

    webcamStage.classList.add("is-active");
    liveTag.hidden = false;
    stopCameraBtn.disabled = false;
    updateCameraStatus("active", "Active");
    appendLog("Webcam stream started locally.");
  } catch (err) {
    activeStream = null;
    startCameraBtn.disabled = false;
    stopCameraBtn.disabled = true;
    webcamStage.classList.remove("is-active");
    liveTag.hidden = true;

    const isDenied = err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
    updateCameraStatus("error", isDenied ? "Denied" : "Error");
    placeholderTitle.textContent = isDenied ? "Camera Permission Denied" : "Unable to Access Camera";
    placeholderDesc.textContent =
      err && err.message
        ? err.message
        : "Please allow camera access in your browser settings and try again.";
    appendLog(`Camera error: ${err && err.name ? err.name : "Access failed"}`);
  }
}

function stopCamera() {
  if (activeStream) {
    activeStream.getTracks().forEach((track) => track.stop());
    activeStream = null;
  }

  webcamVideo.srcObject = null;
  const ctx = overlayCanvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
  }

  webcamStage.classList.remove("is-active");
  liveTag.hidden = true;
  startCameraBtn.disabled = false;
  stopCameraBtn.disabled = true;
  placeholderTitle.textContent = "Camera Feed Offline";
  placeholderDesc.innerHTML =
    "Click <strong>Start Camera</strong> to enable local camera preview. Video stays on your device and is never uploaded, recorded, or stored.";

  updateCameraStatus("offline", "Offline");
  appendLog("Webcam stream stopped.");
}

function resetRobot() {
  handleDetectedGesture(null);
  if (dirIndicators.stop) dirIndicators.stop.classList.add("active");
  if (robotCommandBadge) robotCommandBadge.textContent = "RESET / IDLE";
  if (window.RoboSenseRobot) window.RoboSenseRobot.reset();
}

window.resetRobot = resetRobot;

startCameraBtn.addEventListener("click", startCamera);
stopCameraBtn.addEventListener("click", stopCamera);
resetRobotBtn.addEventListener("click", resetRobot);

gestureCards.forEach((card) => {
  card.addEventListener("click", () => {
    handleDetectedGesture(card.dataset.gesture);
  });
});

window.addEventListener("beforeunload", () => {
  if (activeStream) {
    activeStream.getTracks().forEach((track) => track.stop());
  }
});

// Initialize modular Virtual Robot & Playground
if (window.RoboSenseRobot) {
  window.RoboSenseRobot.init({ onLog: appendLog });
}
