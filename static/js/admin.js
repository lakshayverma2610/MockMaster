/* ============================================
   MockMaster AI — Admin Panel JavaScript
   ============================================ */

// ---- State ----
let allTeachers = [];
let allSubjects = [];
let allAssignments = [];
let allStudents = [];
let selectedSubjectId = null;
let deleteContext = { type: null, id: null, rowEl: null };
let currentTeacherId = null;
let currentTeacherEmail = '';

async function initAdminPage() {
    console.log("initAdminPage called. readyState:", document.readyState);
    initTabs();
    try {
        await loadOverview();
    } catch (e) {
        console.error("Failed to load overview data:", e);
    }
    try {
        await loadTeachers();
    } catch (e) {
        console.error("Failed to load teachers list:", e);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAdminPage);
} else {
    initAdminPage();
}

// ============================================================
// TAB SYSTEM
// ============================================================
function initTabs() {
    console.log("initTabs called.");
    const btns = document.querySelectorAll('.admin-tab-btn');
    console.log("Found .admin-tab-btn count:", btns.length);
    btns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const tab = btn.dataset.tab;
            console.log("Admin tab clicked:", tab);
            if (tab) {
                switchTab(tab);
            }
        });
    });
}

async function switchTab(tab) {
    try {
        console.log("switchTab starting for:", tab);
        document.querySelectorAll('.admin-tab-btn').forEach(b => {
            if (b.dataset.tab) {
                b.classList.toggle('active', b.dataset.tab === tab);
            }
        });
        document.querySelectorAll('.admin-tab-panel').forEach(p => p.classList.remove('active'));
        
        const panel = document.getElementById(`tab-${tab}`);
        if (panel) {
            panel.classList.add('active');
        } else {
            console.warn(`No panel found with id: tab-${tab}`);
        }

        if (tab === 'teachers')    await loadTeachers();
        if (tab === 'curriculum')  await loadSubjects();
        if (tab === 'assignments') await loadAssignments();
        if (tab === 'students')    await loadStudents();
    } catch (err) {
        console.error("Error in switchTab:", err);
    }
}

// ============================================================
// OVERVIEW
// ============================================================
async function loadOverview() {
    try {
        const res = await fetch('/api/admin/overview');
        const d = await res.json();
        document.getElementById('ov-students').textContent    = d.students    || 0;
        document.getElementById('ov-teachers').textContent    = d.teachers    || 0;
        document.getElementById('ov-subjects').textContent    = d.subjects    || 0;
        document.getElementById('ov-interviews').textContent  = d.interviews  || 0;
        document.getElementById('ov-questions').textContent   = d.questions   || 0;
        document.getElementById('ov-materials').textContent   = d.materials   || 0;
        document.getElementById('ov-assignments').textContent = d.assignments || 0;
    } catch(e) { console.error('Overview load error', e); }
}

// ============================================================
// TEACHERS
// ============================================================
async function loadTeachers() {
    try {
        const res = await fetch('/api/admin/teachers');
        allTeachers = await res.json();
        renderTeachersTable(allTeachers);
    } catch(e) { showToast('Failed to load teachers', 'error'); }
}

function renderTeachersTable(teachers) {
    const tbody = document.getElementById('teachers-tbody');
    if (!teachers.length) { tbody.innerHTML = `<tr><td colspan="3"><div class="empty-state"><i class="fas fa-chalkboard-teacher"></i><p>No teachers yet. Add one to get started.</p></div></td></tr>`; return; }
    tbody.innerHTML = teachers.map(t => `
        <tr data-id="${t.id}">
            <td>
                <div style="font-weight:600">${esc(t.name)}</div>
                <div class="email-cell">${esc(t.email)}</div>
            </td>
            <td>
                <div class="assignment-chips">
                    ${t.assignments.length
                        ? t.assignments.map(a => `<span class="assignment-chip">${a.semester ? `Sem ${esc(a.semester)} · ` : ''}Sec ${esc(a.section)} · ${esc(a.subject)}</span>`).join('')
                        : '<span style="color:var(--text-tertiary);font-size:0.75rem">No assignments</span>'}
                </div>
            </td>
            <td>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                    <button class="btn-action primary" onclick="openTeacherAssignmentsModal(${t.id}, '${esc(t.email)}', '${esc(t.name)}')"><i class="fas fa-cog"></i> Manage</button>
                    <button class="btn-action success" onclick="impersonateUser(${t.id})"><i class="fas fa-sign-in-alt"></i> Login As</button>
                    <button class="btn-action danger"  onclick="confirmDelete('teacher', ${t.id}, this.closest('tr'))"><i class="fas fa-trash"></i></button>
                </div>
            </td>
        </tr>
    `).join('');
}

