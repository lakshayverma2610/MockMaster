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
    violationStartTime: null
};

document.addEventListener('DOMContentLoaded', async function() {
    // --- Proctoring Debug Panel Setup ---
    let debugPanel = null;
    if (typeof DEBUG_PROCTORING !== 'undefined' && DEBUG_PROCTORING) {
        debugPanel = document.createElement('div');
        debugPanel.id = 'proctor-debug-panel';
        debugPanel.style.cssText = 'position:fixed; bottom:20px; right:20px; width:320px; background:rgba(20,20,20,0.9); color:#00ff00; font-family:monospace; font-size:11px; padding:15px; border-radius:8px; border:1.5px solid #00ff00; z-index:9999; box-shadow:0 0 20px rgba(0,255,0,0.2); line-height:1.5; pointer-events:none;';
        debugPanel.innerHTML = `
            <div style="font-weight:bold; border-bottom:1px solid #00ff00; padding-bottom:5px; margin-bottom:8px; font-size:12px; display:flex; justify-content:space-between;">
                <span>PROCTORING ENGINE DEBUG</span>
                <span id="dbg-status" style="color:#ffcc00;">Initializing</span>
            </div>
            <div>TF Backend: <span id="dbg-backend">Pending...</span> | Faceapi: <span id="dbg-faceapi-backend">Pending...</span></div>
            <div>Tensor: <span id="dbg-tensor-shape">N/A</span> | Zeros: <span id="dbg-tensor-zeros">N/A</span></div>
            <div>Face Model: <span id="dbg-face-model">❌</span> | Landmarks: <span id="dbg-landmark-model">❌</span></div>
            <div>COCO-SSD: <span id="dbg-coco-ssd">❌</span></div>
            <div style="border-top:1px dashed #444; margin:6px 0; padding-top:6px;">Frame Time: <span id="dbg-frame-time">N/A</span></div>
            <div>Frame Size: <span id="dbg-frame-size">N/A</span></div>
            <div>Frame Status: <span id="dbg-frame-status">N/A</span></div>
            <div>Faces Count: <span id="dbg-faces-count">0</span> | Landmarks: <span id="dbg-landmarks-present">No</span></div>
            <div>Yaw: <span id="dbg-yaw">0.50</span> | Pitch: <span id="dbg-pitch">0.60</span> | EAR: <span id="dbg-ear">0.30</span></div>
            <div>Detected Objects: <span id="dbg-objects" style="color:#ffffff;">None</span></div>
            <div>Processing Latency: <span id="dbg-latency">N/A</span></div>
            <div style="border-top:1px dashed #444; margin-top:6px; padding-top:6px; color:#ff3333; font-weight:bold; word-break:break-all;">Last Error: <span id="dbg-error" style="color:#ffffff;">None</span></div>
        `;
        document.body.appendChild(debugPanel);
    }


    // --- Anti-Cheating Environment ---
    let focusViolationTimer = null;
    let outOfFocusSeconds = 0;

    function startFocusViolation(msg) {
        if (focusViolationTimer) return;
        handleProctoringResult(true, msg, 0);
        outOfFocusSeconds = 0;
        focusViolationTimer = setInterval(() => {
            if (!AppState.isActive) {
                stopFocusViolation();
                return;
            }
            outOfFocusSeconds++;
            if (outOfFocusSeconds >= 3) {
                issueStrike(msg);
                outOfFocusSeconds = 0;
            }
        }, 1000);
    }

    function stopFocusViolation() {
        if (focusViolationTimer) {
            clearInterval(focusViolationTimer);
            focusViolationTimer = null;
        }
        outOfFocusSeconds = 0;
        handleProctoringResult(false);
    }

    document.addEventListener('visibilitychange', () => {
        if (AppState.isActive) {
            if (document.hidden) {
                startFocusViolation("Tab switched! Return immediately.");
            } else {
                stopFocusViolation();
            }
        }
    });
    window.addEventListener('blur', () => {
        if (AppState.isActive) {
            startFocusViolation("Window lost focus! Do not open other apps.");
        }
    });
    window.addEventListener('focus', () => {
        if (AppState.isActive) {
            stopFocusViolation();
        }
    });

    document.addEventListener('copy', (e) => { 
        if (AppState.isActive) { e.preventDefault(); alert("Copying is disabled during the interview."); }
    });
    document.addEventListener('contextmenu', (e) => { 
        if (AppState.isActive) e.preventDefault(); 
    });
    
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

async function loadDualAI() {
    try {
        if (!window.Worker) {
            console.error("Web Workers not supported. Cannot run proctoring.");
            AppState.isAIReady = true; // Skip proctoring if totally unsupported
            return;
        }

        AppState.proctorWorker = new Worker('/static/js/proctor_worker.js?v=' + Date.now());
        
        AppState.proctorWorker.onmessage = (e) => {
            const { type, violation, msg, duration, error, tfBackend, faceModelLoaded, landmarksLoaded, cocoSsdLoaded, diagnostics } = e.data;
            
            if (type === 'TRACE') {
                if (typeof DEBUG_PROCTORING !== 'undefined' && DEBUG_PROCTORING) {
                    console.log("[DEBUG TRACE]", e.data.step);
                    const errEl = document.getElementById('dbg-error');
                    if (errEl) {
                        errEl.innerText = e.data.step;
                    }
                }
            } else if (type === 'READY') {
                AppState.isAIReady = true;
                if (typeof DEBUG_PROCTORING !== 'undefined' && DEBUG_PROCTORING) {
                    console.log("[DEBUG READY]", e.data);
                    const statusEl = document.getElementById('dbg-status');
                    if (statusEl) {
                        statusEl.innerText = "Ready";
                        statusEl.style.color = "#00ff00";
                    }
                    document.getElementById('dbg-backend').innerText = tfBackend || 'unknown';
                    document.getElementById('dbg-face-model').innerText = faceModelLoaded ? "✅" : "❌";
                    document.getElementById('dbg-landmark-model').innerText = landmarksLoaded ? "✅" : "❌";
                    document.getElementById('dbg-coco-ssd').innerText = cocoSsdLoaded ? "✅" : "❌";
                }
            } else if (type === 'RESULT') {
                if (typeof DEBUG_PROCTORING !== 'undefined' && DEBUG_PROCTORING) {
                    console.log("[DEBUG RESULT]", e.data);
                    document.getElementById('dbg-frame-time').innerText = new Date().toLocaleTimeString();
                    if (diagnostics) {
                        document.getElementById('dbg-frame-size').innerText = `${diagnostics.frameWidth}x${diagnostics.frameHeight}`;
                        document.getElementById('dbg-frame-status').innerText = diagnostics.isFrameBlack ? "⚠️ Black/Blank Canvas" : "✅ Valid Pixels";
                        document.getElementById('dbg-frame-status').style.color = diagnostics.isFrameBlack ? "#ff3333" : "#00ff00";
                        document.getElementById('dbg-faces-count').innerText = diagnostics.facesCount;
                        document.getElementById('dbg-landmarks-present').innerText = diagnostics.landmarksPresent ? "Yes" : "No";
                        document.getElementById('dbg-yaw').innerText = diagnostics.yawValue;
                        document.getElementById('dbg-pitch').innerText = diagnostics.pitchValue;
                        document.getElementById('dbg-ear').innerText = diagnostics.earValue || '0.30';
                        document.getElementById('dbg-face-model').innerText = diagnostics.faceModelLoaded ? "✅" : "❌";
                        document.getElementById('dbg-landmark-model').innerText = diagnostics.landmarksLoaded ? "✅" : "❌ (" + diagnostics.landmarksError + ")";
                        document.getElementById('dbg-coco-ssd').innerText = diagnostics.cocoSsdLoaded ? "✅" : "❌";
                        document.getElementById('dbg-objects').innerText = diagnostics.objectsList.length > 0 ? diagnostics.objectsList.join(', ') : "None";
                        
                        document.getElementById('dbg-faceapi-backend').innerText = diagnostics.faceapiBackend || 'unknown';
                        document.getElementById('dbg-tensor-shape').innerText = diagnostics.tensorShape || 'N/A';
                        document.getElementById('dbg-tensor-zeros').innerText = diagnostics.tensorAllZeros ? "⚠️ YES (All Zeros)" : "No (Valid)";
                        document.getElementById('dbg-tensor-zeros').style.color = diagnostics.tensorAllZeros ? "#ff3333" : "#00ff00";
                    }
                    document.getElementById('dbg-latency').innerText = `${duration.toFixed(1)} ms`;
                }
                handleProctoringResult(violation, msg, duration);
            } else if (type === 'ERROR') {
                console.error("Worker Error:", error);
                if (typeof DEBUG_PROCTORING !== 'undefined' && DEBUG_PROCTORING) {
                    const statusEl = document.getElementById('dbg-status');
                    if (statusEl) {
                        statusEl.innerText = "Error";
                        statusEl.style.color = "#ff3333";
                    }
                    const errEl = document.getElementById('dbg-error');
                    if (errEl) {
                        errEl.innerText = `${error.operation}: ${error.message}`;
                    }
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


function handleProctoringResult(violation, msg, duration) {
    // Adaptive Resolution: if processing took too long (e.g., >250ms), step down resolution for next frame
    if (duration > 250 && AppState.currentRenderScale > 0.3) {
        AppState.currentRenderScale = Math.max(0.3, AppState.currentRenderScale - 0.1);
        console.warn(`Proctoring lagging (${duration}ms). Degrading resolution scale to ${AppState.currentRenderScale.toFixed(2)}`);
    } else if (duration < 100 && AppState.currentRenderScale < 1.0) {
        // If it's blazing fast now, slowly step back up to HD
        AppState.currentRenderScale = Math.min(1.0, AppState.currentRenderScale + 0.05);
    }

    const banner = document.getElementById('violation-overlay');
    const textEx = document.getElementById('violation-msg');
    
    if (violation) {
        if (!AppState.violationStartTime) {
            AppState.violationStartTime = performance.now();
        }
        if (banner && textEx) {
            banner.classList.remove('d-none');
            textEx.innerText = msg;
        }
        const elapsed = performance.now() - AppState.violationStartTime;
        if (elapsed >= 6000) {
            issueStrike(msg);
            AppState.violationStartTime = performance.now(); // reset start time for consecutive strikes
        }
    } else {
        AppState.violationStartTime = null;
        if (banner) banner.classList.add('d-none');
    }
}

async function startProctoringLoop(videoElement) {
    AppState.proctorInterval = setInterval(async () => {
        if (!AppState.isActive || !AppState.proctorWorker) return;
        
        try {
            // Adaptive Resolution capture via ImageBitmap
            const renderWidth = Math.floor(videoElement.videoWidth * AppState.currentRenderScale);
            const renderHeight = Math.floor(videoElement.videoHeight * AppState.currentRenderScale);
            
            if (renderWidth === 0 || renderHeight === 0) return;

            const imageBitmap = await createImageBitmap(videoElement, {
                resizeWidth: renderWidth,
                resizeHeight: renderHeight,
                resizeQuality: 'low'
            });

            AppState.proctorWorker.postMessage(
                { type: 'PROCESS_FRAME', data: { imageBitmap, width: renderWidth, height: renderHeight } },
                [imageBitmap] // Transfer ownership to worker for zero-copy
            );
        } catch (err) {
            console.error("Frame capture error:", err);
        }
    }, 2000);
}

function issueStrike(reason) {
    AppState.strikes++;
    AppState.timeLookingAway = 0;
    const strikeEl = document.getElementById('strike-count');
    if (strikeEl) strikeEl.innerText = AppState.strikes;
    if (AppState.strikes >= 3) {
        AppState.isActive = false;
        alert("TERMINATED: Too many proctoring violations.");
        location.href = '/dashboard';
    }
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

    navigator.mediaDevices.getUserMedia({ video: true, audio: false }).then(stream => {
        const vid = document.getElementById('proctor-video');
        if (vid) { vid.srcObject = stream; startProctoringLoop(vid); }
    }).catch(err => {
        console.error("Camera access lost:", err);
        alert("⚠️ Camera connection lost! The interview cannot continue without proctoring.");
        endInterview();
    });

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
            setTimeout(() => { AppState.currentQuestionIndex++; fetchNextQuestion(); }, 1500);
        });
    } catch (e) { setTimeout(() => { AppState.currentQuestionIndex++; fetchNextQuestion(); }, 1500); }
}

async function endInterview() {
    AppState.isActive = false;
    document.body.classList.remove('interview-active');
    clearInterval(AppState.proctorInterval);
    const videoStream = document.getElementById('proctor-video')?.srcObject;
    if (videoStream) videoStream.getTracks().forEach(track => track.stop());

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