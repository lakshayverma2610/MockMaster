// proctor_worker.js
// Offloads heavy TensorFlow AI models from the main thread to prevent UI freezing on low-end laptops.

// ── Minimal DOM Polyfills for Web Worker execution ──
self.window = self;
self.document = {
    createElement: () => ({}),
    createElementNS: () => ({}),
    getElementsByTagName: () => []
};
self.HTMLVideoElement = class {};
self.HTMLImageElement = class {};
self.HTMLCanvasElement = class {};
self.CanvasRenderingContext2D = class {};
self.ImageData = self.ImageData || class {};

self.postMessage({ type: 'TRACE', step: 'Worker Started (DOM Polyfilled)' });

try {
    importScripts('/static/js/tf.min.js');
    self.postMessage({ type: 'TRACE', step: 'TF.js Loaded' });
} catch (e) {
    self.postMessage({ type: 'TRACE', step: 'TF.js Load Failed: ' + e.message });
}

try {
    importScripts('/static/js/coco-ssd.min.js');
    self.postMessage({ type: 'TRACE', step: 'COCO-SSD Loaded' });
} catch (e) {
    self.postMessage({ type: 'TRACE', step: 'COCO-SSD Load Failed: ' + e.message });
}

try {
    importScripts('/static/js/face-api.js');
    self.postMessage({ type: 'TRACE', step: 'Face-API Loaded' });
} catch (e) {
    self.postMessage({ type: 'TRACE', step: 'Face-API Load Failed: ' + e.message });
}

// Polyfill required browser environments for face-api inside Web Worker context
if (typeof faceapi !== 'undefined' && faceapi.env) {
    try {
        faceapi.env.monkeyPatch({
            Canvas: OffscreenCanvas,
            CanvasRenderingContext2D: OffscreenCanvasRenderingContext2D,
            Image: class {},
            ImageData: ImageData,
            Video: class {},
            createCanvasElement: () => new OffscreenCanvas(300, 150),
            createImageElement: () => ({}),
            fetch: self.fetch.bind(self)
        });
        self.postMessage({ type: 'TRACE', step: 'Face-API MonkeyPatched' });
    } catch (e) {
        self.postMessage({ type: 'TRACE', step: 'Face-API MonkeyPatch Failed: ' + e.message });
    }
}

let objectModel = null;
let faceModelLoaded = false;
let landmarksLoaded = false;
let isReady = false;

// Global recycled canvas and context to prevent memory allocations & GC thrashing
let canvas = null;
let ctx = null;

const CONFIG = {
    // Configurable thresholds for state validation (in milliseconds)
    thresholds: {
        noFace: 3000,
        multiplePeople: 2000,
        lookingLeft: 2000,
        lookingRight: 2000,
        lookingUp: 2000,
        lookingDown: 2000,
        faceTooClose: 3000,
        faceTooFar: 3000,
        partialFace: 2000,
        phone: 1500,
        eyesClosed: 3000
    },
    // Configurable proximity thresholds relative to frame width
    proximity: {
        tooCloseRatio: 0.65,
        tooFarRatio: 0.15
    },
    // Margin from canvas boundary to classify a partial face
    edgeMargin: 5
};

const STATE = {
    // Timestamps when each state was first observed (in performance.now() milliseconds)
    firstDetected: {
        noFace: null,
        multiplePeople: null,
        lookingLeft: null,
        lookingRight: null,
        lookingUp: null,
        lookingDown: null,
        faceTooClose: null,
        faceTooFar: null,
        partialFace: null,
        phone: null,
        eyesClosed: null
    },
    frameCount: 0,
    phoneVerifyActive: false,
    landmarksError: "None",
    lastTensorShape: "N/A",
    lastTensorAllZeros: false,
    lastObjectsList: []
};

/**
 * Updates the timestamp tracker for a specific state and returns true if the state
 * has persisted continuously for longer than the threshold duration.
 */
function updateStateTime(key, isCurrentlyDetected, thresholdMs) {
    const now = performance.now();
    if (isCurrentlyDetected) {
        if (STATE.firstDetected[key] === null) {
            STATE.firstDetected[key] = now;
            return false; // Not yet verified as a persistent violation
        } else {
            return (now - STATE.firstDetected[key]) >= thresholdMs;
        }
    } else {
        STATE.firstDetected[key] = null;
        return false;
    }
}

function dist(p1, p2) {
    return Math.sqrt((p1.x - p2.x) ** 2 + (p1.y - p2.y) ** 2);
}