async function addTeacher() {
    const name  = document.getElementById('add-teacher-name').value.trim();
    const email = document.getElementById('add-teacher-email').value.trim();
    const pw    = document.getElementById('add-teacher-pw').value.trim();
    if (!name || !email) { showModalError('teacher-modal-err', 'Name and email are required.'); return; }

    const res = await apiPost('/api/admin/teachers', { name, email, password: pw || 'IILM@2026' });
    if (res.success) {
        allTeachers.push(res);
        renderTeachersTable(allTeachers);
        closeModal('modal-add-teacher');
        showToast(`${name} added as teacher`, 'success');
        // Immediately open manage modal for the new teacher
        openTeacherAssignmentsModal(res.id, res.email, res.name);
        await loadOverview();
    } else {
        showModalError('teacher-modal-err', res.error);
    }
}

// ============================================================
// TEACHER ASSIGNMENT MANAGEMENT MODAL
// ============================================================
async function openTeacherAssignmentsModal(id, email, name) {
    currentTeacherId = id;
    currentTeacherEmail = email;
    document.getElementById('teacher-modal-name').textContent = name;
    document.getElementById('teacher-assign-list').innerHTML = '<p style="text-align:center;padding:16px;color:var(--text-tertiary)">Loading...</p>';
    clearModalError('teacher-assign-err');
    openModal('modal-teacher-assignments');

    // Fetch assignments and subjects in parallel
    const [assignData, subjects] = await Promise.all([
        fetch(`/api/admin/teachers/${id}/assignments`).then(r => r.json()),
        fetch('/api/admin/subjects').then(r => r.json())
    ]);

    allSubjects = subjects;
    renderTeacherAssignmentsList(assignData.assignments || []);

    // Populate subject dropdown
    const sSel = document.getElementById('teacher-assign-subject-sel');
    sSel.innerHTML = '<option value="" disabled selected>Select subject...</option>' +
        allSubjects.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');

    document.getElementById('teacher-assign-semester').value = '';
    document.getElementById('teacher-assign-section').value = '';
}

function renderTeacherAssignmentsList(assignments) {
    const list = document.getElementById('teacher-assign-list');
    if (!assignments.length) {
        list.innerHTML = '<p style="text-align:center;padding:16px;color:var(--text-tertiary);font-size:0.85rem;">No assignments yet. Add one below.</p>';
        return;
    }
    list.innerHTML = assignments.map(a => `
        <div class="teacher-assign-row" id="ta-row-${a.id}">
            <div>
                <strong style="font-size:0.875rem;">${esc(a.subject)}</strong>
                <span class="assignment-chip" style="margin-left:8px;">Sem ${esc(a.semester)} · Sec ${esc(a.section)}</span>
            </div>
            <button class="btn-action danger" onclick="removeTeacherAssignment(${a.id}, 'ta-row-${a.id}')">
                <i class="fas fa-times"></i> Remove
            </button>
        </div>
    `).join('');
}

