/**
 * RoboSense MediaPipe Tasks Vision hand tracking.
 * All inference and drawing happen locally in this browser.
 * No camera frames or landmark readings are transmitted or saved.
 */
const VISION_MODULE_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

export class HandTracker {
  constructor({
    video,
    canvas,
    onHandResults = () => {},
    onStatus = () => {},
    maxHands = 2,
    movementThreshold = 0.012
  } = {}) {
    if (!video || !canvas) throw new TypeError("HandTracker requires video and canvas elements.");
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    if (!this.ctx) throw new Error("2D canvas context is unavailable.");
    this.onHandResults = onHandResults;
    this.onStatus = onStatus;
    this.maxHands = maxHands;
    this.movementThreshold = movementThreshold;
    this.landmarker = null;
    this.drawingUtils = null;
    this.vision = null;
    this.rafId = null;
    this.running = false;
    this.lastVideoTime = -1;
    this.previousCenters = new Map();
  }

  async initialise() {
    if (this.landmarker) return;
    this.onStatus({ status: "loading-model" });
    try {
      const vision = await import(VISION_MODULE_URL);
      const files = await vision.FilesetResolver.forVisionTasks(WASM_URL);
      const options = {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: this.maxHands,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5
      };
      try {
        this.landmarker = await vision.HandLandmarker.createFromOptions(files, options);
      } catch {
        // CPU fallback for browsers/devices without a supported GPU delegate.
        options.baseOptions.delegate = "CPU";
        this.landmarker = await vision.HandLandmarker.createFromOptions(files, options);
      }
      this.vision = vision;
      this.drawingUtils = new vision.DrawingUtils(this.ctx);
      this.onStatus({ status: "model-ready" });
    } catch (cause) {
      const error = new Error("Unable to load the MediaPipe Hand Landmarker model: " + (cause?.message || cause));
      error.code = "MODEL_LOAD_FAILED";
      this.onStatus({ status: "error", error });
      throw error;
    }
  }

  async start() {
    if (this.running) return;
    if (!this.video.srcObject || this.video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      throw new Error("Start the camera and wait for the video preview before starting hand tracking.");
    }
    await this.initialise();
    this.running = true;
    this.lastVideoTime = -1;
    this.onStatus({ status: "tracking" });
    this.#processFrame();
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.previousCenters.clear();
    this.#clearCanvas();
    this.onStatus({ status: "stopped" });
  }

  close() {
    this.stop();
    this.landmarker?.close();
    this.landmarker = null;
    this.drawingUtils = null;
  }

  #processFrame = () => {
    if (!this.running) return;
    if (this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        this.video.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.video.currentTime;
      const timestamp = performance.now();
      try {
        const result = this.landmarker.detectForVideo(this.video, timestamp);
        this.#draw(result);
        const hands = (result.landmarks || []).map((landmarks, index) => {
          const center = this.#getCenter(landmarks);
          const handedness = result.handedness?.[index]?.[0]?.categoryName || "Unknown";
          const key = handedness + "-" + index;
          const previous = this.previousCenters.get(key);
          const dx = previous ? center.x - previous.x : 0;
          const dy = previous ? center.y - previous.y : 0;
          let horizontalMovement = "stationary";
          if (dx > this.movementThreshold) horizontalMovement = "right";
          else if (dx < -this.movementThreshold) horizontalMovement = "left";
          this.previousCenters.set(key, center);

          return {
            handedness,
            landmarks: landmarks.map(({ x, y, z }) => ({ x, y, z })),
            center,
            movement: { dx, dy, horizontal: horizontalMovement }
          };
        });
        // Keep only currently visible hand tracks.
        if (hands.length === 0) this.previousCenters.clear();
        else {
          const activeKeys = new Set(hands.map((h, i) => h.handedness + "-" + i));
          for (const key of this.previousCenters.keys()) {
            if (!activeKeys.has(key)) this.previousCenters.delete(key);
          }
        }
        this.onHandResults({
          handCount: hands.length,
          hands,
          timestamp,
          status: hands.length ? "hand-detected" : "no-hand"
        });
        this.onStatus({ status: hands.length ? "hand-detected" : "no-hand", handCount: hands.length });
      } catch (error) {
        this.onStatus({ status: "error", error });
      }
    }
    this.rafId = requestAnimationFrame(this.#processFrame);
  };

  #getCenter(landmarks) {
    const points = landmarks.slice(0, 21);
    const total = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
    return { x: total.x / points.length, y: total.y / points.length };
  }

  #draw(result) {
    const width = this.video.videoWidth;
    const height = this.video.videoHeight;
    if (!width || !height) return;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.#clearCanvas();
    (result.landmarks || []).forEach(landmarks => {
      this.drawingUtils.drawConnectors(landmarks, this.vision.HandLandmarker.HAND_CONNECTIONS, {
        color: "#00E5FF", lineWidth: 3
      });
      this.drawingUtils.drawLandmarks(landmarks, {
        color: "#FF2D95", lineWidth: 1, radius: 4
      });
    });
  }

  #clearCanvas() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
