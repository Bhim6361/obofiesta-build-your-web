/**
 * RoboSense camera module.
 * Camera permission is requested only when startCamera() is called.
 * No frames are uploaded, recorded, or persisted.
 */
export class CameraController {
  constructor({ video, onStatus = () => {}, constraints = {} } = {}) {
    if (!video) throw new TypeError("CameraController requires a video element.");
    this.video = video;
    this.onStatus = onStatus;
    this.constraints = {
      audio: false,
      video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, ...constraints.video },
      ...constraints
    };
    this.stream = null;
    this.starting = null;
  }

  async startCamera() {
    if (this.stream?.active) return this.stream;
    if (this.starting) return this.starting;

    if (!navigator.mediaDevices?.getUserMedia) {
      const error = new Error("Camera access requires HTTPS (or localhost) and a supported browser.");
      error.code = "CAMERA_UNSUPPORTED";
      this.onStatus({ status: "error", error });
      throw error;
    }

    this.onStatus({ status: "requesting-permission" });
    this.starting = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(this.constraints);
        // If start/stop raced, do not leave the newly acquired stream running.
        if (this.starting === null) {
          stream.getTracks().forEach(track => track.stop());
          return null;
        }
        this.stream = stream;
        this.video.srcObject = stream;
        this.video.playsInline = true;
        await this.video.play();
        this.onStatus({ status: "running" });
        return stream;
      } catch (cause) {
        this.stream?.getTracks().forEach(track => track.stop());
        this.stream = null;
        this.video.srcObject = null;
        const error = this.#normaliseError(cause);
        this.onStatus({ status: "error", error });
        throw error;
      } finally {
        this.starting = null;
      }
    })();
    return this.starting;
  }

  stopCamera() {
    // Invalidate a pending permission request; startCamera will stop its stream if it resolves.
    this.starting = null;
    if (this.stream) {
      this.stream.getTracks().forEach(track => track.stop());
      this.stream = null;
    }
    this.video.pause?.();
    this.video.srcObject = null;
    this.onStatus({ status: "stopped" });
  }

  get isRunning() {
    return Boolean(this.stream?.active);
  }

  #normaliseError(cause) {
    const error = new Error(
      cause?.name === "NotAllowedError" || cause?.name === "SecurityError"
        ? "Camera permission was denied. Allow camera access in your browser settings."
        : cause?.name === "NotFoundError" || cause?.name === "DevicesNotFoundError"
          ? "No camera was found on this device."
          : cause?.name === "NotReadableError" || cause?.name === "TrackStartError"
            ? "The camera is unavailable or is being used by another application."
            : cause?.message || "Unable to start the camera."
    );
    error.name = cause?.name || "CameraError";
    error.code = cause?.name || "CAMERA_ERROR";
    return error;
  }
}