async function removeTeacherAssignment(assignmentId, rowId) {
    const res = await apiDelete(`/api/admin/assignments/${assignmentId}`);
    if (res.success) {
        const row = document.getElementById(rowId);
        if (row) row.remove();
        if (!document.querySelectorAll('.teacher-assign-row').length) {
            document.getElementById('teacher-assign-list').innerHTML = '<p style="text-align:center;padding:16px;color:var(--text-tertiary);font-size:0.85rem;">No assignments yet. Add one below.</p>';
        }
        await loadTeachers();
        showToast('Assignment removed', 'success');
    } else {
        showToast(res.error || 'Failed to remove', 'error');
    }
}

async function addAssignmentForTeacher() {
    const subject_id = parseInt(document.getElementById('teacher-assign-subject-sel').value);
    const semester   = document.getElementById('teacher-assign-semester').value.trim();
    const section    = document.getElementById('teacher-assign-section').value.trim().toUpperCase();

    if (!subject_id || !semester || !section) {
        showModalError('teacher-assign-err', 'All three fields are required.'); return;
    }

    const res = await apiPost('/api/admin/assignments', {
        teacher_email: currentTeacherEmail,
        subject_id, semester, section
    });

    if (res.success) {
        // Refresh the list inline
        const assignData = await fetch(`/api/admin/teachers/${currentTeacherId}/assignments`).then(r => r.json());
        renderTeacherAssignmentsList(assignData.assignments || []);
        document.getElementById('teacher-assign-semester').value = '';
        document.getElementById('teacher-assign-section').value = '';
        clearModalError('teacher-assign-err');
        await loadTeachers();
        showToast('Assignment added', 'success');
    } else {
        showModalError('teacher-assign-err', res.error);
    }
}

function openResetModal(id, name) {
    document.getElementById('reset-teacher-id').value = id;
    document.getElementById('reset-teacher-name-label').textContent = name;
    document.getElementById('reset-pw-input').value = '';
    clearModalError('reset-modal-err');
    openModal('modal-reset-pw');
}

async function doResetPassword() {
    const id = document.getElementById('reset-teacher-id').value;
    const pw = document.getElementById('reset-pw-input').value.trim();
    if (pw.length < 6) { showModalError('reset-modal-err', 'Password must be at least 6 characters.'); return; }
    const res = await apiPost(`/api/admin/teachers/${id}/reset-password`, { password: pw });
    if (res.success) {
        closeModal('modal-reset-pw');
        showToast('Password reset successfully', 'success');
    } else {
        showModalError('reset-modal-err', res.error);
    }
}

// ============================================================
// CURRICULUM — SUBJECTS
// ============================================================
async function loadSubjects() {
    try {
        const res = await fetch('/api/admin/subjects');
        allSubjects = await res.json();
        renderSubjectList(allSubjects);
        // If a subject was selected before, re-select it
        if (selectedSubjectId) {
            const found = allSubjects.find(s => s.id === selectedSubjectId);
            if (found) renderTopics(found);
        } else {
            document.getElementById('topics-panel').innerHTML = `<div class="curriculum-empty"><i class="fas fa-arrow-left" style="font-size:1.5rem;margin-bottom:10px"></i><p>Select a subject on the left to manage its topics.</p></div>`;
        }
    } catch(e) { showToast('Failed to load curriculum', 'error'); }
}

function renderSubjectList(subjects) {
    const list = document.getElementById('subjects-list');
    if (!subjects.length) { list.innerHTML = `<div class="curriculum-empty"><i class="fas fa-book"></i><p>No subjects yet.</p></div>`; return; }
    list.innerHTML = subjects.map(s => `
        <li class="subject-list-item ${s.id === selectedSubjectId ? 'selected' : ''}" onclick="selectSubject(${s.id})" data-sid="${s.id}">
            <div>
                <div class="sub-name">${esc(s.name)}</div>
                <div class="sub-count">${s.topic_count} topic${s.topic_count !== 1 ? 's' : ''}</div>
            </div>
            <div style="display:flex;gap:4px;flex-shrink:0" onclick="event.stopPropagation()">
                <button class="btn-action warning" title="Rename" onclick="openRenameSubjectModal(${s.id}, '${esc(s.name)}')"><i class="fas fa-pen"></i></button>
                <button class="btn-action danger"  title="Delete" onclick="confirmDelete('subject', ${s.id}, null)"><i class="fas fa-trash"></i></button>
            </div>
        </li>
    `).join('');
}

