import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/vision_bundle.mjs";

/* ============================================
   MockMaster AI — Live Agentic Interview Engine
   Proctoring, Notifications, and Enhanced Kokoro TTS
   ============================================ */

const DEBUG_PROCTORING = true;



 
 // Track questions to prevent duplicates

 // Adaptive resolution multiplier (1.0 = HD, 0.5 = potato mode)



let totalSpeech = "";
let silenceTimer;
let recognition;

const CONFIG = {
    smoothing: {
        alphaTelemetry: 0.15, // Smooths gaze/pose features
        alphaDrift: 0.005      // Slow drift calibration adjustment over time
    },
    deadZones: {
        yaw: 0.12,
        pitchUp: 0.12,
        pitchDown: 0.22,
        roll: 0.15,
        gazeH: 0.12,
        gazeVUp: 0.10,
        gazeVDown: 0.20
    },
    weights: {
        phone: 0.40,
        multiplePeople: 0.20,
        virtualCamera: 0.15,
        focus: 0.10,
        gaze: 0.08,
        faceLoss: 0.04,
        framing: 0.02,
        audio: 0.005,
        devtools: 0.003,
        latency: 0.002
    },
    thresholds: {
        suspicionTrigger: 40,      // Fused suspicion triggers WARNING state
        devtoolsTimingMs: 150,     // timing difference triggering suspicion
        strikeCooldownMs: 10000,   // strike cooldown duration
        recoveryRequiredMs: 4000,  // Recovery duration of clean frames
        warningDurationMs: 1500,   // Transition WARNING -> VIOLATION after 1.5s
        violationDurationMs: 3000  // Transition VIOLATION -> STRIKE after 3.0s (4.5s total)
    }
};

function logProctorEvent(eventType, confidence, state, message) {
    const entry = {
        timestamp: performance.now(),
        eventType,
        confidence,
        state,
        message
    };
    AppState.eventLog.push(entry);
    
    // Update debug panel last event text
    const errorEl = document.getElementById('dbg-error');
    if (errorEl) {
        errorEl.innerText = `[${eventType}] ${message}`;
        errorEl.style.color = (eventType === 'STRIKE_ISSUED' || eventType === 'STATE_TRANSITION') ? '#ff3333' : '#ffffff';
    }
    
    console.log(`[Proctor Event] [${eventType}] ${message} (Conf: ${confidence}%, State: ${state})`);
}

function applyEma(current, previous, alpha) {
    if (previous === null || previous === undefined) return current;
    return alpha * current + (1 - alpha) * previous;
}

function processCalibration(sample) {
    if (!AppState.calibrationPhaseStart) {
        AppState.calibrationPhaseStart = performance.now();
        AppState.calibrationSamples = [];
        AppState.calibrationQuality = "Measuring... (0%)";
    }
    
    AppState.calibrationSamples.push(sample);
    const elapsed = performance.now() - AppState.calibrationPhaseStart;
    const progress = Math.min(100, Math.floor((elapsed / 3000) * 100));
    AppState.calibrationQuality = `Measuring... (${progress}%)`;
    
    const calibQualityEl = document.getElementById('dbg-calib-quality');
    if (calibQualityEl) calibQualityEl.innerText = AppState.calibrationQuality;

    if (elapsed >= 3000) {
        const yaws = AppState.calibrationSamples.map(s => s.yaw);
        const pitches = AppState.calibrationSamples.map(s => s.pitch);
        const rolls = AppState.calibrationSamples.map(s => s.roll);
        
        const meanYaw = yaws.reduce((a,b)=>a+b, 0) / yaws.length;
        const meanPitch = pitches.reduce((a,b)=>a+b, 0) / pitches.length;
        const meanRoll = rolls.reduce((a,b)=>a+b, 0) / rolls.length;
        
        const varYaw = yaws.reduce((a,v)=>a + (v-meanYaw)**2, 0) / yaws.length;
        const varPitch = pitches.reduce((a,v)=>a + (v-meanPitch)**2, 0) / pitches.length;
        const varRoll = rolls.reduce((a,v)=>a + (v-meanRoll)**2, 0) / rolls.length;
        
        const stdYaw = Math.sqrt(varYaw);
        const stdPitch = Math.sqrt(varPitch);
        const stdRoll = Math.sqrt(varRoll);
        
        if (stdYaw > 0.08 || stdPitch > 0.08 || stdRoll > 0.08) {
            AppState.calibrationPhaseStart = performance.now();
            AppState.calibrationSamples = [];
            AppState.calibrationQuality = "Unstable ❌ Retrying";
            if (calibQualityEl) calibQualityEl.innerText = AppState.calibrationQuality;
            logProctorEvent("CALIBRATION", 0, "NORMAL", "Calibration rejected due to high posture variance. Please sit still.");
            return;
        }
        
        AppState.calibratedYaw = meanYaw;
        AppState.calibratedPitch = meanPitch;
        AppState.calibratedRoll = meanRoll;
        
        AppState.calibratedLeftRatio = AppState.calibrationSamples.map(s => s.gaze_h).reduce((a,b)=>a+b, 0) / AppState.calibrationSamples.length;
        AppState.calibratedLeftVRatio = AppState.calibrationSamples.map(s => s.gaze_v).reduce((a,b)=>a+b, 0) / AppState.calibrationSamples.length;
        
        const meanX = AppState.calibrationSamples.map(s => s.face_x).reduce((a,b)=>a+b, 0) / AppState.calibrationSamples.length;
        const meanY = AppState.calibrationSamples.map(s => s.face_y).reduce((a,b)=>a+b, 0) / AppState.calibrationSamples.length;
        const meanW = AppState.calibrationSamples.map(s => s.face_w).reduce((a,b)=>a+b, 0) / AppState.calibrationSamples.length;
        const meanH = AppState.calibrationSamples.map(s => s.face_h).reduce((a,b)=>a+b, 0) / AppState.calibrationSamples.length;
        AppState.calibratedFaceBox = { x: meanX, y: meanY, w: meanW, h: meanH };
        
        AppState.isCalibrated = true;
        AppState.calibrationQuality = "Stable ✅";
        if (calibQualityEl) calibQualityEl.innerText = AppState.calibrationQuality;
        logProctorEvent("CALIBRATION", 100, "NORMAL", `Calibration complete! BaseYaw=${AppState.calibratedYaw.toFixed(2)}, BasePitch=${AppState.calibratedPitch.toFixed(2)}`);
    }
}

