// proctor_worker.js — v3.0 Commercial-Grade Background Proctoring Engine
// Runs ultra-aggressive phone detection, multi-person tracking, and virtual camera guards.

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

self.postMessage({ type: 'TRACE', step: 'Worker v3.0 Started' });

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

// ─────────────────────────────────────────────
//  Model state
// ─────────────────────────────────────────────
let objectModel = null;
let isReady = false;
let canvas = null;
let ctx = null;

// ─────────────────────────────────────────────
//  Configuration — all thresholds in ms
// ─────────────────────────────────────────────
const CONFIG = {
    thresholds: {
        multiplePeople: 1000,
        phone: 200, // 2 consecutive frames at 100ms interval
        staticFrame: 8000
    },
    motionThreshold: 0.008,
    textureVarianceThreshold: 3.5,
    highLatencyMs: 150,
    lowLatencyMs: 80
};

// ─────────────────────────────────────────────
//  Persistent state
// ─────────────────────────────────────────────
const STATE = {
    firstDetected: {
        multiplePeople: null,
        phone: null, 
        staticFrame: null
    },
    frameCount: 0,
    lastObjectsList: [],
    lastPhoneBox: null,
    phoneActiveFrames: 0,
    phoneAbsentFrames: 0,

    // Layer 1 — Virtual webcam detection
    prevPixelSample: null,
    pixelVarianceHistory: [],   // rolling last 30 samples

    // Layer 2 — Cascade control
    lastCocoRunTime: 0,
    cocoSuspicious: false,

    // Layer 3 — Adaptive performance throttle (caps interval to 100ms - 150ms)
    latencyHistory: [],
    currentFrameIntervalMs: 100,

    // Layer 4 — Previous frame pixel data for diffing
    prevFrameData: null
};

// ─────────────────────────────────────────────
//  Utilities
// ─────────────────────────────────────────────
function updateStateTime(key, isDetected, thresholdMs) {
    const now = performance.now();
    if (isDetected) {
        if (STATE.firstDetected[key] === null || STATE.firstDetected[key] === undefined) { 
            STATE.firstDetected[key] = now; 
            return false; 
        }
        return (now - STATE.firstDetected[key]) >= thresholdMs;
    } else { 
        STATE.firstDetected[key] = null; 
        return false; 
    }
}

// Compute mean and variance of an array
function stats(arr) {
    if (!arr.length) return { mean: 0, variance: 0 };
    const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
    const variance = arr.reduce((s, v) => s + (v - mean) ** 2, 0) / arr.length;
    return { mean, variance };
}

// ─────────────────────────────────────────────
//  Layer 1: Virtual webcam / video loop detection
// ─────────────────────────────────────────────
function checkStaticFrame(ctx, width, height) {
    const patches = [];
    // Sample 25 evenly distributed tiny patches
    for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 5; c++) {
            const x = Math.floor((c + 0.5) * width / 5);
            const y = Math.floor((r + 0.5) * height / 5);
            const px = ctx.getImageData(x, y, 1, 1).data;
            patches.push((px[0] + px[1] + px[2]) / 3); // luminance
        }
    }
    const frameHash = patches.reduce((s, v) => s + v, 0);

    STATE.pixelVarianceHistory.push(frameHash);
    if (STATE.pixelVarianceHistory.length > 30) STATE.pixelVarianceHistory.shift();

    if (STATE.pixelVarianceHistory.length < 15) return { isStatic: false, variance: 999 };

    const { variance } = stats(STATE.pixelVarianceHistory);
    const isStatic = variance < CONFIG.textureVarianceThreshold;
    return { isStatic, variance: variance.toFixed(2) };
}

// ─────────────────────────────────────────────
//  Layer 2: Frame diffing
// ─────────────────────────────────────────────
function computeMotion(ctx, width, height) {
    const gridW = 32, gridH = 24;
    const stepX = Math.floor(width / gridW);
    const stepY = Math.floor(height / gridH);
    const current = [];
    for (let y = 0; y < gridH; y++) {
        for (let x = 0; x < gridW; x++) {
            const px = ctx.getImageData(x * stepX, y * stepY, 1, 1).data;
            current.push((px[0] + px[1] + px[2]) / 3);
        }
    }
    if (!STATE.prevFrameData) { STATE.prevFrameData = current; return 1.0; }
    let diff = 0;
    for (let i = 0; i < current.length; i++) {
        diff += Math.abs(current[i] - STATE.prevFrameData[i]);
    }
    STATE.prevFrameData = current;
    return diff / (current.length * 255);
}