function selectSubject(id) {
    selectedSubjectId = id;
    document.querySelectorAll('.subject-list-item').forEach(el => el.classList.toggle('selected', parseInt(el.dataset.sid) === id));
    const subject = allSubjects.find(s => s.id === id);
    if (subject) renderTopics(subject);
}

function renderTopics(subject) {
    const panel = document.getElementById('topics-panel');
    document.getElementById('topics-panel-title').textContent = subject.name + ' — Topics';
    if (!subject.topics.length) {
        panel.innerHTML = `<div class="curriculum-empty"><i class="fas fa-list"></i><p>No topics yet. Click "Add Topic" to begin.</p></div>`;
        return;
    }
    panel.innerHTML = `<ul class="topic-list">` + subject.topics.map(t => `
        <li class="topic-list-item" data-tid="${t.id}">
            <span class="topic-name">${esc(t.name)}</span>
            <div style="display:flex;gap:4px">
                <button class="btn-action warning" title="Rename" onclick="openRenameTopicModal(${t.id}, '${esc(t.name)}')"><i class="fas fa-pen"></i></button>
                <button class="btn-action danger"  title="Delete" onclick="deleteTopic(${t.id}, this.closest('li'))"><i class="fas fa-trash"></i></button>
            </div>
        </li>
    `).join('') + `</ul>`;
}

async function addSubject() {
    const name = document.getElementById('add-subject-name').value.trim();
    if (!name) { showModalError('subject-modal-err', 'Subject name is required.'); return; }
    const res = await apiPost('/api/admin/subjects', { name });
    if (res.success) {
        allSubjects.push(res);
        renderSubjectList(allSubjects);
        closeModal('modal-add-subject');
        showToast(`Subject "${name}" added`, 'success');
        await loadOverview();
    } else {
        showModalError('subject-modal-err', res.error);
    }
}

// Rename subject
function openRenameSubjectModal(id, currentName) {
    document.getElementById('rename-subject-id').value = id;
    document.getElementById('rename-subject-input').value = currentName;
    clearModalError('rename-subject-err');
    openModal('modal-rename-subject');
}

async function doRenameSubject() {
    const id   = parseInt(document.getElementById('rename-subject-id').value);
    const name = document.getElementById('rename-subject-input').value.trim();
    if (!name) { showModalError('rename-subject-err', 'Name cannot be empty.'); return; }
    const res = await apiPatch(`/api/admin/subjects/${id}`, { name });
    if (res.success) {
        const subject = allSubjects.find(s => s.id === id);
        if (subject) subject.name = res.name;
        renderSubjectList(allSubjects);
        if (selectedSubjectId === id) document.getElementById('topics-panel-title').textContent = res.name + ' — Topics';
        closeModal('modal-rename-subject');
        showToast('Subject renamed', 'success');
    } else {
        showModalError('rename-subject-err', res.error);
    }
}

// Rename topic
function openRenameTopicModal(id, currentName) {
    document.getElementById('rename-topic-id').value = id;
    document.getElementById('rename-topic-input').value = currentName;
    clearModalError('rename-topic-err');
    openModal('modal-rename-topic');
}

async function doRenameTopic() {
    const id   = parseInt(document.getElementById('rename-topic-id').value);
    const name = document.getElementById('rename-topic-input').value.trim();
    if (!name) { showModalError('rename-topic-err', 'Name cannot be empty.'); return; }
    const res = await apiPatch(`/api/admin/topics/${id}`, { name });
    if (res.success) {
        const subject = allSubjects.find(s => s.id === selectedSubjectId);
        if (subject) {
            const topic = subject.topics.find(t => t.id === id);
            if (topic) topic.name = res.name;
            renderTopics(subject);
        }
        closeModal('modal-rename-topic');
        showToast('Topic renamed', 'success');
    } else {
        showModalError('rename-topic-err', res.error);
    }
}