function centralProctorEngine() {
    const now = performance.now();
    
    let weightedSum = 0;
    let weightSum = 0;
    
    for (const key in CONFIG.weights) {
        weightedSum += AppState.suspicion[key] * CONFIG.weights[key];
        weightSum += CONFIG.weights[key];
    }
    
    AppState.fusedSuspicion = Math.round(weightedSum / weightSum);
    
    AppState.frameHistory.push(AppState.fusedSuspicion);
    if (AppState.frameHistory.length > 20) {
        AppState.frameHistory.shift();
    }
    
    const votingScore = Math.round(AppState.frameHistory.reduce((a,b)=>a+b, 0) / AppState.frameHistory.length);
    const isSuspicionHigh = votingScore >= CONFIG.thresholds.suspicionTrigger;
    
    // State machine checks
    if (AppState.proctorState === "COOLDOWN") {
        if (now >= AppState.cooldownEndTime) {
            AppState.proctorState = "NORMAL";
            AppState.proctorStateTime = now;
            logProctorEvent("STATE_TRANSITION", 0, "NORMAL", "Strike cooldown completed. System returned to Normal.");
        }
    } else if (AppState.proctorState === "NORMAL") {
        if (isSuspicionHigh) {
            AppState.proctorState = "WARNING";
            AppState.proctorStateTime = now;
            logProctorEvent("STATE_TRANSITION", votingScore, "WARNING", "High suspicion detected. Initiating WARNING overlay.");
        }
    } else if (AppState.proctorState === "WARNING") {
        if (!isSuspicionHigh) {
            AppState.proctorState = "RECOVERY";
            AppState.recoveryStartTime = now;
            AppState.proctorStateTime = now;
            logProctorEvent("STATE_TRANSITION", votingScore, "RECOVERY", "Suspicion cleared. Initiating recovery decay.");
        } else {
            const elapsed = now - AppState.proctorStateTime;
            if (elapsed >= CONFIG.thresholds.warningDurationMs) {
                AppState.proctorState = "VIOLATION";
                AppState.proctorStateTime = now;
                logProctorEvent("STATE_TRANSITION", votingScore, "VIOLATION", "Suspicion sustained. Entering VIOLATION state.");
            }
        }
    } else if (AppState.proctorState === "VIOLATION") {
        if (!isSuspicionHigh) {
            AppState.proctorState = "RECOVERY";
            AppState.recoveryStartTime = now;
            AppState.proctorStateTime = now;
            logProctorEvent("STATE_TRANSITION", votingScore, "RECOVERY", "Suspicion cleared. Initiating recovery decay.");
        } else {
            const elapsed = now - AppState.proctorStateTime;
            if (elapsed >= CONFIG.thresholds.violationDurationMs) {
                AppState.proctorState = "STRIKE";
                AppState.proctorStateTime = now;
                executeProctorStrike();
            }
        }
    } else if (AppState.proctorState === "RECOVERY") {
        if (isSuspicionHigh) {
            AppState.proctorState = "WARNING";
            AppState.proctorStateTime = now;
            logProctorEvent("STATE_TRANSITION", votingScore, "WARNING", "Suspicion returned. WARNING overlay active.");
        } else {
            const elapsed = now - AppState.recoveryStartTime;
            if (elapsed >= CONFIG.thresholds.recoveryRequiredMs) {
                AppState.proctorState = "NORMAL";
                AppState.proctorStateTime = now;
                logProctorEvent("STATE_TRANSITION", 0, "NORMAL", "System fully recovered to NORMAL state.");
            }
        }
    }
    
    // UI update
    const banner = document.getElementById('violation-overlay');
    const textEx = document.getElementById('violation-msg');
    
    if (AppState.proctorState === "WARNING" || AppState.proctorState === "VIOLATION") {
        if (banner) banner.classList.remove('d-none');
        if (textEx) {
            let highestKey = "";
            let highestVal = -1;
            for (const key in AppState.suspicion) {
                if (AppState.suspicion[key] > highestVal) {
                    highestVal = AppState.suspicion[key];
                    highestKey = key;
                }
            }
            let reasonText = "Suspicious behavior";
            if (highestKey === "phone") reasonText = "Phone suspected in camera feed";
            else if (highestKey === "gaze") reasonText = "Please look at the screen";
            else if (highestKey === "multiplePeople") reasonText = "Multiple people suspected in camera feed";
            else if (highestKey === "faceLoss") reasonText = "Keep your face visible to the camera";
            else if (highestKey === "framing") reasonText = "Stay centered in camera frame";
            else if (highestKey === "audio") reasonText = "Secondary voice suspected";
            else if (highestKey === "focus") reasonText = "Keep your window in focus";
            
            textEx.innerText = `Warning: ${reasonText}!`;
        }
    } else {
        if (banner) banner.classList.add('d-none');
    }

    // Refresh debug panel continuous values
    const stateEl = document.getElementById('dbg-proctor-state');
    if (stateEl) {
        stateEl.innerText = AppState.proctorState;
        stateEl.style.color = (AppState.proctorState === 'NORMAL' || AppState.proctorState === 'RECOVERY') ? '#00ff00' : '#ff3333';
    }
    
    const fusedEl = document.getElementById('dbg-fused-susp');
    if (fusedEl) fusedEl.innerText = AppState.fusedSuspicion + '%';
    
    const votingEl = document.getElementById('dbg-voting');
    if (votingEl) votingEl.innerText = votingScore + '%';

    const pState = AppState.suspicion;
    if (document.getElementById('dbg-susp-phone')) document.getElementById('dbg-susp-phone').innerText = pState.phone + '%';
    if (document.getElementById('dbg-susp-gaze')) document.getElementById('dbg-susp-gaze').innerText = pState.gaze + '%';
    if (document.getElementById('dbg-susp-people')) document.getElementById('dbg-susp-people').innerText = pState.multiplePeople + '%';
    if (document.getElementById('dbg-susp-framing')) document.getElementById('dbg-susp-framing').innerText = pState.framing + '%';
    if (document.getElementById('dbg-susp-audio')) document.getElementById('dbg-susp-audio').innerText = pState.audio + '%';
    if (document.getElementById('dbg-susp-devtools')) document.getElementById('dbg-susp-devtools').innerText = pState.devtools + '%';
    if (document.getElementById('dbg-susp-focus')) document.getElementById('dbg-susp-focus').innerText = pState.focus + '%';

    const cooldownEl = document.getElementById('dbg-cooldown');
    if (cooldownEl) {
        cooldownEl.innerText = AppState.proctorState === 'COOLDOWN' ? Math.max(0, Math.round((AppState.cooldownEndTime - now) / 1000)) + 's' : 'N/A';
    }
    const recovEl = document.getElementById('dbg-recovery');
    if (recovEl) {
        recovEl.innerText = AppState.proctorState === 'RECOVERY' ? Math.max(0, Math.round((CONFIG.thresholds.recoveryRequiredMs - (now - AppState.recoveryStartTime)) / 1000)) + 's' : 'N/A';
    }
}

function executeProctorStrike() {
    AppState.strikes++;
    const strikeEl = document.getElementById('strike-count');
    if (strikeEl) strikeEl.innerText = AppState.strikes;
    
    logProctorEvent("STRIKE_ISSUED", AppState.fusedSuspicion, "STRIKE", `Strike issued! Total strikes: ${AppState.strikes}/3`);
    
    if (AppState.strikes >= 3) {
        AppState.isActive = false;
        alert("TERMINATED: Too many proctoring violations.");
        location.href = '/dashboard';
    } else {
        AppState.proctorState = "COOLDOWN";
        AppState.proctorStateTime = performance.now();
        AppState.cooldownEndTime = performance.now() + CONFIG.thresholds.strikeCooldownMs;
        for (const key in AppState.suspicion) {
            AppState.suspicion[key] = Math.max(0, AppState.suspicion[key] - 30);
        }
    }
}

const AppState = {
    globalTotalScore: 0,
    currentQuestionIndex: 0,
    maxQuestions: 5,
    interviewFeedback: [],
    currentTopic: "",
    currentQuestionText: "",
    selectedDifficulty: "easy",
    currentSessionId: "",
    currentAssignmentId: null,
    sessionQuestions: [],
    proctorWorker: null,
    isAIReady: false,
    currentRenderScale: 1.0,
    isActive: false,
    strikes: 0,
    timeLookingAway: 0,
    proctorInterval: null,
    localStream: null,
    violationStartTime: null,
    
    // --- Centralized Refactoring State ---
    faceLandmarker: null,
    isCalibrated: false,
    calibrationPhaseStart: null,
    calibrationSamples: [],
    calibrationQuality: "Not started",
    calibratedYaw: 0.50,
    calibratedPitch: 0.60,
    calibratedRoll: 0.00,
    calibratedLeftRatio: 0.50,
    calibratedLeftVRatio: 0.50,
    calibratedFaceBox: { x: 0.5, y: 0.5, w: 0.3, h: 0.3 },

    // EMA telemetry
    emaYaw: null,
    emaPitch: null,
    emaRoll: null,
    emaGazeH: null,
    emaGazeV: null,
    emaEar: null,
    emaFaceX: null,
    emaFaceY: null,
    emaFaceWidth: null,
    emaFaceHeight: null,

    // Centralized State Machine
    proctorState: "NORMAL",
    proctorStateTime: null,
    cooldownEndTime: 0,
    recoveryStartTime: null,

    // Individual Suspicion Levels (0 to 100)
    suspicion: {
        phone: 0,
        multiplePeople: 0,
        virtualCamera: 0,
        focus: 0,
        gaze: 0,
        faceLoss: 0,
        framing: 0,
        audio: 0,
        devtools: 0,
        latency: 0
    },
    fusedSuspicion: 0,
    frameHistory: [], // Rolling history of fusedSuspicion scores for frame voting
    eventLog: [],     // Structured event logging
    lastWorkerCocoPeopleCount: 0,
    lastFaceCount: 0
};