// ─────────────────────────────────────────────
//  Layer 3: Adaptive performance throttle
// ─────────────────────────────────────────────
function updateLatencyAdaptive(durationMs) {
    STATE.latencyHistory.push(durationMs);
    if (STATE.latencyHistory.length > 10) STATE.latencyHistory.shift();
    const avg = STATE.latencyHistory.reduce((s, v) => s + v, 0) / STATE.latencyHistory.length;

    let newInterval = STATE.currentFrameIntervalMs;
    // Cap frame intervals strictly between 100ms and 150ms for instant commercial-grade proctoring
    if (avg > CONFIG.highLatencyMs && STATE.currentFrameIntervalMs < 150) newInterval = 150;
    else if (avg < CONFIG.lowLatencyMs && STATE.currentFrameIntervalMs > 100) newInterval = 100;

    if (newInterval !== STATE.currentFrameIntervalMs) {
        STATE.currentFrameIntervalMs = newInterval;
        self.postMessage({ type: 'ADAPT_INTERVAL', intervalMs: newInterval });
    }
}

// ─────────────────────────────────────────────
//  Tensor Slicing / Crop helper
// ─────────────────────────────────────────────
function cropTensor(tensor, y, x, h, w, imgWidth, imgHeight) {
    const yStart = Math.max(0, Math.floor(y));
    const xStart = Math.max(0, Math.floor(x));
    const heightSize = Math.min(imgHeight - yStart, Math.floor(h));
    const widthSize = Math.min(imgWidth - xStart, Math.floor(w));
    if (heightSize <= 0 || widthSize <= 0) return null;
    return tf.slice(tensor, [yStart, xStart, 0], [heightSize, widthSize, 3]);
}