self.onmessage = async (e) => {
    const { type, data } = e.data;

    if (type === 'INIT') {
        try {
            self.postMessage({ type: 'TRACE', step: 'INIT received, verifying assets...' });
            const FACE_MODEL_URL = '/static/models/faceapi';
            
            // ── Verify Model Assets (HTTP 200 checks) ──
            const assets = [
                '/static/models/faceapi/ssd_mobilenetv1_model-weights_manifest.json',
                '/static/models/faceapi/face_landmark_68_model-weights_manifest.json',
                '/static/models/cocossd/model.json'
            ];
            for (const asset of assets) {
                self.postMessage({ type: 'TRACE', step: `Fetching manifest: ${asset}` });
                const res = await fetch(asset);
                if (!res.ok) {
                    throw new Error(`Failed to fetch manifest: ${asset}. HTTP status: ${res.status}`);
                }
            }
            self.postMessage({ type: 'TRACE', step: 'Assets verified, loading SSD Mobilenet...' });

            // Load base face detection model
            await faceapi.nets.ssdMobilenetv1.loadFromUri(FACE_MODEL_URL);
            faceModelLoaded = true;
            self.postMessage({ type: 'TRACE', step: 'SSD Mobilenet loaded, loading landmarks...' });

            // Load facial landmarks model gracefully to fallback if missing
            try {
                await faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_URL);
                landmarksLoaded = true;
                self.postMessage({ type: 'TRACE', step: 'Landmarks loaded successfully' });
            } catch (landmarkErr) {
                console.warn("[Worker] Face landmarks failed to load:", landmarkErr);
                landmarksLoaded = false;
                STATE.landmarksError = landmarkErr.message;
                self.postMessage({ type: 'TRACE', step: 'Landmarks load failed: ' + landmarkErr.message });
            }

            // Load COCO SSD model
            self.postMessage({ type: 'TRACE', step: 'Loading COCO-SSD...' });
            try {
                objectModel = await cocoSsd.load({ modelUrl: '/static/models/cocossd/model.json' });
                self.postMessage({ type: 'TRACE', step: 'COCO-SSD loaded successfully' });
            } catch (cocoErr) {
                console.error("[Worker] COCO SSD failed to load:", cocoErr);
                self.postMessage({ type: 'TRACE', step: 'COCO-SSD load failed: ' + cocoErr.message });
            }

            isReady = true;
            self.postMessage({ type: 'TRACE', step: 'All models ready' });
            self.postMessage({ 
                type: 'READY',
                tfBackend: (typeof tf !== 'undefined') ? tf.getBackend() : 'unknown',
                faceModelLoaded,
                landmarksLoaded,
                cocoSsdLoaded: !!objectModel
            });
        } catch (err) {
            console.error("Worker AI Load Error", err);
            self.postMessage({ 
                type: 'ERROR', 
                error: {
                    operation: 'INIT',
                    message: err.message,
                    stack: err.stack
                }
            });
        }
    } 
    else if (type === 'PROCESS_FRAME') {
        if (!isReady) return;

        const start = performance.now();
        const { imageBitmap, width, height } = data;
        
        STATE.frameCount++;

        let violation = false;
        let msg = "";
        let diagnostics = {};

        try {
            // Recycling Canvas to optimize memory and GC performance
            if (!canvas || canvas.width !== width || canvas.height !== height) {
                canvas = new OffscreenCanvas(width, height);
                ctx = canvas.getContext('2d');
            }
            ctx.drawImage(imageBitmap, 0, 0, width, height);

            // Verify canvas is not blank/black
            const samplePixel = ctx.getImageData(Math.floor(width / 2), Math.floor(height / 2), 1, 1).data;
            const isSampleBlack = samplePixel[0] === 0 && samplePixel[1] === 0 && samplePixel[2] === 0;

            // ── Step 1: Optimized Object / Phone / Person Detection ──
            let rawObjects = [];
            let phoneDetected = false;
            let phoneViolation = false;
            let eyesClosedViolation = false;
            let earValue = 0.30;

            if (objectModel) {
                let tensor = null;
                try {
                    tensor = tf.browser.fromPixels(canvas);
                    STATE.lastTensorShape = JSON.stringify(tensor.shape);
                    
                    // Check if tensor is all zeros (GPU texture upload failures)
                    const tensorData = tensor.dataSync();
                    STATE.lastTensorAllZeros = true;
                    for (let i = 0; i < Math.min(100, tensorData.length); i++) {
                        if (tensorData[i] !== 0) {
                            STATE.lastTensorAllZeros = false;
                            break;
                        }
                    }

                    rawObjects = await objectModel.detect(tensor);
                    STATE.lastObjectsList = rawObjects.map(o => `${o.class} (${o.score.toFixed(2)})`);
                } catch (tensorErr) {
                    console.error("[Worker] Tensor detection error:", tensorErr);
                    self.postMessage({ type: 'TRACE', step: 'Tensor detect error: ' + tensorErr.message });
                } finally {
                    if (tensor) tensor.dispose();
                }

                phoneDetected = rawObjects.some(p => p.class === 'cell phone');
                if (phoneDetected) {
                    phoneViolation = updateStateTime('phone', true, CONFIG.thresholds.phone);
                } else {
                    updateStateTime('phone', false, CONFIG.thresholds.phone);
                }
            }

            // ── Step 2: Face Detection & Landmark Checks ──
            let detections = [];
            if (faceModelLoaded) {
                if (landmarksLoaded) {
                    detections = await faceapi.detectAllFaces(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 }))
                                             .withFaceLandmarks();
                } else {
                    detections = await faceapi.detectAllFaces(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 }));
                }
            }

            const hasNoFace = detections.length === 0;

            // Multiple people check using BOTH faceapi and COCO-SSD body count
            const cocoPeopleCount = STATE.lastObjectsList.filter(o => o.startsWith('person')).length;
            const hasMultiplePeople = (detections.length > 1) || (cocoPeopleCount > 1);

            const noFaceViolation = updateStateTime('noFace', hasNoFace, CONFIG.thresholds.noFace);
            const multiplePeopleViolation = updateStateTime('multiplePeople', hasMultiplePeople, CONFIG.thresholds.multiplePeople);

            // Single face status violations
            let tooCloseViolation = false;
            let tooFarViolation = false;
            let partialViolation = false;
            let leftViolation = false;
            let rightViolation = false;
            let upViolation = false;
            let downViolation = false;
            
            let landmarksPresent = false;
            let yawValue = 0.5;
            let pitchValue = 0.6;

            if (detections.length === 1) {
                const face = detections[0];
                const box = landmarksLoaded ? face.detection.box : face.box;

                if (box) {
                    const widthRatio = box.width / width;
                    const isTooClose = widthRatio > CONFIG.proximity.tooCloseRatio;
                    const isTooFar = widthRatio < CONFIG.proximity.tooFarRatio;
                    const isPartial = box.left < CONFIG.edgeMargin || box.top < CONFIG.edgeMargin || 
                                      (box.left + box.width) > width - CONFIG.edgeMargin || 
                                      (box.top + box.height) > height - CONFIG.edgeMargin;

                    tooCloseViolation = updateStateTime('faceTooClose', isTooClose, CONFIG.thresholds.faceTooClose);
                    tooFarViolation = updateStateTime('faceTooFar', isTooFar, CONFIG.thresholds.faceTooFar);
                    partialViolation = updateStateTime('partialFace', isPartial, CONFIG.thresholds.partialFace);
                }

                if (landmarksLoaded && face.landmarks) {
                    landmarksPresent = true;
                    const landmarks = face.landmarks.positions;
                    const noseTip = landmarks[30];
                    const leftEyeOuter = landmarks[36];
                    const rightEyeOuter = landmarks[45];
                    const chin = landmarks[8];

                    // 1. Yaw (looking left/right) estimation based on nose horizontal displacement
                    const eyeSpan = rightEyeOuter.x - leftEyeOuter.x;
                    yawValue = eyeSpan > 0 ? (noseTip.x - leftEyeOuter.x) / eyeSpan : 0.5;

                    const isLookingLeft = yawValue < 0.32;
                    const isLookingRight = yawValue > 0.68;

                    // 2. Pitch (looking up/down) estimation based on nose vertical displacement
                    const verticalSpan = chin.y - (leftEyeOuter.y + rightEyeOuter.y) / 2;
                    const noseToChinSpan = chin.y - noseTip.y;
                    pitchValue = verticalSpan > 0 ? noseToChinSpan / verticalSpan : 0.6;

                    const isLookingUp = pitchValue > 0.72;
                    const isLookingDown = pitchValue < 0.40;

                    leftViolation = updateStateTime('lookingLeft', isLookingLeft, CONFIG.thresholds.lookingLeft);
                    rightViolation = updateStateTime('lookingRight', isLookingRight, CONFIG.thresholds.lookingRight);
                    upViolation = updateStateTime('lookingUp', isLookingUp, CONFIG.thresholds.lookingUp);
                    downViolation = updateStateTime('lookingDown', isLookingDown, CONFIG.thresholds.lookingDown);

                    // 3. Eye Aspect Ratio (EAR) calculation for eye closed / looking down detection
                    const leftEAR = (dist(landmarks[37], landmarks[41]) + dist(landmarks[38], landmarks[40])) / (2 * dist(landmarks[36], landmarks[39]));
                    const rightEAR = (dist(landmarks[43], landmarks[47]) + dist(landmarks[44], landmarks[46])) / (2 * dist(landmarks[42], landmarks[45]));
                    earValue = (leftEAR + rightEAR) / 2;

                    const isEyesClosed = earValue < 0.16;
                    eyesClosedViolation = updateStateTime('eyesClosed', isEyesClosed, CONFIG.thresholds.eyesClosed);
                } else {
                    updateStateTime('lookingLeft', false, CONFIG.thresholds.lookingLeft);
                    updateStateTime('lookingRight', false, CONFIG.thresholds.lookingRight);
                    updateStateTime('lookingUp', false, CONFIG.thresholds.lookingUp);
                    updateStateTime('lookingDown', false, CONFIG.thresholds.lookingDown);
                    updateStateTime('eyesClosed', false, CONFIG.thresholds.eyesClosed);
                }
            } else {
                updateStateTime('faceTooClose', false, CONFIG.thresholds.faceTooClose);
                updateStateTime('faceTooFar', false, CONFIG.thresholds.faceTooFar);
                updateStateTime('partialFace', false, CONFIG.thresholds.partialFace);
                updateStateTime('lookingLeft', false, CONFIG.thresholds.lookingLeft);
                updateStateTime('lookingRight', false, CONFIG.thresholds.lookingRight);
                updateStateTime('lookingUp', false, CONFIG.thresholds.lookingUp);
                updateStateTime('lookingDown', false, CONFIG.thresholds.lookingDown);
                updateStateTime('eyesClosed', false, CONFIG.thresholds.eyesClosed);
            }

            // ── Step 3: Collate Violations (Prioritized) ──
            if (phoneViolation) {
                violation = true;
                msg = "Phone detected!";
            } else if (multiplePeopleViolation) {
                violation = true;
                msg = "Multiple people!";
            } else if (noFaceViolation) {
                violation = true;
                msg = "Face not visible!";
            } else if (eyesClosedViolation) {
                violation = true;
                msg = "Eyes closed or looking down!";
            } else if (leftViolation || rightViolation || upViolation || downViolation) {
                violation = true;
                msg = "Looking away!";
            } else if (tooCloseViolation) {
                violation = true;
                msg = "Face too close!";
            } else if (tooFarViolation) {
                violation = true;
                msg = "Face too far!";
            } else if (partialViolation) {
                violation = true;
                msg = "Face leaving frame!";
            }

            const duration = performance.now() - start;

            // Compile diagnostics dictionary to return to UI panel
            const phoneObj = rawObjects.find(o => o.class === 'cell phone');
            const personObj = rawObjects.find(o => o.class === 'person');

            const faceapiTfInstance = (typeof faceapi !== 'undefined') ? (typeof faceapi.tf === 'function' ? faceapi.tf() : faceapi.tf) : null;
            const faceapiBackendName = faceapiTfInstance ? faceapiTfInstance.getBackend() : 'unknown';

            diagnostics = {
                frameCount: STATE.frameCount,
                frameWidth: width,
                frameHeight: height,
                isFrameBlack: isSampleBlack,
                facesCount: detections.length,
                landmarksPresent,
                yawValue: yawValue.toFixed(2),
                pitchValue: pitchValue.toFixed(2),
                earValue: earValue.toFixed(2),
                objectsCount: STATE.lastObjectsList.length,
                objectsList: STATE.lastObjectsList,
                phoneConfidence: phoneObj ? phoneObj.score : 0,
                personConfidence: personObj ? personObj.score : 0,
                tfBackend: (typeof tf !== 'undefined') ? tf.getBackend() : 'unknown',
                faceapiBackend: faceapiBackendName,
                faceModelLoaded,
                landmarksLoaded,
                cocoSsdLoaded: !!objectModel,
                tensorShape: STATE.lastTensorShape,
                tensorAllZeros: STATE.lastTensorAllZeros,
                landmarksError: STATE.landmarksError
            };

            self.postMessage({ 
                type: 'RESULT', 
                violation, 
                msg, 
                duration,
                diagnostics
            });
        } catch (err) {
            console.error("Worker Processing Error", err);
            self.postMessage({ 
                type: 'ERROR', 
                error: {
                    operation: 'PROCESS_FRAME',
                    message: err.message,
                    stack: err.stack
                }
            });
        } finally {
            if (imageBitmap && imageBitmap.close) imageBitmap.close();
        }
    }
};