document.addEventListener('DOMContentLoaded', async function() {
    // --- Proctoring Debug Panel Setup ---
    let debugPanel = null;
    if (typeof DEBUG_PROCTORING !== 'undefined' && DEBUG_PROCTORING) {
        debugPanel = document.createElement('div');
        debugPanel.id = 'proctor-debug-panel';
        debugPanel.style.cssText = 'position:fixed; bottom:20px; right:20px; width:340px; background:rgba(10,10,10,0.93); color:#00ff00; font-family:monospace; font-size:11px; padding:15px; border-radius:8px; border:1.5px solid #00ff00; z-index:9999; box-shadow:0 0 20px rgba(0,255,0,0.2); line-height:1.6; pointer-events:none;';
        debugPanel.innerHTML = `
            <div style="font-weight:bold; border-bottom:1px solid #00ff00; padding-bottom:5px; margin-bottom:8px; font-size:12px; display:flex; justify-content:space-between;">
                <span>PROCTOR ENGINE v4.0 (Centralized Fusion)</span>
                <span id="dbg-status" style="color:#ffcc00;">Initializing</span>
            </div>
            <div>TF Backend: <span id="dbg-backend">Pending...</span> | WebGL MP: <span id="dbg-mp-latency">N/A</span></div>
            <div>State: <span id="dbg-proctor-state" style="color:#00ff00; font-weight:bold;">NORMAL</span> | Calibration: <span id="dbg-calib-quality">N/A</span></div>
            <div style="border-top:1px dashed #444; margin:5px 0; padding-top:5px;">
                EMA Yaw: <span id="dbg-yaw">0.50</span> | Pitch: <span id="dbg-pitch">0.60</span> | Roll: <span id="dbg-roll">0.00</span>
            </div>
            <div>EMA EAR: <span id="dbg-ear">0.30</span> | GazeH: <span id="dbg-gaze-h">0.50</span> | GazeV: <span id="dbg-gaze-v">0.50</span></div>
            <div style="border-top:1px dashed #444; margin:5px 0; padding-top:5px;">
                Fused Susp: <span id="dbg-fused-susp" style="font-weight:bold;">0%</span> | Voting: <span id="dbg-voting">0%</span>
            </div>
            <div style="font-size:10px; color:#aaa;">
                Phone:<span id="dbg-susp-phone">0%</span> | Gaze:<span id="dbg-susp-gaze">0%</span> | People:<span id="dbg-susp-people">0%</span> | Framing:<span id="dbg-susp-framing">0%</span>
            </div>
            <div style="font-size:10px; color:#aaa;">
                Audio:<span id="dbg-susp-audio">0%</span> | DevTools:<span id="dbg-susp-devtools">0%</span> | Focus:<span id="dbg-susp-focus">0%</span>
            </div>
            <div style="border-top:1px dashed #444; margin:5px 0; padding-top:5px;">
                Cooldown: <span id="dbg-cooldown">N/A</span> | Recovery: <span id="dbg-recovery">N/A</span>
            </div>
            <div>Worker Latency: <span id="dbg-latency">N/A</span> | COCO Latency: <span id="dbg-coco-latency">N/A</span></div>
            <div style="border-top:1px dashed #444; margin-top:5px; padding-top:5px; color:#ff3333; font-weight:bold; word-break:break-all;">Last Event: <span id="dbg-error" style="color:#ffffff;">None</span></div>
        `;
        document.body.appendChild(debugPanel);
    }


    // ════════════════════════════════════════════
    //  Anti-Cheating: Focus / Tab / Window guards
    // ════════════════════════════════════════════
    document.addEventListener('visibilitychange', () => {
        if (AppState.isActive) {
            if (document.hidden) {
                AppState.suspicion.focus = 100;
                logProctorEvent("FOCUS", 100, AppState.proctorState, "Tab switched / hidden.");
            } else {
                AppState.suspicion.focus = 0;
            }
            centralProctorEngine();
        }
    });
    window.addEventListener('blur',  () => {
        if (AppState.isActive) {
            AppState.suspicion.focus = 100;
            logProctorEvent("FOCUS", 100, AppState.proctorState, "Window lost focus.");
            centralProctorEngine();
        }
    });
    window.addEventListener('focus', () => {
        if (AppState.isActive) {
            AppState.suspicion.focus = 0;
            centralProctorEngine();
        }
    });
    document.addEventListener('copy', (e) => { if (AppState.isActive) { e.preventDefault(); alert('Copying is disabled during the interview.'); } });
    document.addEventListener('contextmenu', (e) => { if (AppState.isActive) e.preventDefault(); });

    // ════════════════════════════════════════════
    //  Layer 5 (main): DevTools timing trap
    // ════════════════════════════════════════════
    setInterval(() => {
        if (!AppState.isActive) return;
        const t0 = performance.now();
        // eslint-disable-next-line no-debugger
        debugger;
        const elapsed = performance.now() - t0;
        if (elapsed > CONFIG.thresholds.devtoolsTimingMs) {
            AppState.suspicion.devtools = Math.min(100, AppState.suspicion.devtools + 35);
            logProctorEvent("DEVTOOLS", AppState.suspicion.devtools, AppState.proctorState, "DevTools timing threshold triggered suspicion.");
        } else {
            AppState.suspicion.devtools = Math.max(0, AppState.suspicion.devtools - 10);
        }
        centralProctorEngine();
    }, 30000);

    // ════════════════════════════════════════════
    //  Layer 1 (main): Virtual webcam label check
    //  Blocks OBS Virtual Camera, ManyCam, etc.
    // ════════════════════════════════════════════
    const VIRTUAL_CAM_PATTERNS = ['obs', 'manycam', 'xsplit', 'virtual', 'snap camera', 'droidcam', 'iriun', 'mmhmm', 'loopback', 'camo'];
    async function checkWebcamLabel() {
        try {
            const devices = await navigator.mediaDevices.enumerateDevices();
            const videoDevs = devices.filter(d => d.kind === 'videoinput');
            const label = (videoDevs[0]?.label || '').toLowerCase();
            if (DEBUG_PROCTORING) document.getElementById('dbg-webcam-label').innerText = label || 'unknown';
            const isFake = VIRTUAL_CAM_PATTERNS.some(p => label.includes(p));
            if (isFake) {
                AppState.isActive = false;
                alert('⚠️ Virtual camera detected (' + label + '). Real webcam required. Interview terminated.');
                location.href = '/dashboard';
            }
        } catch(_) {}
    }
    await checkWebcamLabel();

    // ════════════════════════════════════════════
    //  Layer 4 (main): Web Audio energy monitor
    //  Detects sustained background voices (earpiece)
    // ════════════════════════════════════════════
    AppState.audioCtx = null;
    AppState.audioAnalyser = null;
    AppState.ambientBaseline = null;
    AppState.audioViolationCount = 0;

    async function startAudioMonitor(stream) {
        try {
            AppState.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            const source = AppState.audioCtx.createMediaStreamSource(stream);
            AppState.audioAnalyser = AppState.audioCtx.createAnalyser();
            AppState.audioAnalyser.fftSize = 256;
            source.connect(AppState.audioAnalyser);
            const buf = new Uint8Array(AppState.audioAnalyser.frequencyBinCount);

            // Calibrate ambient baseline for 3 seconds
            let baselineSamples = [];
            const calibrate = setInterval(() => {
                AppState.audioAnalyser.getByteFrequencyData(buf);
                baselineSamples.push(buf.reduce((s,v)=>s+v,0)/buf.length);
                if (baselineSamples.length >= 15) {
                    clearInterval(calibrate);
                    AppState.ambientBaseline = baselineSamples.reduce((s,v)=>s+v,0)/baselineSamples.length;
                    if (DEBUG_PROCTORING) document.getElementById('dbg-audio-db').innerText = 'Baseline: ' + AppState.ambientBaseline.toFixed(1);
                    // Start monitoring
                    setInterval(() => {
                        if (!AppState.isActive) return;
                        AppState.audioAnalyser.getByteFrequencyData(buf);
                        const level = buf.reduce((s,v)=>s+v,0)/buf.length;
                        if (DEBUG_PROCTORING) document.getElementById('dbg-audio-db').innerText = level.toFixed(1) + ' (base:' + AppState.ambientBaseline.toFixed(0) + ')';
                        if (level > AppState.ambientBaseline + 18) {
                            AppState.suspicion.audio = Math.min(100, AppState.suspicion.audio + 20);
                        } else {
                            AppState.suspicion.audio = Math.max(0, AppState.suspicion.audio - 5);
                        }
                        centralProctorEngine();
                    }, 600);
                }
            }, 200);
        } catch(_) {}
    }

    // ════════════════════════════════════════════
    //  Layer 7 (main): Response latency tracker
    //  Consistently fast answers = earpiece suspect
    // ════════════════════════════════════════════
    AppState.questionDisplayTime = null;
    AppState.responseLatencies = [];

    // ════════════════════════════════════════════
    //  Heartbeat watchdog — worker must pulse every 2s
    //  If silent for 6s, flag tampering
    // ════════════════════════════════════════════
    AppState.lastHeartbeat = Date.now();
    AppState.heartbeatWatchdog = null;

    function startHeartbeatWatchdog() {
        AppState.heartbeatWatchdog = setInterval(() => {
            if (!AppState.isActive) return;
            if (Date.now() - AppState.lastHeartbeat > 6000) {
                if (DEBUG_PROCTORING) document.getElementById('dbg-error').innerText = 'HEARTBEAT LOST — worker may be disabled!';
                issueStrike('Proctoring system interrupted — possible tampering!');
                AppState.lastHeartbeat = Date.now(); // reset to avoid spam
            }
        }, 3000);
    }

    // Eagerly start downloading AI models in the background while user reads instructions
    loadDualAI();

    const rangeSlider = document.getElementById('question-count');
    const rangeValueDisplay = document.getElementById('range-value');
    if (rangeSlider && rangeValueDisplay) {
        rangeSlider.addEventListener('input', function() {
            rangeValueDisplay.textContent = this.value;
            AppState.maxQuestions = parseInt(this.value);
        });
    }

    const diffBtns = document.querySelectorAll('.difficulty-btn');
    diffBtns.forEach(btn => {
        btn.addEventListener('click', function() {
            diffBtns.forEach(b => b.classList.remove('active'));
            this.classList.add('active');
            AppState.selectedDifficulty = this.dataset.difficulty;
        });
    });

    const subjectSelect = document.getElementById('subject-select');
    const topicSelect = document.getElementById('topic-select');
    
    try {
        const [activeCurrRes, userRes] = await Promise.all([
            fetch('/api/student/curriculum'),
            fetch('/auth/info')
        ]);
        
        const data = await activeCurrRes.json();
        const activeSubjects = data.subjects || [];
        const professorName = data.last_professor || "Your Professor";

        if (activeSubjects.length > 0) {
            const latestSub = activeSubjects[activeSubjects.length - 1];
            const notifKey = `seen_update_${latestSub.name}`;
            const notificationArea = document.getElementById('notification-area');

            // --- Store notification in the bell ---
            const bellNotif = document.getElementById('bell-notification-list');
            const bellDot = document.getElementById('bell-dot');
            if (bellNotif) {
                bellNotif.innerHTML = `
                    <div style="padding: 12px 16px; font-size: 0.82rem; color: var(--text-secondary); border-bottom: 1px solid var(--border-light);">
                        <div style="font-weight: 600; color: var(--text-primary); margin-bottom: 4px;">
                            <i class="fas fa-unlock-alt me-1"></i> Subject Unlocked
                        </div>
                        <div>Prof. <strong>${professorName}</strong> unlocked <strong>${latestSub.name}</strong> for your section.</div>
                    </div>`;
            }

            // Only show the inline banner if not yet dismissed
            if (notificationArea && !localStorage.getItem(notifKey)) {
                // Mark as seen immediately — won't show again on return
                localStorage.setItem(notifKey, '1');
                notificationArea.innerHTML = `
                    <div style="
                        display: flex; align-items: flex-start; gap: 12px;
                        background: var(--md-surface-container);
                        border: 1px solid var(--border-light);
                        border-radius: 10px;
                        padding: 14px 16px;
                        margin-bottom: 20px;
                        font-size: 0.85rem;
                    ">
                        <i class="fas fa-unlock-alt" style="color: var(--text-secondary); margin-top: 2px; flex-shrink: 0;"></i>
                        <div style="flex: 1; color: var(--text-secondary);">
                            Prof. <span style="color: var(--text-primary); font-weight: 600;">${professorName}</span>
                            has unlocked
                            <span style="color: var(--text-primary); font-weight: 600;">${latestSub.name}</span>
                            for your section.
                        </div>
                        <button onclick="document.getElementById('notification-area').innerHTML=''"
                            style="background:none; border:none; color: var(--text-tertiary); cursor:pointer; font-size: 1rem; padding: 0; line-height: 1; flex-shrink: 0;">&times;</button>
                    </div>`;
            }

            subjectSelect.innerHTML = '<option value="" disabled selected>Choose unlocked subject...</option>';
            activeSubjects.forEach(sub => {
                let opt = document.createElement('option');
                opt.value = sub.name; opt.textContent = sub.name;
                subjectSelect.appendChild(opt);
            });
        }

        subjectSelect.addEventListener('change', () => {
            topicSelect.disabled = false;
            topicSelect.innerHTML = '<option value="" disabled selected>Select topic/unit...</option>';
            const selected = activeSubjects.find(x => x.name === subjectSelect.value);
            if (selected) {
                selected.topics.forEach(t => {
                    let opt = document.createElement('option');
                    opt.value = t.id;
                    opt.textContent = t.name;
                    opt.dataset.name = t.name;  // store name for AppState.currentTopic
                    topicSelect.appendChild(opt);
                });
            }
        });
    } catch(e) { console.error("Curriculum Load Error", e); }

    document.getElementById('start-interview').addEventListener('click', async (e) => {
        e.preventDefault();
        if (!subjectSelect.value || !topicSelect.value) return alert("Select topic first!");
        
        // --- NEW: Request Camera/Mic Permissions Before Starting ---
        try {
            const tempStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
            // Permission granted, close the stream for now until the interview officially starts
            tempStream.getTracks().forEach(track => track.stop());
        } catch (err) {
            // If they click 'Block', show a polite error popup and stop execution
            alert("⚠️ Please enable your camera and microphone in the browser settings to continue your Mock Interview.");
            return; 
        }
        
        // Use topic name (not id) for AI question context
        const selectedTopicOpt = topicSelect.options[topicSelect.selectedIndex];
        const topicName = selectedTopicOpt ? (selectedTopicOpt.dataset.name || selectedTopicOpt.textContent) : topicSelect.value;
        AppState.currentTopic = `${subjectSelect.value}: ${topicName}`;
        AppState.currentSessionId = crypto.randomUUID ? crypto.randomUUID() : ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
        AppState.sessionQuestions = []; // Reset for new session
        
        document.getElementById('interview-form').style.display = 'none';
        document.getElementById('interview-loading').style.display = 'block';
        
        // Wait for eager loader to finish if it hasn't already
        const checkReady = setInterval(() => {
            if (AppState.isAIReady) {
                clearInterval(checkReady);
                AppState.isActive = true;
                document.body.classList.add('interview-active');
                fetchNextQuestion();
            }
        }, 500);
    });
});

