// RoboSense – Dashboard, Camera & Gesture Integration Bridge
import { VoiceCommandController } from "./sensor/voiceCommands.js";
import { CameraController } from "./sensor/camera.js";
import { HandTracker } from "./sensor/handTracking.js";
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

let cameraController;
let handTracker;
let lastHandCount = -1;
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
  if (cameraController?.isRunning) return;

  updateCameraStatus("connecting", "Starting...");
  startCameraBtn.disabled = true;

  try {
    cameraController = new CameraController({
      video: webcamVideo,
      onStatus: ({ status, error }) => {
        if (status === "requesting-permission") updateCameraStatus("connecting", "Requesting permission...");
        if (status === "running") updateCameraStatus("active", "Active");
        if (status === "error") {
          updateCameraStatus("error", "Error");
          appendLog(error?.message || "Camera error.");
        }
        if (status === "stopped") updateCameraStatus("offline", "Offline");
      }
    });

    await cameraController.startCamera();
    overlayCanvas.width = webcamVideo.videoWidth || 1280;
    overlayCanvas.height = webcamVideo.videoHeight || 720;
    webcamStage.classList.add("is-active");
    liveTag.hidden = false;
    stopCameraBtn.disabled = false;
    appendLog("Webcam stream started locally.");

    handTracker = new HandTracker({
      video: webcamVideo,
      canvas: overlayCanvas,
      maxHands: 2,
      onHandResults: ({ handCount }) => {
        // This module reports landmarks only; gesture recognition and robot commands
        // remain the responsibility of the other team members.
        if (handCount !== lastHandCount) {
          lastHandCount = handCount;
          appendLog(handCount === 0
            ? "No hand detected."
            : handCount === 1
              ? "One hand detected (21 landmarks)."
              : "Two hands detected (21 landmarks per hand).");
        }
      },
      onStatus: ({ status, error }) => {
        if (status === "error") appendLog(error?.message || "Hand tracking error.");
      }
    });
    await handTracker.start();
    appendLog("Hand landmark tracking started.");
  } catch (err) {
    startCameraBtn.disabled = false;
    stopCameraBtn.disabled = true;
    if (handTracker) handTracker.stop();
    if (cameraController) cameraController.stopCamera();
    webcamStage.classList.remove("is-active");
    liveTag.hidden = true;
    const denied = err?.name === "NotAllowedError" || err?.code === "NotAllowedError";
    updateCameraStatus("error", denied ? "Denied" : "Error");
    placeholderTitle.textContent = denied ? "Camera Permission Denied" : "Unable to Start Camera";
    placeholderDesc.textContent = err?.message || "Please allow camera access and try again.";
    appendLog(`Camera/hand tracking error: ${err?.message || "Unknown error"}`);
  }
}

function stopCamera() {
  handTracker?.stop();
  handTracker = null;
  cameraController?.stopCamera();
  cameraController = null;
  lastHandCount = -1;

  const ctx = overlayCanvas.getContext("2d");
  if (ctx) ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

  webcamStage.classList.remove("is-active");
  liveTag.hidden = true;
  startCameraBtn.disabled = false;
  stopCameraBtn.disabled = true;
  placeholderTitle.textContent = "Camera Feed Offline";
  placeholderDesc.textContent =
    "Click Start Camera to enable local camera preview. Video stays on your device and is never uploaded, recorded, or stored.";
  updateCameraStatus("offline", "Offline");
  appendLog("Webcam and hand tracking stopped.");
}


const startMicBtn = document.getElementById("startMicBtn");
const stopMicBtn = document.getElementById("stopMicBtn");
const micStatusText = document.getElementById("micStatusText");
const voiceTranscript = document.getElementById("voiceTranscript");
const voiceCommandText = document.getElementById("voiceCommandText");
let voiceController;

function runVoiceCommand(command) {
  const gameStart = document.getElementById("startGameBtn");
  const gamePause = document.getElementById("pauseGameBtn");
  const gameReset = document.getElementById("resetGameBtn");
  const actions = {
    forward: () => { dispatchToVirtualRobot("forward"); setVoiceDirection("forward", "MOVE FORWARD"); },
    backward: () => { dispatchToVirtualRobot("backward"); setVoiceDirection("backward", "MOVE BACKWARD"); },
    left: () => { dispatchToVirtualRobot("left"); setVoiceDirection("left", "TURN LEFT"); },
    right: () => { dispatchToVirtualRobot("right"); setVoiceDirection("right", "TURN RIGHT"); },
    stop: () => { dispatchToVirtualRobot("stop"); setVoiceDirection("stop", "STOP"); },
    "start-camera": () => startCameraBtn.click(),
    "stop-camera": () => stopCameraBtn.click(),
    "start-game": () => gameStart?.click(),
    "pause-game": () => gamePause?.click(),
    "reset-game": () => gameReset?.click()
  };
  if (actions[command]) {
    actions[command]();
    voiceCommandText.textContent = command.toUpperCase();
    appendLog("Voice command: " + command.toUpperCase());
  } else {
    voiceCommandText.textContent = "Speech heard; no matching command";
    appendLog("Voice heard (not mapped): " + (voiceTranscript.textContent || ""));
  }
}

function setVoiceDirection(direction, label) {
  if (robotCommandBadge) robotCommandBadge.textContent = label;
  clearActiveIndicators();
  dirIndicators[direction]?.classList.add("active");
}

function startMicrophone() {
  try {
    if (!voiceController) {
      voiceController = new VoiceCommandController({
        language: "en-US",
        onTranscript: ({ transcript, isFinal }) => {
          voiceTranscript.textContent = transcript;
          if (!isFinal) voiceCommandText.textContent = "Listening...";
        },
        onCommand: ({ command, transcript }) => {
          voiceTranscript.textContent = transcript;
          runVoiceCommand(command);
        },
        onStatus: ({ status, error }) => {
          micStatusText.textContent = status === "listening" ? "Listening..." :
            status === "error" ? "Microphone Error" :
            status === "stopped" ? "Microphone Offline" : status;
          if (error) appendLog("Microphone: " + error);
        }
      });
    }
    voiceController.start();
    startMicBtn.disabled = true;
    stopMicBtn.disabled = false;
  } catch (error) {
    micStatusText.textContent = "Not available";
    appendLog(error.message);
  }
}

function stopMicrophone() {
  voiceController?.stop();
  startMicBtn.disabled = false;
  stopMicBtn.disabled = true;
  micStatusText.textContent = "Microphone Offline";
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
startMicBtn.addEventListener("click", startMicrophone);
stopMicBtn.addEventListener("click", stopMicrophone);

gestureCards.forEach((card) => {
  card.addEventListener("click", () => {
    handleDetectedGesture(card.dataset.gesture);
  });
});

window.addEventListener("beforeunload", () => {
  handTracker?.close();
  cameraController?.stopCamera();
});

// Initialize modular Virtual Robot & Playground
if (window.RoboSenseRobot) {
  window.RoboSenseRobot.init({ onLog: appendLog });
}
