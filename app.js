const $ = (id) => document.getElementById(id);
const video = $("video");
const FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf"];
const seen = new Set(); // codes already listed

let stream = null;
let session = 0; // changes on every start/stop, so old async work is ignored

function setStatus(message, isError = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", isError);
}

function setRunning(running) {
  $("startBtn").disabled = running;
  $("stopBtn").disabled = !running;
}

// A UPC-A code can be read as EAN-13 with a leading 0. Store one form only.
function normalize(code) {
  return /^0\d{12}$/.test(code) ? code.slice(1) : code;
}

function addCode(raw, source) {
  const code = normalize(raw.trim());
  if (!code) return;

  if (seen.has(code)) {
    // The camera sees the same code many times a second, so only update if needed.
    const message = `Already in the list: ${code}`;
    if ($("status").textContent !== message) setStatus(message);
    return;
  }

  seen.add(code);
  $("latest").textContent = code;
  const item = document.createElement("li");
  item.textContent = `${code} (${source})`;
  $("list").prepend(item);
  $("count").textContent = seen.size;
  setStatus(`Added: ${code}`);
  if (source !== "typed") navigator.vibrate?.(100);
}

function cameraErrorMessage(error) {
  switch (error.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Camera permission was denied. Allow the camera in your browser's site settings, then reload.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "No usable camera was found. You can type the barcode below.";
    case "NotReadableError":
    case "AbortError":
      return "The camera is busy. Close other apps or tabs using it, then try again.";
    default:
      return `Could not start the camera (${error.name}: ${error.message}).`;
  }
}

async function startScanner() {
  if (!window.isSecureContext) {
    return setStatus("The camera needs HTTPS (or localhost). Open this page over https://.", true);
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.WebAssembly) {
    return setStatus("This browser is not supported. Use a current Safari or Chrome.", true);
  }
  if (!window.BarcodeDetectionAPI) {
    return setStatus("The scanning library did not load. Check your internet and reload.", true);
  }

  const mySession = ++session;
  setRunning(true);
  setStatus("Starting camera…");

  let newStream;
  try {
    newStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
  } catch (error) {
    if (mySession === session) stopScanner(cameraErrorMessage(error), true);
    return;
  }

  // Stop was pressed while the permission prompt was open.
  if (mySession !== session) {
    newStream.getTracks().forEach((track) => track.stop());
    return;
  }

  stream = newStream;
  const [track] = stream.getVideoTracks();
  track.addEventListener("ended", () => {
    if (mySession === session) stopScanner("The camera disconnected.", true);
  });
  // Continuous autofocus where supported; ignored elsewhere.
  track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});

  let detector;
  try {
    video.srcObject = stream;
    await video.play();
    setStatus("Loading scanner…");
    await BarcodeDetectionAPI.prepareZXingModule({ fireImmediately: true });
    detector = new BarcodeDetectionAPI.BarcodeDetector({ formats: FORMATS });
  } catch (error) {
    if (mySession === session) stopScanner(`Could not start scanning: ${error.message}. Reload and try again.`, true);
    return;
  }
  if (mySession !== session) return;

  $("laser").hidden = false;
  setStatus("Scanning. Point the camera at a barcode.");
  scanLoop(detector, mySession);
}

async function scanLoop(detector, mySession) {
  if (mySession !== session) return;
  try {
    const results = await detector.detect(video);
    if (mySession !== session) return;
    results.forEach((result) => addCode(result.rawValue, result.format));
  } catch (error) {
    console.warn("Frame skipped:", error);
  }
  setTimeout(() => scanLoop(detector, mySession), 100);
}

function stopScanner(message = "Scanner stopped.", isError = false) {
  session++;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
  $("laser").hidden = true;
  setRunning(false);
  setStatus(message, isError);
}

$("startBtn").addEventListener("click", startScanner);
$("stopBtn").addEventListener("click", () => stopScanner());

$("manualForm").addEventListener("submit", (event) => {
  event.preventDefault();
  addCode($("manualInput").value, "typed");
  $("manualInput").value = "";
});

$("clearBtn").addEventListener("click", () => {
  seen.clear();
  $("list").replaceChildren();
  $("count").textContent = "0";
  $("latest").textContent = "None yet";
  setStatus("List cleared.");
});

// Release the camera when the tab is hidden or the phone is locked.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && !$("stopBtn").disabled) stopScanner("Scanner paused. Press Start to resume.");
});