function updateMultiplePeopleTimer(hasMultiplePeople, now) {
    if (hasMultiplePeople) {
        if (!AppState.multiplePeopleStartTime) {
            AppState.multiplePeopleStartTime = now;
        }
        const elapsed = now - AppState.multiplePeopleStartTime;
        if (elapsed >= 1000) {
            issueStrike("Multiple people detected!");
            AppState.multiplePeopleStartTime = null;
        }
        return true;
    } else {
        AppState.multiplePeopleStartTime = null;
        return false;
    }
}

async function loadDualAI() {
    try {
        if (!window.Worker) {
            console.error("Web Workers not supported. Cannot run proctoring.");
            AppState.isAIReady = true; // Skip proctoring if totally unsupported
            return;
        }

        // --- 1. Load MediaPipe FaceLandmarker ---
        try {
            const vision = await FilesetResolver.forVisionTasks(
                "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/wasm"
            );
            AppState.faceLandmarker = await FaceLandmarker.createFromOptions(vision, {
                baseOptions: {
                    modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/latest/face_landmarker.task",
                    delegate: "GPU"
                },
                runningMode: "VIDEO",
                numFaces: 1
            });
            console.log("[MediaPipe] FaceLandmarker initialized successfully.");
        } catch (mpErr) {
            console.error("[MediaPipe] FaceLandmarker initialization failed:", mpErr);
        }

        // --- 2. Load Proctor Worker ---
        AppState.proctorWorker = new Worker('/static/js/proctor_worker.js?v=' + Date.now());
        
        AppState.proctorWorker.onmessage = (e) => {
            const { type, violation, msg, duration, error, tfBackend, faceModelLoaded, landmarksLoaded, cocoSsdLoaded, diagnostics, intervalMs } = e.data;

            // Heartbeat pulse from worker — reset watchdog
            if (type === 'HEARTBEAT') {
                AppState.lastHeartbeat = Date.now();
                return;
            }

            // Adaptive interval: worker tells main thread to slow/speed up frame capture
            if (type === 'ADAPT_INTERVAL') {
                clearInterval(AppState.proctorInterval);
                const videoEl = document.getElementById('proctor-video');
                if (videoEl) startProctoringLoop(videoEl, intervalMs);
                if (DEBUG_PROCTORING) document.getElementById('dbg-interval').innerText = intervalMs + 'ms';
                return;
            }

            if (type === 'TRACE') {
                if (DEBUG_PROCTORING) {
                    console.log('[TRACE]', e.data.step);
                    const el = document.getElementById('dbg-error'); if (el) el.innerText = e.data.step;
                }
            } else if (type === 'READY') {
                AppState.isAIReady = true;
                startHeartbeatWatchdog();
                if (DEBUG_PROCTORING) {
                    const s = document.getElementById('dbg-status');
                    if (s) { s.innerText = 'Ready ✅'; s.style.color = '#00ff00'; }
                    document.getElementById('dbg-backend').innerText = 'WebGL (GPU)';
                    document.getElementById('dbg-face-model').innerText = AppState.faceLandmarker ? '✅' : '❌';
                    document.getElementById('dbg-landmark-model').innerText = AppState.faceLandmarker ? '✅' : '❌';
                    document.getElementById('dbg-coco-ssd').innerText = cocoSsdLoaded ? '✅' : '❌';
                }
            } else if (type === 'RESULT') {
                // Adaptive Resolution Check
                if (duration > 250 && AppState.currentRenderScale > 0.3) {
                    AppState.currentRenderScale = Math.max(0.3, AppState.currentRenderScale - 0.1);
                    console.warn(`Proctoring lagging (${duration}ms). Degrading resolution scale to ${AppState.currentRenderScale.toFixed(2)}`);
                } else if (duration < 100 && AppState.currentRenderScale < 1.0) {
                    AppState.currentRenderScale = Math.min(1.0, AppState.currentRenderScale + 0.05);
                }

                if (DEBUG_PROCTORING) {
                    const statusEl = document.getElementById('dbg-status');
                    if (statusEl && statusEl.innerText === 'Initializing') {
                        statusEl.innerText = 'Ready ✅'; statusEl.style.color = '#00ff00';
                    }
                    if (diagnostics) {
                        const beEl = document.getElementById('dbg-backend');
                        if (beEl && (beEl.innerText === 'Pending...' || beEl.innerText === 'unknown')) beEl.innerText = 'WebGL (GPU)';
                        
                        if (document.getElementById('dbg-coco-latency')) document.getElementById('dbg-coco-latency').innerText = (diagnostics.cocoLatency || '0') + ' ms';
                        if (document.getElementById('dbg-latency')) document.getElementById('dbg-latency').innerText = duration.toFixed(1) + ' ms';
                    }
                }

                if (diagnostics) {
                    const phoneConf = diagnostics.phoneConfidence || 0;
                    if (phoneConf > 0.20) {
                        AppState.suspicion.phone = Math.min(100, AppState.suspicion.phone + 35);
                    } else {
                        AppState.suspicion.phone = Math.max(0, AppState.suspicion.phone - 15);
                    }

                    if (diagnostics.isStatic) {
                        AppState.suspicion.virtualCamera = Math.min(100, AppState.suspicion.virtualCamera + 20);
                    } else {
                        AppState.suspicion.virtualCamera = Math.max(0, AppState.suspicion.virtualCamera - 10);
                    }

                    const faceCount = AppState.lastFaceCount || 0;
                    const cocoPersons = diagnostics.cocoPeopleCount || 0;
                    const maxPeople = Math.max(faceCount, cocoPersons);
                    
                    if (maxPeople > 1) {
                        AppState.suspicion.multiplePeople = Math.min(100, AppState.suspicion.multiplePeople + 15);
                    } else {
                        AppState.suspicion.multiplePeople = Math.max(0, AppState.suspicion.multiplePeople - 10);
                    }
                    
                    AppState.lastWorkerCocoPeopleCount = cocoPersons;
                }

                centralProctorEngine();
            } else if (type === 'ERROR') {
                console.error('Worker Error:', error);
                if (DEBUG_PROCTORING) {
                    const s = document.getElementById('dbg-status'); if (s) { s.innerText = 'Error'; s.style.color = '#ff3333'; }
                    const el = document.getElementById('dbg-error'); if (el) el.innerText = `${error.operation}: ${error.message}`;
                }
                AppState.isAIReady = true;
            }
        };

        AppState.proctorWorker.onerror = (err) => {
            console.error("Worker Global Error:", err);
            AppState.isAIReady = true; // Unblock interview if worker completely dies
        };

        AppState.proctorWorker.postMessage({ type: 'INIT' });

        // Fallback: If AI fails to load within 8 seconds, let the interview proceed without proctoring
        setTimeout(() => {
            if (!AppState.isAIReady) {
                console.warn("AI Proctoring initialization timed out. Bypassing.");
                AppState.isAIReady = true;
            }
        }, 8000);

    } catch (err) { 
        console.error("AI Worker Load Failure", err); 
        AppState.isAIReady = true; 
    }
}