async function addTopic() {
    if (!selectedSubjectId) { showModalError('topic-modal-err', 'Please select a subject first.'); return; }
    const name = document.getElementById('add-topic-name').value.trim();
    if (!name) { showModalError('topic-modal-err', 'Topic name is required.'); return; }
    const res = await apiPost('/api/admin/topics', { name, subject_id: selectedSubjectId });
    if (res.success) {
        const subject = allSubjects.find(s => s.id === selectedSubjectId);
        if (subject) { subject.topics.push(res); subject.topic_count++; }
        renderSubjectList(allSubjects);
        renderTopics(subject);
        closeModal('modal-add-topic');
        showToast(`Topic "${name}" added`, 'success');
    } else {
        showModalError('topic-modal-err', res.error);
    }
}

async function deleteTopic(id, rowEl) {
    const res = await apiDelete(`/api/admin/topics/${id}`);
    if (res.success) {
        if (rowEl) rowEl.remove();
        const subject = allSubjects.find(s => s.id === selectedSubjectId);
        if (subject) {
            subject.topics = subject.topics.filter(t => t.id !== id);
            subject.topic_count--;
            renderSubjectList(allSubjects);
        }
        showToast('Topic deleted', 'success');
    } else {
        showToast(res.error || 'Delete failed', 'error');
    }
}

// ============================================================
// ASSIGNMENTS
// ============================================================
async function loadAssignments() {
    try {
        const res = await fetch('/api/admin/assignments');
        allAssignments = await res.json();
        renderAssignmentsTable(allAssignments);
    } catch(e) { showToast('Failed to load assignments', 'error'); }
}

function renderAssignmentsTable(assignments) {
    const tbody = document.getElementById('assignments-tbody');
    if (!assignments.length) { tbody.innerHTML = `<tr><td colspan="5"><div class="empty-state"><i class="fas fa-link"></i><p>No assignments yet.</p></div></td></tr>`; return; }
    tbody.innerHTML = assignments.map(a => `
        <tr data-id="${a.id}">
            <td><div style="font-weight:600">${esc(a.teacher_name)}</div><div class="email-cell">${esc(a.teacher_email)}</div></td>
            <td>${esc(a.subject)}</td>
            <td>Sem ${esc(a.semester)}</td>
            <td>${esc(a.section)}</td>
            <td><button class="btn-action danger" onclick="confirmDelete('assignment', ${a.id}, this.closest('tr'))"><i class="fas fa-trash"></i></button></td>
        </tr>
    `).join('');
}

function openAddAssignmentModal() {
    // Always fetch fresh data when opening this modal
    Promise.all([
        fetch('/api/admin/teachers').then(r => r.json()),
        fetch('/api/admin/subjects').then(r => r.json())
    ]).then(([teachers, subjects]) => {
        allTeachers = teachers;
        allSubjects = subjects;

        const tSel = document.getElementById('assign-teacher-sel');
        tSel.innerHTML = '<option value="" disabled selected>Select teacher...</option>' +
            allTeachers.map(t => `<option value="${t.email}">${esc(t.name)} (${esc(t.email)})</option>`).join('');

        const sSel = document.getElementById('assign-subject-sel');
        sSel.innerHTML = '<option value="" disabled selected>Select subject...</option>' +
            allSubjects.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');

        clearModalError('assign-modal-err');
        document.getElementById('assign-section-input').value = '';
        document.getElementById('assign-semester-input').value = '';
        openModal('modal-add-assignment');
    }).catch(() => showToast('Failed to load teachers/subjects', 'error'));
}

async function addAssignment() {
    const teacher_email = document.getElementById('assign-teacher-sel').value;
    const subject_id    = parseInt(document.getElementById('assign-subject-sel').value);
    const section       = document.getElementById('assign-section-input').value.trim();
    const semester      = document.getElementById('assign-semester-input').value.trim();

    if (!teacher_email || !subject_id || !section || !semester) {
        showModalError('assign-modal-err', 'All fields are required.'); return;
    }

    const res = await apiPost('/api/admin/assignments', { teacher_email, subject_id, section, semester });
    if (res.success) {
        allAssignments.push(res);
        renderAssignmentsTable(allAssignments);
        closeModal('modal-add-assignment');
        showToast('Assignment created', 'success');
        await loadOverview();
    } else {
        showModalError('assign-modal-err', res.error);
    }
}