// ─────────────────────────────────────────────
//  Main message handler
// ─────────────────────────────────────────────
self.onmessage = async (e) => {
    const { type, data } = e.data;

    if (type === 'HEARTBEAT_ACK') return;

    if (type === 'INIT') {
        try {
            self.postMessage({ type: 'TRACE', step: 'INIT received, verifying assets...' });
            const assets = [
                '/static/models/cocossd/model.json'
            ];
            for (const asset of assets) {
                const res = await fetch(asset);
                if (!res.ok) throw new Error(`Asset missing: ${asset} (HTTP ${res.status})`);
            }
            self.postMessage({ type: 'TRACE', step: 'Assets OK — loading COCO-SSD...' });
            try {
                objectModel = await cocoSsd.load({ modelUrl: '/static/models/cocossd/model.json' });
                self.postMessage({ type: 'TRACE', step: 'COCO-SSD loaded ✅' });
            } catch (err) {
                self.postMessage({ type: 'TRACE', step: 'COCO-SSD failed: ' + err.message });
            }

            isReady = true;
            self.postMessage({ type: 'TRACE', step: 'All models ready ✅' });
            self.postMessage({
                type: 'READY',
                tfBackend: (typeof tf !== 'undefined') ? tf.getBackend() : 'unknown',
                faceModelLoaded: false,
                landmarksLoaded: false,
                cocoSsdLoaded: !!objectModel
            });

            // Heartbeat
            setInterval(() => self.postMessage({ type: 'HEARTBEAT' }), 2000);

        } catch (err) {
            self.postMessage({ type: 'ERROR', error: { operation: 'INIT', message: err.message } });
        }
        return;
    }

    if (type !== 'PROCESS_FRAME' || !isReady) return;

    const start = performance.now();
    const { imageBitmap, width, height, immediateCoco, mainDiagnostics } = data;
    STATE.frameCount++;

    let violation = false;
    let msg = '';
    let diagnostics = {};

    try {
        const diag = mainDiagnostics || {};
        const facesCount = diag.facesCount || 0;
        const yawValue = parseFloat(diag.yawValue || '0.50');
        const pitchValue = parseFloat(diag.pitchValue || '0.60');
        const rollValue = parseFloat(diag.rollValue || '0.00');
        const earValue = parseFloat(diag.earValue || '0.30');
        const isGazeViolation = diag.isGazeViolation || false;
        const gazeDirection = diag.gazeDirection || '';
        const isNoFace = diag.isNoFace !== undefined ? diag.isNoFace : (facesCount === 0);

        // ── Canvas setup ──
        if (!canvas || canvas.width !== width || canvas.height !== height) {
            canvas = new OffscreenCanvas(width, height);
            ctx = canvas.getContext('2d');
        }
        ctx.drawImage(imageBitmap, 0, 0, width, height);

        const samplePixel = ctx.getImageData(Math.floor(width / 2), Math.floor(height / 2), 1, 1).data;
        const isSampleBlack = samplePixel[0] === 0 && samplePixel[1] === 0 && samplePixel[2] === 0;

        // ════════════════════════════════════════════
        //  LAYER 1: Virtual webcam / video loop check
        // ════════════════════════════════════════════
        const { isStatic, variance: textureVariance } = checkStaticFrame(ctx, width, height);
        const staticViolation = updateStateTime('staticFrame', isStatic, CONFIG.thresholds.staticFrame);

        // ════════════════════════════════════════════
        //  LAYER 2: Frame diffing
        // ════════════════════════════════════════════
        const motionScore = computeMotion(ctx, width, height);
        const isSceneStatic = motionScore < CONFIG.motionThreshold;

        // ════════════════════════════════════════════
        //  COCO-SSD Cascade (with Crops & Multi-frame state tracking)
        // ════════════════════════════════════════════
        let rawObjects = [];
        let cocoLatency = 0;
        let phoneDetected = false;
        let phoneScore = 0.0;
        let cocoPeopleCount = 0;
        let personScore = 0.0;

        // Eagerly run object detection if immediateCoco flag is set, phone was active, or regular interval (1.5s) elapsed
        const nowRun = performance.now();
        const intervalPassed = (nowRun - STATE.lastCocoRunTime) >= 1500;
        const shouldRunCOCO = immediateCoco || STATE.cocoSuspicious || intervalPassed;

        if (objectModel && shouldRunCOCO) {
            STATE.lastCocoRunTime = nowRun;
            const startCoco = performance.now();
            let fullTensor = null;
            let crops = [];

            try {
                fullTensor = tf.browser.fromPixels(canvas);

                const cropSpecs = [];
                // 1. Lower Half Crop (hands, desk, lap area)
                cropSpecs.push({
                    name: "lower_half",
                    y: Math.floor(height * 0.45),
                    x: 0,
                    h: Math.floor(height * 0.55),
                    w: width
                });

                // 2. Left & Right Cheek/Ear Crops (if face coordinates present)
                if (diag.faceBox) {
                    const fb = diag.faceBox;
                    const faceX = Math.floor(fb.x * width);
                    const faceY = Math.floor(fb.y * height);
                    const faceW = Math.floor(fb.width * width);
                    const faceH = Math.floor(fb.height * height);

                    const leftCropW = Math.floor(width * 0.25);
                    const leftCropX = Math.max(0, faceX - leftCropW);
                    const leftCropY = Math.max(0, faceY - Math.floor(faceH * 0.1));
                    const leftCropH = Math.min(height - leftCropY, Math.floor(faceH * 1.2));
                    if (leftCropW > 0 && leftCropH > 0) {
                        cropSpecs.push({
                            name: "left_ear",
                            y: leftCropY,
                            x: leftCropX,
                            h: leftCropH,
                            w: leftCropW
                        });
                    }

                    const rightCropW = Math.floor(width * 0.25);
                    const rightCropX = Math.min(width - rightCropW, faceX + faceW);
                    const rightCropY = Math.max(0, faceY - Math.floor(faceH * 0.1));
                    const rightCropH = Math.min(height - rightCropY, Math.floor(faceH * 1.2));
                    if (rightCropW > 0 && rightCropH > 0) {
                        cropSpecs.push({
                            name: "right_ear",
                            y: rightCropY,
                            x: rightCropX,
                            h: rightCropH,
                            w: rightCropW
                        });
                    }
                }

                // Detect on Full Frame
                const fullDetections = await objectModel.detect(fullTensor, 10, 0.15);
                for (const d of fullDetections) {
                    rawObjects.push({
                        class: d.class,
                        score: d.score,
                        bbox: d.bbox,
                        source: "full"
                    });
                }

                // Detect on Crops
                for (const spec of cropSpecs) {
                    const cropped = cropTensor(fullTensor, spec.y, spec.x, spec.h, spec.w, width, height);
                    if (cropped) {
                        crops.push(cropped);
                        const cropDetections = await objectModel.detect(cropped, 10, 0.15);
                        for (const d of cropDetections) {
                            const absX = d.bbox[0] + spec.x;
                            const absY = d.bbox[1] + spec.y;
                            rawObjects.push({
                                class: d.class,
                                score: d.score,
                                bbox: [absX, absY, d.bbox[2], d.bbox[3]],
                                source: spec.name
                            });
                        }
                    }
                }

            } catch (err) {
                self.postMessage({ type: 'TRACE', step: 'COCO-SSD error: ' + err.message });
            } finally {
                if (fullTensor) fullTensor.dispose();
                for (const t of crops) {
                    t.dispose();
                }
            }

            cocoLatency = performance.now() - startCoco;

            // Extract raw object scores
            const phones = rawObjects.filter(o => o.class === 'cell phone');
            if (phones.length > 0) {
                const bestPhone = phones.reduce((best, curr) => curr.score > best.score ? curr : best, {score: 0});
                phoneScore = bestPhone.score;
                STATE.cocoSuspicious = true;
            } else {
                STATE.cocoSuspicious = false;
            }

            const persons = rawObjects.filter(o => o.class === 'person');
            cocoPeopleCount = persons.length;
            if (persons.length > 0) {
                personScore = Math.max(...persons.map(p => p.score));
            }

            STATE.lastObjectsList = rawObjects.map(o => `${o.class} (${o.score.toFixed(2)}) [${o.source}]`);
        }

        // ════════════════════════════════════════════
        //  LAYER 3: Adaptive performance throttle
        // ────────────────────────────────────────────
        const duration = performance.now() - start;
        updateLatencyAdaptive(duration);

        diagnostics = {
            frameCount: STATE.frameCount,
            frameWidth: width,
            frameHeight: height,
            isFrameBlack: isSampleBlack,
            motionScore: parseFloat(motionScore.toFixed(4)),
            sceneSkipped: isSceneStatic,
            textureVariance: parseFloat(textureVariance.toFixed(2)),
            isStatic: isStatic,
            facesCount: facesCount,
            landmarksPresent: diag.landmarksPresent || 'No',
            yawValue: parseFloat(yawValue.toFixed(2)),
            pitchValue: parseFloat(pitchValue.toFixed(2)),
            rollValue: parseFloat(rollValue.toFixed(2)),
            earValue: parseFloat(earValue.toFixed(2)),
            objectsCount: STATE.lastObjectsList.length,
            objectsList: STATE.lastObjectsList,
            phoneConfidence: parseFloat(phoneScore.toFixed(2)),
            personConfidence: parseFloat(personScore.toFixed(2)),
            cocoPeopleCount: cocoPeopleCount,
            tfBackend: (typeof tf !== 'undefined') ? tf.getBackend() : 'unknown',
            cocoSsdLoaded: !!objectModel,
            cocoLatency: parseFloat(cocoLatency.toFixed(1)),
            decisionReason: phoneScore > 0.15 ? 'Phone suspected' : 'Proctoring active',
            adaptiveInterval: STATE.currentFrameIntervalMs
        };

        self.postMessage({ type: 'RESULT', duration, diagnostics });

    } catch (err) {
        console.error('[Worker] Processing error:', err);
        self.postMessage({ type: 'ERROR', error: { operation: 'PROCESS_FRAME', message: err.message } });
    } finally {
        if (imageBitmap && imageBitmap.close) imageBitmap.close();
    }
};