// Redundant violation overlay functions removed. All UI changes driven by centralProctorEngine.

// Helper for distance calculation
function dist(p1, p2) {
    return Math.sqrt((p1.x - p2.x) ** 2 + (p1.y - p2.y) ** 2);
}

// Helper to check duration-based violations
function updateMainStateTime(key, isDetected, thresholdMs) {
    const now = performance.now();
    if (isDetected) {
        if (!AppState.firstDetected[key]) {
            AppState.firstDetected[key] = now;
            return false;
        }
        return (now - AppState.firstDetected[key]) >= thresholdMs;
    } else {
        AppState.firstDetected[key] = null;
        return false;
    }
}

async function startProctoringLoop(videoElement, intervalMs = 100) {
    if (AppState.proctorInterval) clearInterval(AppState.proctorInterval);
    
    AppState.proctorInterval = setInterval(async () => {
        if (!AppState.isActive || !AppState.proctorWorker) return;
        
        try {
            const renderWidth  = Math.floor(videoElement.videoWidth  * AppState.currentRenderScale);
            const renderHeight = Math.floor(videoElement.videoHeight * AppState.currentRenderScale);
            if (renderWidth === 0 || renderHeight === 0) return;

            let faceDetected = false;
            let minX = 0, maxX = 0, minY = 0, maxY = 0;
            let mpLatency = 0;
            let yaw = 0.50, pitch = 0.60, roll = 0.00, ear = 0.30;
            let gaze_h = 0.50, gaze_v = 0.50;

            const now = performance.now();

            // Run MediaPipe FaceLandmarker directly on the HTMLVideoElement
            if (AppState.faceLandmarker) {
                const mpStart = performance.now();
                const results = AppState.faceLandmarker.detectForVideo(videoElement, performance.now());
                mpLatency = performance.now() - mpStart;
                
                if (DEBUG_PROCTORING && document.getElementById('dbg-mp-latency')) {
                    document.getElementById('dbg-mp-latency').innerText = mpLatency.toFixed(1) + ' ms';
                }

                if (results && results.faceLandmarks && results.faceLandmarks.length > 0) {
                    faceDetected = true;
                    AppState.lastFaceCount = results.faceLandmarks.length;
                    const landmarks = results.faceLandmarks[0];

                    // Find bounding box for face (to send to worker for ear/cheek crop matching)
                    minX = 1; maxX = 0; minY = 1; maxY = 0;
                    for (const lm of landmarks) {
                        if (lm.x < minX) minX = lm.x;
                        if (lm.x > maxX) maxX = lm.x;
                        if (lm.y < minY) minY = lm.y;
                        if (lm.y > maxY) maxY = lm.y;
                    }

                    const nose = landmarks[1];
                    const leftCheek = landmarks[234];
                    const rightCheek = landmarks[454];
                    const forehead = landmarks[10];
                    const chin = landmarks[152];

                    // Head Yaw/Pitch/Roll
                    const cheekWidth = rightCheek.x - leftCheek.x;
                    yaw = cheekWidth > 0 ? (nose.x - leftCheek.x) / cheekWidth : 0.50;

                    const faceHeight = chin.y - forehead.y;
                    pitch = faceHeight > 0 ? (nose.y - forehead.y) / faceHeight : 0.60;

                    roll = Math.atan2(landmarks[263].y - landmarks[33].y, landmarks[263].x - landmarks[33].x);

                    // Eye Openness (EAR)
                    const leftEAR  = (dist(landmarks[160], landmarks[144]) + dist(landmarks[158], landmarks[153])) / (2 * dist(landmarks[33], landmarks[133]));
                    const rightEAR = (dist(landmarks[385], landmarks[380]) + dist(landmarks[387], landmarks[373])) / (2 * dist(landmarks[362], landmarks[263]));
                    ear = (leftEAR + rightEAR) / 2;

                    // Horizontal Eye Gaze (Iris)
                    const left_dist_inner = Math.abs(landmarks[468].x - landmarks[133].x);
                    const left_dist_outer = Math.abs(landmarks[468].x - landmarks[33].x);
                    const left_ratio = left_dist_inner + left_dist_outer > 0 ? left_dist_inner / (left_dist_inner + left_dist_outer) : 0.50;
                    const right_dist_inner = Math.abs(landmarks[473].x - landmarks[263].x);
                    const right_dist_outer = Math.abs(landmarks[473].x - landmarks[362].x);
                    const right_ratio = right_dist_inner + right_dist_outer > 0 ? right_dist_inner / (right_dist_inner + right_dist_outer) : 0.50;
                    gaze_h = (left_ratio + right_ratio) / 2;

                    // Vertical Eye Gaze (Iris)
                    const left_dist_upper = Math.abs(landmarks[468].y - landmarks[159].y);
                    const left_dist_lower = Math.abs(landmarks[468].y - landmarks[145].y);
                    const left_v_ratio = left_dist_upper + left_dist_lower > 0 ? left_dist_upper / (left_dist_upper + left_dist_lower) : 0.50;
                    const right_dist_upper = Math.abs(landmarks[473].y - landmarks[386].y);
                    const right_dist_lower = Math.abs(landmarks[473].y - landmarks[374].y);
                    const right_v_ratio = right_dist_upper + right_dist_lower > 0 ? right_dist_upper / (right_dist_upper + right_dist_lower) : 0.50;
                    gaze_v = (left_v_ratio + right_v_ratio) / 2;

                    // Apply Exponential Moving Average (EMA) Telemetry Smoothing
                    AppState.emaYaw = applyEma(yaw, AppState.emaYaw, CONFIG.smoothing.alphaTelemetry);
                    AppState.emaPitch = applyEma(pitch, AppState.emaPitch, CONFIG.smoothing.alphaTelemetry);
                    AppState.emaRoll = applyEma(roll, AppState.emaRoll, CONFIG.smoothing.alphaTelemetry);
                    AppState.emaGazeH = applyEma(gaze_h, AppState.emaGazeH, CONFIG.smoothing.alphaTelemetry);
                    AppState.emaGazeV = applyEma(gaze_v, AppState.emaGazeV, CONFIG.smoothing.alphaTelemetry);
                    AppState.emaEar = applyEma(ear, AppState.emaEar, CONFIG.smoothing.alphaTelemetry);

                    const faceX = minX;
                    const faceY = minY;
                    const faceW = maxX - minX;
                    const faceH = maxY - minY;
                    AppState.emaFaceX = applyEma(faceX, AppState.emaFaceX, CONFIG.smoothing.alphaTelemetry);
                    AppState.emaFaceY = applyEma(faceY, AppState.emaFaceY, CONFIG.smoothing.alphaTelemetry);
                    AppState.emaFaceWidth = applyEma(faceW, AppState.emaFaceWidth, CONFIG.smoothing.alphaTelemetry);
                    AppState.emaFaceHeight = applyEma(faceH, AppState.emaFaceHeight, CONFIG.smoothing.alphaTelemetry);

                    // --- Calibration Phase (3-5 seconds stable check) ---
                    if (!AppState.isCalibrated) {
                        processCalibration({
                            yaw, pitch, roll, gaze_h, gaze_v,
                            face_x: faceX, face_y: faceY, face_w: faceW, face_h: faceH
                        });
                        // Clear suspicions during calibration
                        for (const k in AppState.suspicion) {
                            AppState.suspicion[k] = 0;
                        }
                    } else {
                        // --- Slow Adaptive Baseline Drift Correction ---
                        AppState.calibratedYaw = applyEma(AppState.emaYaw, AppState.calibratedYaw, CONFIG.smoothing.alphaDrift);
                        AppState.calibratedPitch = applyEma(AppState.emaPitch, AppState.calibratedPitch, CONFIG.smoothing.alphaDrift);
                        AppState.calibratedRoll = applyEma(AppState.emaRoll, AppState.calibratedRoll, CONFIG.smoothing.alphaDrift);
                        AppState.calibratedLeftRatio = applyEma(AppState.emaGazeH, AppState.calibratedLeftRatio, CONFIG.smoothing.alphaDrift);
                        AppState.calibratedLeftVRatio = applyEma(AppState.emaGazeV, AppState.calibratedLeftVRatio, CONFIG.smoothing.alphaDrift);
                        AppState.calibratedFaceBox.x = applyEma(AppState.emaFaceX, AppState.calibratedFaceBox.x, CONFIG.smoothing.alphaDrift);
                        AppState.calibratedFaceBox.y = applyEma(AppState.emaFaceY, AppState.calibratedFaceBox.y, CONFIG.smoothing.alphaDrift);
                        AppState.calibratedFaceBox.w = applyEma(AppState.emaFaceWidth, AppState.calibratedFaceBox.w, CONFIG.smoothing.alphaDrift);
                        AppState.calibratedFaceBox.h = applyEma(AppState.emaFaceHeight, AppState.calibratedFaceBox.h, CONFIG.smoothing.alphaDrift);

                        // --- Gaze Suspicion with Dead Zones & Speech Compensation ---
                        const yawDev = Math.max(0, Math.abs(AppState.emaYaw - AppState.calibratedYaw) - CONFIG.deadZones.yaw);
                        const rollDev = Math.max(0, Math.abs(AppState.emaRoll - AppState.calibratedRoll) - CONFIG.deadZones.roll);
                        
                        let pitchDev = 0;
                        if (AppState.emaPitch < AppState.calibratedPitch) {
                            pitchDev = Math.max(0, (AppState.calibratedPitch - AppState.emaPitch) - CONFIG.deadZones.pitchUp);
                        } else {
                            pitchDev = Math.max(0, (AppState.emaPitch - AppState.calibratedPitch) - CONFIG.deadZones.pitchDown);
                        }

                        const gazeHDev = Math.max(0, Math.abs(AppState.emaGazeH - AppState.calibratedLeftRatio) - CONFIG.deadZones.gazeH);
                        let gazeVDev = 0;
                        if (AppState.emaGazeV < AppState.calibratedLeftVRatio) {
                            gazeVDev = Math.max(0, (AppState.calibratedLeftVRatio - AppState.emaGazeV) - CONFIG.deadZones.gazeVUp);
                        } else {
                            gazeVDev = Math.max(0, (AppState.emaGazeV - AppState.calibratedLeftVRatio) - CONFIG.deadZones.gazeVDown);
                        }

                        // Speech compensation reduces sensitivity by 40% when speech is listening or active
                        let speechComp = 1.0;
                        if (typeof recognition !== 'undefined' && recognition && AppState.isActive) {
                            speechComp = 0.6;
                        }

                        const scaledYawDev = yawDev * speechComp;
                        const scaledPitchDev = pitchDev * speechComp;
                        const scaledGazeHDev = gazeHDev * speechComp;
                        const scaledGazeVDev = gazeVDev * speechComp;

                        const irisScore = Math.max(Math.min(1.0, scaledGazeHDev / 0.15), Math.min(1.0, scaledGazeVDev / 0.15));
                        const headScore = Math.max(Math.min(1.0, scaledYawDev / 0.15), Math.min(1.0, scaledPitchDev / 0.15), Math.min(1.0, rollDev / 0.20));
                        const overallGazeScore = Math.max(irisScore, headScore);
                        AppState.suspicion.gaze = Math.round(overallGazeScore * 100);

                        // --- Relative Framing Suspicion ---
                        let framingIssue = false;
                        const baseBox = AppState.calibratedFaceBox;
                        if (AppState.emaFaceWidth > baseBox.w * 1.5) framingIssue = true;
                        else if (AppState.emaFaceWidth < baseBox.w * 0.5) framingIssue = true;
                        else if (Math.abs(AppState.emaFaceX - baseBox.x) > 0.25) framingIssue = true;
                        else if (Math.abs(AppState.emaFaceY - baseBox.y) > 0.25) framingIssue = true;

                        if (framingIssue) {
                            AppState.suspicion.framing = Math.min(100, AppState.suspicion.framing + 4); // ~2.5 seconds triggers strike
                        } else {
                            AppState.suspicion.framing = Math.max(0, AppState.suspicion.framing - 8);
                        }
                    }

                    // Decay faceLoss suspicion
                    AppState.suspicion.faceLoss = Math.max(0, AppState.suspicion.faceLoss - 10);

                    // Update local debug indicators
                    if (DEBUG_PROCTORING) {
                        if (document.getElementById('dbg-yaw')) document.getElementById('dbg-yaw').innerText = AppState.emaYaw.toFixed(2);
                        if (document.getElementById('dbg-pitch')) document.getElementById('dbg-pitch').innerText = AppState.emaPitch.toFixed(2);
                        if (document.getElementById('dbg-roll')) document.getElementById('dbg-roll').innerText = AppState.emaRoll.toFixed(2);
                        if (document.getElementById('dbg-ear')) document.getElementById('dbg-ear').innerText = AppState.emaEar.toFixed(2);
                        if (document.getElementById('dbg-gaze-h')) document.getElementById('dbg-gaze-h').innerText = AppState.emaGazeH.toFixed(2);
                        if (document.getElementById('dbg-gaze-v')) document.getElementById('dbg-gaze-v').innerText = AppState.emaGazeV.toFixed(2);
                    }
                } else {
                    faceDetected = false;
                    AppState.lastFaceCount = 0;
                }
            } else {
                faceDetected = false;
                AppState.lastFaceCount = 0;
            }

            // Face loss check (builds up continuously over 4-5 seconds)
            if (!faceDetected) {
                if (AppState.isCalibrated) {
                    AppState.suspicion.faceLoss = Math.min(100, AppState.suspicion.faceLoss + 2.5); // 40 frames (~4.0 seconds) to build to 100%
                }
            }

            // Tab focus checking
            const isTabHidden = document.hidden || !document.hasFocus();
            if (isTabHidden) {
                AppState.suspicion.focus = Math.min(100, AppState.suspicion.focus + 35);
            } else {
                AppState.suspicion.focus = Math.max(0, AppState.suspicion.focus - 15);
            }

            // Trigger central strike engine calculations
            centralProctorEngine();

            // Generate imageBitmap and post message to worker
            const imageBitmap = await createImageBitmap(videoElement, {
                resizeWidth: renderWidth, resizeHeight: renderHeight, resizeQuality: 'low'
            });

            // Cascade scheduling: Immediately trigger COCO object detection if any suspicion exists
            const immediateCoco = (gazeScore < 70) || !faceDetected || (faceDetected && results.faceLandmarks.length > 1) || (minX < 0.05 || maxX > 0.95);
            
            AppState.proctorWorker.postMessage(
                { 
                    type: 'PROCESS_FRAME', 
                    data: { 
                        imageBitmap, 
                        width: renderWidth, 
                        height: renderHeight,
                        immediateCoco,
                        mainDiagnostics: {
                            facesCount: faceDetected ? results.faceLandmarks.length : 0,
                            landmarksPresent: faceDetected ? 'Yes' : 'No',
                            yawValue: yaw.toFixed(2),
                            pitchValue: pitch.toFixed(2),
                            rollValue: roll.toFixed(2),
                            earValue: ear.toFixed(2),
                            gazeDirection: gazeMsg,
                            isGazeViolation: gazeViolation,
                            isEyesClosed: ear < 0.16,
                            isNoFace: !faceDetected,
                            faceBox: faceDetected ? {
                                x: minX,
                                y: minY,
                                width: maxX - minX,
                                height: maxY - minY
                            } : null
                        }
                    } 
                },
                [imageBitmap]
            );

        } catch (err) { 
            console.error('Frame capture or MediaPipe error:', err); 
        }
    }, intervalMs);
}