// ============================================================
// STUDENTS
// ============================================================
async function loadStudents() {
    try {
        const res = await fetch('/api/admin/students');
        allStudents = await res.json();
        renderStudentsTable(allStudents);
    } catch(e) { showToast('Failed to load students', 'error'); }
}

function renderStudentsTable(students) {
    const tbody = document.getElementById('students-tbody');
    if (!students.length) { tbody.innerHTML = `<tr><td colspan="6"><div class="empty-state"><i class="fas fa-user-graduate"></i><p>No students registered yet.</p></div></td></tr>`; return; }
    tbody.innerHTML = students.map(s => {
        let sem = s.semester || '?';
        if (sem !== '?' && !sem.toLowerCase().includes('sem')) {
            sem = 'Semester ' + sem;
        }
        return `
        <tr data-id="${s.id}">
            <td><div style="font-weight:600">${esc(s.name)}</div><div class="email-cell">${esc(s.email)}</div></td>
            <td>${esc(s.urn || 'N/A')}</td>
            <td>${esc(sem)} · Section ${esc(s.section || '?')}</td>
            <td>${esc(s.batch_year || 'N/A')}</td>
            <td><button class="btn-action success" onclick="impersonateUser(${s.id})"><i class="fas fa-sign-in-alt"></i> Login As</button></td>
            <td><button class="btn-action warning" onclick="toggleRole(${s.id})"><i class="fas fa-chalkboard-teacher"></i> Make Teacher</button></td>
            <td><button class="btn-action danger" onclick="confirmDelete('student', ${s.id}, this.closest('tr'))"><i class="fas fa-trash"></i></button></td>
        </tr>
        `;
    }).join('');
}

// Role Toggle
async function toggleRole(userId) {
    const res = await apiPost(`/api/admin/users/${userId}/toggle-role`, {});
    if (res.success) {
        showToast(`Role updated to ${res.new_role}`, 'success');
        // Refresh whichever tab we are on
        const activeTab = document.querySelector('.admin-tab-btn.active').dataset.tab;
        if (activeTab === 'teachers') await loadTeachers();
        if (activeTab === 'students') await loadStudents();
        await loadOverview();
    } else {
        showToast(res.error || 'Failed to update role', 'error');
    }
}

// Admin Impersonation
function impersonateUser(userId) {
    if (confirm('Are you sure you want to log in as this user? You will need to log back in as admin later.')) {
        window.location.href = `/api/admin/impersonate/${userId}`;
    }
}

// Student search
document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('student-search');
    if (searchInput) {
        searchInput.addEventListener('input', () => {
            const q = searchInput.value.toLowerCase();
            const filtered = allStudents.filter(s =>
                (s.name || '').toLowerCase().includes(q) ||
                (s.email || '').toLowerCase().includes(q) ||
                (s.urn || '').toLowerCase().includes(q)
            );
            renderStudentsTable(filtered);
        });
    }
});

// ============================================================
// CONFIRM DELETE MODAL
// ============================================================
function confirmDelete(type, id, rowEl) {
    deleteContext = { type, id, rowEl };
    const labels = { teacher: 'teacher', subject: 'subject and all its topics', assignment: 'assignment', student: 'student and all their interview data' };
    document.getElementById('confirm-delete-msg').textContent = `Are you sure you want to permanently delete this ${labels[type] || type}? This action cannot be undone.`;
    openModal('modal-confirm-delete');
}

