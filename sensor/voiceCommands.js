/**
 * English voice recognition for RoboSense.
 * Uses the browser Web Speech API; audio is handled by the browser's speech service.
 * Recognition requires microphone permission and a supported browser (typically Chrome).
 */
export class VoiceCommandController {
  constructor({ onTranscript = () => {}, onCommand = () => {}, onStatus = () => {}, language = "en-US" } = {}) {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) throw new Error("Speech recognition is not supported in this browser. Please use a recent version of Google Chrome.");
    this.recognition = new Recognition();
    this.recognition.lang = language;
    this.recognition.continuous = true;
    this.recognition.interimResults = true;
    this.recognition.maxAlternatives = 3;
    this.onTranscript = onTranscript;
    this.onCommand = onCommand;
    this.onStatus = onStatus;
    this.listening = false;
    this.recognition.onstart = () => this.onStatus({ status: "listening" });
    this.recognition.onerror = event => {
      const messages = {
        "not-allowed": "Microphone permission was denied. Allow microphone access in browser settings.",
        "no-speech": "No speech was heard. Please speak clearly and try again.",
        "audio-capture": "No working microphone was found.",
        "network": "Speech recognition network error. Check your internet connection."
      };
      this.onStatus({ status: "error", error: messages[event.error] || event.error });
    };
    this.recognition.onresult = event => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript.trim();
        this.onTranscript({ transcript, isFinal: event.results[i].isFinal });
        if (event.results[i].isFinal && transcript) {
          const command = this.#matchCommand(transcript);
          this.onCommand({ transcript, command });
        }
      }
    };
    this.recognition.onend = () => {
      if (this.listening) {
        try { this.recognition.start(); }
        catch { this.onStatus({ status: "error", error: "Could not restart voice recognition. Press Start Microphone again." }); }
      } else {
        this.onStatus({ status: "stopped" });
      }
    };
  }

  start() {
    if (this.listening) return;
    this.listening = true;
    try { this.recognition.start(); }
    catch (error) {
      this.listening = false;
      throw error;
    }
  }

  stop() {
    this.listening = false;
    this.recognition.stop();
  }

  #matchCommand(text) {
    const value = text.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
    const rules = [
      { command: "stop", patterns: [/\b(stop|halt|freeze|emergency stop)\b/] },
      { command: "forward", patterns: [/\b(move|go|drive|come) forward\b/, /\b(go ahead|move ahead)\b/] },
      { command: "backward", patterns: [/\b(move|go|drive) backward\b/, /\b(move|go) back\b/, /\breverse\b/] },
      { command: "left", patterns: [/\b(turn|move|go) left\b/] },
      { command: "right", patterns: [/\b(turn|move|go) right\b/] },
      { command: "start-camera", patterns: [/\b(start|open|turn on) (the )?camera\b/] },
      { command: "stop-camera", patterns: [/\b(stop|close|turn off) (the )?camera\b/] },
      { command: "start-game", patterns: [/\b(start|begin|play) (the )?game\b/] },
      { command: "pause-game", patterns: [/\b(pause|hold) (the )?game\b/] },
      { command: "reset-game", patterns: [/\b(reset|restart) (the )?game\b/] }
    ];
    for (const rule of rules) if (rule.patterns.some(pattern => pattern.test(value))) return rule.command;
    return "unrecognised";
  }
}