function issueStrike(reason) {
    executeProctorStrike();
}

async function fetchNextQuestion() {
    if (AppState.currentQuestionIndex >= AppState.maxQuestions) return endInterview();
    try {
        const res = await fetch('/api/interview/ask', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ 
                topic: AppState.currentTopic, 
                difficulty: AppState.selectedDifficulty,
                asked_questions: AppState.sessionQuestions // Send the history
            })
        });
        
        if (!res.ok) {
            console.error("Backend error");
            AppState.currentQuestionText = "Error fetching question. Please retry.";
        } else {
            const data = await res.json();
            AppState.currentQuestionText = data.question || "No question received.";
            AppState.sessionQuestions.push(AppState.currentQuestionText); // Track the new question
        }

        document.getElementById('interview-loading').style.display = 'none';
        document.getElementById('interview-active-ui').classList.remove('d-none');
        showActiveUI();
    } catch (e) { console.error("Fetch Q Error", e); }
}

function showActiveUI() {
    const activeUI = document.getElementById('interview-active-ui');
    activeUI.innerHTML = `
      <div class="container-fluid p-0 m-0 w-100 d-flex flex-column align-items-center justify-content-start" style="height: calc(100vh - 180px); max-height: 800px; max-width: 1400px; margin: 0 auto; overflow: hidden;">
          <!-- Top: Flexible Video Feed -->
          <div class="position-relative w-100 bg-dark rounded-4 overflow-hidden shadow-lg mb-3" style="flex: 1 1 50%; max-height: 55vh; min-height: 200px; border: 2px solid var(--border-light); display: flex; align-items: center; justify-content: center;">
              <video id="proctor-video" autoplay muted playsinline class="w-100 h-100 object-fit-cover" style="transform: scaleX(-1);"></video>
              <div id="violation-overlay" class="position-absolute inset-0 d-none d-flex align-items-center justify-content-center" style="background: rgba(255,0,0,0.5); z-index: 5; top: 0; left: 0; right: 0; bottom: 0;">
                 <h3 id="violation-msg" class="text-white fw-bold">Warning</h3>
              </div>
              <div class="position-absolute top-0 start-0 p-3" style="z-index: 10;">
                  <span class="badge bg-danger fs-6 shadow">Strikes: <span id="strike-count">${AppState.strikes}</span>/3</span>
              </div>
          </div>
          
          <!-- Bottom: Controls & Text -->
          <div class="w-100 bg-card rounded-4 shadow-sm p-3 text-center d-flex flex-column flex-shrink-0" style="border: 1px solid var(--border-light); max-height: 35vh; overflow-y: auto;">
              <div class="d-flex justify-content-between align-items-center mb-2 flex-shrink-0">
                  <span class="badge bg-primary px-3 py-2 fs-6">Q ${AppState.currentQuestionIndex+1} / ${AppState.maxQuestions}</span>
                  <div id="mic-status-icon" class="mic-circle" style="width: 50px; height: 50px; border-radius: 50%; background: var(--bg-secondary); display: flex; align-items: center; justify-content: center; font-size: 1.2rem; transition: 0.3s;"><i class="fas fa-microphone"></i></div>
                  <div style="width: 80px;"></div> <!-- Spacer to center mic -->
              </div>
              
              <h4 id="display-question-text" class="text-primary mb-2 fw-bold flex-shrink-0" style="line-height: 1.4;">${AppState.currentQuestionText}</h4>
              <p id="system-status-text" class="fw-500 text-muted fs-6 mb-2 flex-shrink-0">AI is speaking...</p>
              
              <div id="live-feedback-area" class="d-none p-2 rounded text-start mx-auto w-100 flex-shrink-0" style="max-width: 800px; background: rgba(56, 189, 248, 0.05); border-left: 4px solid var(--primary);">
                 <div class="d-flex justify-content-between align-items-center mb-1">
                     <h6 class="text-primary mb-0"><i class="fas fa-robot me-2"></i>AI Feedback</h6>
                     <span class="badge bg-success text-white fs-6" id="live-score">Score: 0/10</span>
                 </div>
                 <p id="live-feedback-text" class="small mb-0 font-italic text-secondary"></p>
              </div>
              
              <div id="transcript-box" class="transcript-box mt-2 p-2 rounded shadow-inner small overflow-auto text-start mx-auto w-100 flex-shrink-0" style="display:none; max-width: 800px; font-style: italic; border: 1px solid var(--border-light); background: var(--md-surface-container); max-height: 120px;"></div>
          </div>
      </div>
    `;

    // Try video+audio (needed for earpiece detection).
    // If audio fails (already in use by SpeechRecognition, or denied), fall back to video-only.
    async function acquireStream() {
        try {
            return await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        } catch (audioErr) {
            console.warn('Audio stream failed, falling back to video-only:', audioErr.message);
            try {
                return await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            } catch (videoErr) {
                return null;
            }
        }
    }

    acquireStream().then(async stream => {
        if (!stream) {
            alert('⚠️ Camera access is required. Please allow camera access and try again.');
            endInterview();
            return;
        }
        AppState.localStream = stream;
        const vid = document.getElementById('proctor-video');
        if (vid) { vid.srcObject = stream; startProctoringLoop(vid); }
        // Start audio energy monitor only if we got an audio track
        const hasAudio = stream.getAudioTracks().length > 0;
        if (hasAudio) startAudioMonitor(stream);
        else if (DEBUG_PROCTORING) document.getElementById('dbg-audio-db').innerText = 'No audio track';
        
        // --- Prompt and start screen recording ---
        try {
            await startScreenRecording();
        } catch (screenErr) {
            console.error("Screen recording access denied or failed:", screenErr);
            alert('⚠️ Screen sharing access is required for proctoring. The interview will be terminated.');
            endInterview();
            return;
        }

        // Record when first question is shown for response latency tracking
        AppState.questionDisplayTime = performance.now();
    });

    let screenRecorder = null;
    let screenStream = null;
    let chunkIndex = 0;

    async function startScreenRecording() {
        if (screenRecorder) return;
        screenStream = await navigator.mediaDevices.getDisplayMedia({
            video: { displaySurface: "monitor" },
            audio: false
        });
        
        screenStream.getVideoTracks()[0].onended = () => {
            alert("⚠️ Screen sharing was stopped! Proctoring policy violation. Interview terminated.");
            endInterview();
        };
        
        chunkIndex = 0;
        let options = { mimeType: 'video/webm; codecs=vp9' };
        if (!MediaRecorder.isTypeSupported(options.mimeType)) {
            options = { mimeType: 'video/webm; codecs=vp8' };
            if (!MediaRecorder.isTypeSupported(options.mimeType)) {
                options = { mimeType: 'video/webm' };
                if (!MediaRecorder.isTypeSupported(options.mimeType)) {
                    options = {};
                }
            }
        }
        
        screenRecorder = new MediaRecorder(screenStream, options);
        screenRecorder.ondataavailable = async (event) => {
            if (event.data && event.data.size > 0) {
                uploadScreenChunk(event.data, chunkIndex++);
            }
        };
        screenRecorder.start(5000);
        console.log("Screen recording started with 5-second segments.");
    }

    async function uploadScreenChunk(blob, index) {
        const formData = new FormData();
        formData.append("chunk", blob, `chunk_${index}.webm`);
        formData.append("session_id", AppState.currentSessionId);
        formData.append("chunk_index", index);
        
        try {
            const response = await fetch("/api/interview/upload-screen-chunk", {
                method: "POST",
                body: formData
            });
            const result = await response.json();
            if (DEBUG_PROCTORING) {
                console.log(`[Screen Recording] Uploaded chunk ${index}:`, result);
            }
        } catch (err) {
            console.error(`[Screen Recording] Failed to upload chunk ${index}:`, err);
        }
    }

    window.stopScreenRecording = function() {
        if (screenRecorder && screenRecorder.state !== "inactive") {
            try { screenRecorder.stop(); } catch(e){}
        }
        if (screenStream) {
            screenStream.getTracks().forEach(track => track.stop());
        }
        screenRecorder = null;
        screenStream = null;
    };

    speak(AppState.currentQuestionText, () => startListening());
}