async function doConfirmedDelete() {
    const { type, id, rowEl } = deleteContext;
    const endpoints = { teacher: `/api/admin/teachers/${id}`, subject: `/api/admin/subjects/${id}`, assignment: `/api/admin/assignments/${id}`, student: `/api/admin/students/${id}` };
    const res = await apiDelete(endpoints[type]);
    if (res.success) {
        if (rowEl) rowEl.remove();
        closeModal('modal-confirm-delete');
        showToast('Deleted successfully', 'success');
        // Refresh local state
        if (type === 'teacher')    { allTeachers    = allTeachers.filter(x => x.id !== id); renderTeachersTable(allTeachers); }
        if (type === 'subject')    { allSubjects     = allSubjects.filter(x => x.id !== id); if (selectedSubjectId === id) { selectedSubjectId = null; document.getElementById('topics-panel').innerHTML = '<div class="curriculum-empty"><p>Select a subject to manage topics.</p></div>'; } renderSubjectList(allSubjects); }
        if (type === 'assignment') { allAssignments  = allAssignments.filter(x => x.id !== id); renderAssignmentsTable(allAssignments); }
        if (type === 'student')    { allStudents     = allStudents.filter(x => x.id !== id); renderStudentsTable(allStudents); }
        await loadOverview();
    } else {
        showToast(res.error || 'Delete failed', 'error');
        closeModal('modal-confirm-delete');
    }
}

// ============================================================
// MODAL HELPERS
// ============================================================
function openModal(id) {
    document.getElementById(id).classList.add('active');
}

function closeModal(id) {
    document.getElementById(id).classList.remove('active');
}

function openAddTopicModal() {
    if (!selectedSubjectId) { showToast('Select a subject first', 'info'); return; }
    const subject = allSubjects.find(s => s.id === selectedSubjectId);
    document.getElementById('add-topic-subject-label').textContent = subject ? subject.name : '';
    document.getElementById('add-topic-name').value = '';
    clearModalError('topic-modal-err');
    openModal('modal-add-topic');
}

// Close modal on overlay click
document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.admin-modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('active'); });
    });
});

function showModalError(id, msg) {
    const el = document.getElementById(id);
    el.textContent = msg;
    el.style.display = 'block';
}

function clearModalError(id) {
    const el = document.getElementById(id);
    if (el) { el.textContent = ''; el.style.display = 'none'; }
}

// ============================================================
// TOAST NOTIFICATIONS
// ============================================================
function showToast(message, type = 'info') {
    const icons = { success: 'fa-check-circle', error: 'fa-exclamation-circle', info: 'fa-info-circle' };
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast-item ${type}`;
    el.innerHTML = `<i class="fas ${icons[type]}"></i> ${message}`;
    container.appendChild(el);
    setTimeout(() => {
        el.classList.add('removing');
        setTimeout(() => el.remove(), 300);
    }, 3500);
}

// ============================================================
// API UTILITIES
// ============================================================
async function apiPost(url, data) {
    try {
        const res = await fetch(url, { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data) });
        return await res.json();
    } catch(e) { return { error: 'Network error. Please try again.' }; }
}

async function apiPatch(url, data) {
    try {
        const res = await fetch(url, { method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data) });
        return await res.json();
    } catch(e) { return { error: 'Network error.' }; }
}

async function apiDelete(url) {
    try {
        const res = await fetch(url, { method: 'DELETE' });
        return await res.json();
    } catch(e) { return { error: 'Network error.' }; }
}

// ============================================================
// QUICK ACTIONS (Overview tab)
// ============================================================
function quickAddTeacher() { openModal('modal-add-teacher'); clearModalError('teacher-modal-err'); document.getElementById('add-teacher-name').value = ''; document.getElementById('add-teacher-email').value = ''; document.getElementById('add-teacher-pw').value = ''; }
function quickAddSubject()  { switchTab('curriculum'); setTimeout(() => openModal('modal-add-subject'), 100); }
function quickAssign()      { switchTab('assignments'); setTimeout(() => openAddAssignmentModal(), 300); }

// ---- Escape helper to prevent XSS ----
function esc(str) {
    if (!str && str !== 0) return '';
    return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
