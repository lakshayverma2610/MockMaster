document.addEventListener("DOMContentLoaded", async () => {
    // ── Library Form Elements ──
    const sectionContainer = document.getElementById("sectionCheckboxes");
    const subjectSelect = document.getElementById("subjectName");
    const chapterSelect = document.getElementById("sectionName");
    const pdfFileInput = document.getElementById("pdfFile");
    const fileNameDisplay = document.getElementById("fileNameDisplay");
    const uploadBtn = document.getElementById("uploadBtn");
    const uploadStatus = document.getElementById("uploadStatus");
    const uploadForm = document.getElementById("uploadForm");
    const libraryContainer = document.getElementById("libraryContainer");
    
    // ── Assignment Form Elements ──
    const assignSectionContainer = document.getElementById("assignSectionCheckboxes");
    const assignSubjectSelect = document.getElementById("assignSubjectName");
    const assignChapterSelect = document.getElementById("assignSectionName");
    const assignPdfFileInput = document.getElementById("assignPdfFile");
    const assignFileNameDisplay = document.getElementById("assignFileNameDisplay");
    const assignmentForm = document.getElementById("assignmentForm");
    const assignmentsList = document.getElementById("assignmentsList");
    const assignmentStatus = document.getElementById("assignmentStatus");

    let teacherAssignments = [];

    // 1. Fetch Teacher Info and Assignments
    try {
        const [userRes, assignRes] = await Promise.all([
            fetch('/auth/info'),
            fetch('/api/teacher/assignments')
        ]);
        
        const userData = await userRes.json();
        teacherAssignments = await assignRes.json();
        
        let facultyName = userData.name || "Faculty";
        if (facultyName.toLowerCase().startsWith("dr. ")) {
            facultyName = facultyName.replace(/dr\.\s*/i, "");
        }
        
        document.getElementById('teacher-welcome').innerHTML = `<span style="color: var(--text-primary);">Welcome,</span> <span style="color: var(--primary); font-weight: 800;">${facultyName}</span>`;

        // Populate Checkboxes (For both Library and Assignment forms)
        sectionContainer.innerHTML = '';
        assignSectionContainer.innerHTML = '';
        
        if (!Array.isArray(teacherAssignments) || teacherAssignments.length === 0) {
            const errorMsg = teacherAssignments.detail || "No authorized sections found for your account.";
            sectionContainer.innerHTML = `<span class="text-danger small fw-bold">${errorMsg}</span>`;
            assignSectionContainer.innerHTML = `<span class="text-danger small fw-bold">${errorMsg}</span>`;
            return;
        }

        teacherAssignments.forEach(assignment => {
            // Library Box
            const divLib = document.createElement('div');
            divLib.className = 'form-check me-3';
            divLib.innerHTML = `
              <input class="form-check-input section-checkbox" type="checkbox" value="${assignment.section}" id="check-${assignment.section}">
              <label class="form-check-label small fw-500" for="check-${assignment.section}">Section ${assignment.section}</label>
            `;
            sectionContainer.appendChild(divLib);
            
            // Assignment Box
            const divAss = document.createElement('div');
            divAss.className = 'form-check me-3';
            divAss.innerHTML = `
              <input class="form-check-input assign-section-checkbox" type="checkbox" value="${assignment.section}" id="assign-check-${assignment.section}">
              <label class="form-check-label small fw-500" for="assign-check-${assignment.section}">Section ${assignment.section}</label>
            `;
            assignSectionContainer.appendChild(divAss);
        });

        // Add listeners
        sectionContainer.querySelectorAll('.section-checkbox').forEach(cb => {
            cb.addEventListener('change', () => updateSubjectDropdown(false));
        });
        assignSectionContainer.querySelectorAll('.assign-section-checkbox').forEach(cb => {
            cb.addEventListener('change', () => updateSubjectDropdown(true));
        });

    } catch (e) {
        console.error("Failed to load data", e);
    }

    // Cascade 1: Section -> Subject
    function updateSubjectDropdown(isAssign) {
        const selectorClass = isAssign ? '.assign-section-checkbox:checked' : '.section-checkbox:checked';
        const targetSubSelect = isAssign ? assignSubjectSelect : subjectSelect;
        const targetChapSelect = isAssign ? assignChapterSelect : chapterSelect;
        
        const checkedBoxes = Array.from(document.querySelectorAll(selectorClass)).map(cb => cb.value);
        
        if (checkedBoxes.length === 0) {
            targetSubSelect.disabled = true;
            targetSubSelect.innerHTML = '<option value="" disabled selected>Select Section First...</option>';
            targetChapSelect.disabled = true;
            targetChapSelect.innerHTML = '<option value="" disabled selected>Select Subject First...</option>';
            return;
        }

        targetSubSelect.innerHTML = '<option value="" disabled selected>Select Subject...</option>';
        targetSubSelect.disabled = false;

        const firstSec = teacherAssignments.find(a => a.section === checkedBoxes[0]);
        if (firstSec && firstSec.subjects) {
            firstSec.subjects.forEach(sub => {
                let opt = document.createElement('option');
                opt.value = sub.name; 
                opt.textContent = sub.name;
                targetSubSelect.appendChild(opt);
            });
        }
    }

    // Cascade 2: Subject -> Chapters
    function handleSubjectChange(isAssign) {
        const targetSubSelect = isAssign ? assignSubjectSelect : subjectSelect;
        const targetChapSelect = isAssign ? assignChapterSelect : chapterSelect;
        const selectorClass = isAssign ? '.assign-section-checkbox:checked' : '.section-checkbox:checked';
        
        targetChapSelect.innerHTML = '<option value="" disabled selected>Select Chapter/Unit...</option>';
        targetChapSelect.disabled = false;

        const checkedBoxes = Array.from(document.querySelectorAll(selectorClass)).map(cb => cb.value);
        const firstSec = teacherAssignments.find(a => a.section === checkedBoxes[0]);
        if (!firstSec) return;
        
        const selectedSub = firstSec.subjects.find(s => s.name === targetSubSelect.value);
        if (selectedSub && selectedSub.chapters) {
            selectedSub.chapters.forEach(chapterName => {
                let opt = document.createElement('option');
                opt.value = chapterName; 
                opt.textContent = chapterName;
                targetChapSelect.appendChild(opt);
            });
        }
    }

    subjectSelect.addEventListener('change', () => handleSubjectChange(false));
    assignSubjectSelect.addEventListener('change', () => handleSubjectChange(true));

    // File Displays
    pdfFileInput.addEventListener("change", function() {
        if (this.files.length > 0) {
            fileNameDisplay.innerHTML = `<strong>Ready:</strong> ${this.files.length} file(s) selected`;
            fileNameDisplay.style.color = "var(--primary)";
        } else {
            fileNameDisplay.innerHTML = "Multiple .pdf files allowed.";
            fileNameDisplay.style.color = "";
        }
    });
    assignPdfFileInput.addEventListener("change", function() {
        if (this.files.length > 0) {
            assignFileNameDisplay.innerHTML = `<strong>Ready:</strong> ${this.files.length} file(s) selected`;
            assignFileNameDisplay.style.color = "var(--primary)";
        } else {
            assignFileNameDisplay.innerHTML = "Provides AI context for the interview. Also adds to Knowledge Library.";
            assignFileNameDisplay.style.color = "";
        }
    });

    // ── Library Form Submit ──
    uploadForm.addEventListener("submit", async (e) => {
        e.preventDefault();

        const checkedBoxes = Array.from(document.querySelectorAll('.section-checkbox:checked')).map(cb => cb.value);
        if (checkedBoxes.length === 0 || !subjectSelect.value || !chapterSelect.value || pdfFileInput.files.length === 0) {
            uploadStatus.className = `alert alert-warning mt-3`;
            uploadStatus.innerHTML = "Please fill all fields and attach a PDF.";
            uploadStatus.style.display = "block";
            return;
        }

        uploadBtn.disabled = true;
        uploadStatus.style.display = "none";
        const files = Array.from(pdfFileInput.files);

        for (let i = 0; i < files.length; i++) {
            const formData = new FormData();
            formData.append('file', files[i]);
            formData.append('subject_name', subjectSelect.value);
            formData.append('section_name', chapterSelect.value);
            formData.append('target_sections', JSON.stringify(checkedBoxes));

            try {
                uploadStatus.style.display = "block";
                uploadStatus.className = `alert alert-info mt-3`;
                uploadStatus.innerHTML = `Uploading ${i+1}/${files.length}... <i class="fas fa-spinner fa-spin"></i>`;
                
                await fetch('/api/teacher/upload-file', {
                    method: 'POST',
                    body: formData
                });
            } catch (err) {
                console.error(err);
            }
        }
        
        uploadStatus.className = `alert alert-success mt-3`;
        uploadStatus.innerHTML = "Upload complete! Files queued for AI processing.";
        uploadForm.reset();
        fileNameDisplay.innerHTML = "Multiple .pdf files allowed.";
        fileNameDisplay.style.color = "";
        uploadBtn.disabled = false;
        setTimeout(() => uploadStatus.style.display = 'none', 3000);
        loadLibrary();
    });

    // ── Assignment Form Submit ──
    assignmentForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        
        const checkedBoxes = Array.from(document.querySelectorAll('.assign-section-checkbox:checked')).map(cb => cb.value);
        if (checkedBoxes.length === 0 || !assignSubjectSelect.value || !assignChapterSelect.value || assignPdfFileInput.files.length === 0) {
            assignmentStatus.className = `alert alert-warning mt-3`;
            assignmentStatus.innerHTML = "Please fill all fields and attach a PDF.";
            assignmentStatus.style.display = "block";
            return;
        }

        const btn = document.getElementById("createAssignmentBtn");
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Uploading & Scheduling...';
        
        const file = assignPdfFileInput.files[0]; // Take first file for assignment
        const formData = new FormData();
        formData.append('file', file);
        formData.append('subject_name', assignSubjectSelect.value);
        formData.append('section_name', assignChapterSelect.value);
        formData.append('target_sections', JSON.stringify(checkedBoxes));
        formData.append('difficulty_level', document.getElementById("assignmentDifficulty").value);
        formData.append('num_questions', document.getElementById("assignmentNumQs").value);
        formData.append('time_limit_minutes', document.getElementById("assignmentTime").value);
        formData.append('marks_per_question', document.getElementById("assignmentMarks").value);
        formData.append('due_date', document.getElementById("assignmentDueDate").value || "");
        formData.append('due_time', document.getElementById("assignmentDueTime").value || "");

        try {
            const res = await fetch('/api/teacher/mock-assignments', {
                method: 'POST',
                body: formData
            });
            
            if (res.ok) {
                assignmentStatus.className = "alert alert-success mt-3";
                assignmentStatus.innerText = "Assignment created and PDF queued for AI!";
                assignmentStatus.style.display = "block";
                assignmentForm.reset();
                assignFileNameDisplay.innerHTML = "Provides AI context for the interview. Also adds to Knowledge Library.";
                assignFileNameDisplay.style.color = "";
                loadAssignments();
                loadLibrary(); // Also refresh library since it was added there!
            } else {
                const errData = await res.json().catch(() => ({}));
                assignmentStatus.className = "alert alert-danger mt-3";
                assignmentStatus.innerText = errData.detail || errData.error || "Failed to create assignment.";
                assignmentStatus.style.display = "block";
            }
        } catch (err) {
            console.error(err);
        }
        
        btn.disabled = false;
        btn.innerHTML = 'Upload & Schedule Assignment';
        setTimeout(() => assignmentStatus.style.display = 'none', 3000);
    });

    // ── Active Assignments Loader
    async function loadAssignments() {
        try {
            const res = await fetch('/api/teacher/mock-assignments');
            const data = await res.json();
            
            if (data.length === 0) {
                assignmentsList.innerHTML = `<div class="col-12 text-center text-muted p-3">No active assignments.</div>`;
                return;
            }

            assignmentsList.innerHTML = data.map(a => {
                let dtParts = a.due_date ? a.due_date.split(" ") : ["", ""];
                let dateStr = dtParts[0] || "";
                let timeStr = dtParts[1] || "";
                return `
                <div class="col-md-6">
                    <div class="card glass-panel border-0 shadow-sm h-100 card-hover p-2">
                        <div class="card-body">
                            <h6 class="fw-bold mb-1">${a.title}</h6>
                            <div class="text-muted small mb-2">${a.subject}</div>
                            <div class="d-flex flex-wrap gap-2 mb-3">
                                <span class="badge" style="background: var(--surface-color, rgba(255,255,255,0.06)); color: var(--text-primary); border: 1px solid var(--border-color);"><i class="fas fa-layer-group text-muted me-1"></i> ${a.difficulty_level}</span>
                                <span class="badge" style="background: var(--surface-color, rgba(255,255,255,0.06)); color: var(--text-primary); border: 1px solid var(--border-color);"><i class="fas fa-question-circle text-muted me-1"></i> ${a.num_questions} Qs</span>
                                <span class="badge" style="background: var(--surface-color, rgba(255,255,255,0.06)); color: var(--text-primary); border: 1px solid var(--border-color);"><i class="fas fa-clock text-muted me-1"></i> ${a.time_limit_minutes}m</span>
                                <span class="badge" style="background: var(--surface-color, rgba(255,255,255,0.06)); color: var(--text-primary); border: 1px solid var(--border-color);"><i class="fas fa-star text-muted me-1"></i> ${a.marks_per_question} pts/Q</span>
                            </div>
                            
                            <div class="p-3 rounded-3 mb-3 small d-flex flex-column gap-2" style="background: var(--surface-color, rgba(255,255,255,0.04)); border: 1px solid var(--border-color); color: var(--text-primary);">
                                <div class="fw-bold" style="color: var(--text-primary);"><i class="fas fa-calendar-alt text-primary"></i> Edit Due Date</div>
                                <div class="d-flex gap-2 align-items-center">
                                    <input type="date" class="form-control form-control-sm border-secondary" style="background: var(--bg-primary); color: var(--text-primary);" id="due-date-${a.id}" value="${dateStr}">
                                    <input type="time" class="form-control form-control-sm border-secondary" style="background: var(--bg-primary); color: var(--text-primary);" id="due-time-${a.id}" value="${timeStr}">
                                    <button class="btn btn-sm btn-outline-secondary px-3" onclick="updateDueDate(${a.id}, this)"><i class="fas fa-save"></i></button>
                                </div>
                            </div>
                            
                            <button class="btn btn-sm btn-outline-danger w-100" onclick="deleteAssignment(${a.id}, this)">
                                <i class="fas fa-trash"></i> Delete Assignment
                            </button>
                        </div>
                    </div>
                </div>
            `}).join('');
        } catch (e) {
            console.error("Failed to load assignments", e);
        }
    }

    window.updateDueDate = async function(id, btn) {
        const originalHtml = btn.innerHTML;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        btn.disabled = true;
        
        const due_date = document.getElementById(`due-date-${id}`).value;
        const due_time = document.getElementById(`due-time-${id}`).value;
        
        try {
            await fetch(`/api/teacher/mock-assignments/${id}/due-date`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ due_date, due_time })
            });
            loadAssignments();
        } catch (e) {
            console.error(e);
        }
        btn.innerHTML = originalHtml;
        btn.disabled = false;
    }

    window.deleteAssignment = async function(id, btn) {
        if (!confirm("Delete this assignment?")) return;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        try {
            await fetch(`/api/teacher/mock-assignments/${id}`, { method: 'DELETE' });
            loadAssignments();
        } catch (e) {
            console.error(e);
            btn.disabled = false;
        }
    }

    // ── Load Library Data ──
    window.loadLibrary = async function() {
        libraryContainer.innerHTML = '<div class="text-center p-5"><i class="fas fa-spinner fa-spin fa-2x text-muted"></i><p class="mt-2 text-muted">Loading Library...</p></div>';
        
        try {
            const res = await fetch('/api/teacher/materials');
            const materials = await res.json();
            
            if (Object.keys(materials).length === 0) {
                libraryContainer.innerHTML = '<div class="col-12 text-center text-muted p-5">No knowledge materials uploaded yet.</div>';
                return;
            }

            libraryContainer.innerHTML = '';
            let anyLearning = false;

            for (const [subject, topics] of Object.entries(materials)) {
                const subCard = document.createElement('div');
                subCard.className = "col-md-6 mb-4";
                
                let topicsHtml = '';
                for (const [topic, files] of Object.entries(topics)) {
                    topicsHtml += `
                        <div class="mb-3">
                            <h6 class="fw-bold mb-2 text-primary-theme"><i class="fas fa-folder-open me-2 text-muted"></i>${topic}</h6>
                            <div class="d-flex flex-column gap-2 ps-3 border-start">
                                ${files.map(f => {
                                    let statusBadge = '';
                                    if (f.status === 'ready') statusBadge = '<span class="badge bg-success-subtle text-success border border-success-subtle"><i class="fas fa-check-circle"></i> Ready for AI</span>';
                                    else if (f.status === 'learning') { 
                                        statusBadge = '<span class="badge bg-warning-subtle text-warning border border-warning-subtle"><i class="fas fa-spinner fa-spin"></i> AI Processing...</span>';
                                        anyLearning = true;
                                    }
                                    else statusBadge = '<span class="badge bg-danger-subtle text-danger border border-danger-subtle"><i class="fas fa-exclamation-triangle"></i> Error</span>';
                                    
                                    return `
                                    <div class="d-flex justify-content-between align-items-center p-2 rounded-2" style="background: var(--surface-color, rgba(255,255,255,0.04)); border: 1px solid var(--border-color); color: var(--text-primary);">
                                        <div class="text-truncate me-2">
                                            <div class="small fw-bold mb-1" style="color: var(--text-primary);">
                                                <i class="fas fa-file-pdf text-danger me-1"></i> ${f.display_name || f.filename || 'PDF Document'}
                                                ${statusBadge}
                                            </div>
                                            <div style="font-size: 0.65rem; color: var(--text-tertiary);">Sec ${f.section} · ${f.date}</div>
                                        </div>
                                        <div class="d-flex gap-2">
                                            ${f.cloudinary_url ? `
                                                <a href="${f.cloudinary_url}" target="_blank" class="btn btn-sm btn-link text-muted p-0" title="View PDF">
                                                    <i class="fas fa-eye"></i>
                                                </a>` : ''}
                                            <button class="btn btn-sm btn-link text-danger p-0" 
                                                    onclick="deleteMaterial(${f.id}, this)"
                                                    title="Remove from AI Memory">
                                                <i class="fas fa-trash-alt"></i>
                                            </button>
                                        </div>
                                    </div>`;
                                }).join('')}
                            </div>
                        </div>
                    `;
                }

                subCard.innerHTML = `
                    <div class="card glass-panel h-100 shadow-sm border-0 rounded-4 overflow-hidden">
                        <div class="card-header border-bottom py-3" style="background: var(--md-surface-container-high);">
                            <h5 class="card-title mb-0 small text-uppercase fw-bold text-muted">${subject}</h5>
                        </div>
                        <div class="card-body p-3">
                            ${topicsHtml}
                        </div>
                    </div>
                `;
                libraryContainer.appendChild(subCard);
            }

            if (anyLearning) setTimeout(loadLibrary, 5000);
        } catch (e) {
            console.error("Library sync failed", e);
        }
    }

    window.deleteMaterial = async function(id, btn) {
        if (!confirm("Are you sure? This removes the PDF from the Knowledge Base.")) return;
        
        const originalContent = btn.innerHTML;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
        btn.disabled = true;

        try {
            const res = await fetch(`/api/teacher/material/${id}`, { method: 'DELETE' });
            if (res.ok) {
                loadLibrary();
            } else {
                alert("Failed to delete. Try again.");
                btn.innerHTML = originalContent;
                btn.disabled = false;
            }
        } catch (e) {
            alert("Connection error.");
            btn.innerHTML = originalContent;
            btn.disabled = false;
        }
    };

    loadLibrary();
    loadAssignments();
});