async function speak(text, callback) {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.onend = callback;
    window.speechSynthesis.speak(u);
}

function startListening() {
    const micIcon = document.getElementById('mic-status-icon');
    const statusText = document.getElementById('system-status-text');
    const transcriptBox = document.getElementById('transcript-box');
    
    micIcon.classList.add('mic-listening');
    statusText.innerText = "Listening... Speak now.";
    
    try {
        recognition = new (window.SpeechRecognition || window.webkitSpeechRecognition)();
        recognition.continuous = true;
        recognition.interimResults = true;
        totalSpeech = "";
        recognition.onresult = (e) => {
            clearTimeout(silenceTimer);
            transcriptBox.style.display = 'block';
            let interim = "";
            for (let i = e.resultIndex; i < e.results.length; i++) {
                if (e.results[i].isFinal) totalSpeech += e.results[i][0].transcript + " ";
                else interim = e.results[i][0].transcript;
            }
            transcriptBox.innerHTML = `<strong>You:</strong> "${totalSpeech + interim}"`;
            silenceTimer = setTimeout(() => {
                if ((totalSpeech + interim).trim().length > 3) {
                    recognition.stop();
                    submitAnswer(totalSpeech + interim);
                }
            }, 5000);
        };
        recognition.onerror = (e) => {
            console.error("Speech recognition error:", e.error);
            if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'network') {
                statusText.innerHTML = "<span class='text-danger'>Browser blocked Speech API. (If using Brave, use Chrome or enable Speech API in settings).</span>";
            }
        };
        recognition.start();
    } catch (err) { statusText.innerText = "Mic Error."; }
}

async function submitAnswer(ans) {
    // ── Layer 7: Response latency check ──
    if (AppState.questionDisplayTime) {
        const latency = (performance.now() - AppState.questionDisplayTime) / 1000;
        AppState.responseLatencies.push(latency);
        if (DEBUG_PROCTORING) document.getElementById('dbg-resp-latency').innerText = latency.toFixed(1) + 's';
        // If last 3 answers all < 2.5s, highly suspicious
        if (AppState.responseLatencies.length >= 3) {
            const last3 = AppState.responseLatencies.slice(-3);
            if (last3.every(l => l < 2.5)) {
                issueStrike('Unusually fast responses — possible earpiece or pre-written answers!');
            }
        }
    }

    const statusText = document.getElementById('system-status-text');
    document.getElementById('mic-status-icon').classList.remove('mic-listening');
    statusText.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Analyzing...`;
    try {
        const res = await fetch('/api/interview/evaluate', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ 
                topic: AppState.currentTopic, question: AppState.currentQuestionText, 
                answer: ans, difficulty: AppState.selectedDifficulty, 
                session_id: AppState.currentSessionId 
            })
        });
        const data = await res.json();
        AppState.globalTotalScore += data.score;
        AppState.interviewFeedback.push({ question: AppState.currentQuestionText, answer: ans, score: data.score, feedback: data.feedback });

        document.getElementById('live-score').innerText = `Score: ${data.score}/10`;
        document.getElementById('live-feedback-text').innerText = data.feedback;
        document.getElementById('live-feedback-area').classList.remove('d-none');
        
        statusText.innerHTML = `<span class="text-success fw-bold">Last Score: ${data.score}/10</span>`;

        speak(`Score ${data.score}. ${data.feedback}`, () => {
            AppState.questionDisplayTime = performance.now(); // reset for next question
            setTimeout(() => { AppState.currentQuestionIndex++; fetchNextQuestion(); }, 1500);
        });
    } catch (e) {
        AppState.questionDisplayTime = performance.now();
        setTimeout(() => { AppState.currentQuestionIndex++; fetchNextQuestion(); }, 1500);
    }
}

async function endInterview() {
    AppState.isActive = false;
    document.body.classList.remove('interview-active');
    clearInterval(AppState.proctorInterval);
    const videoStream = document.getElementById('proctor-video')?.srcObject;
    if (videoStream) videoStream.getTracks().forEach(track => track.stop());
    if (typeof stopScreenRecording === 'function') stopScreenRecording();

    const ui = document.getElementById('interview-active-ui');
    ui.innerHTML = `
        <div class="text-center p-5 animate__animated animate__zoomIn">
            <div class="trophy-icon mb-3"><i class="fas fa-trophy fa-3x text-warning"></i></div>
            <h2>Interview Complete!</h2>
            <h3 class="text-primary mb-4">Total Score: ${AppState.globalTotalScore} / ${AppState.maxQuestions * 10}</h3>
            <button onclick="location.href='/dashboard'" class="btn btn-primary px-5 rounded-pill shadow-lg">Finish & Save Stats</button>
        </div>
    `;
}