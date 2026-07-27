export class UIStateEngine {
    constructor() {
        this.activeOverlay = null; // 'chat', 'participants', 'settings', 'whiteboard', 'host-tools'
        this.activeDropdown = null;
        
        // Listen to outside clicks to close dropdowns
        document.addEventListener('click', (e) => {
            if (!e.target.closest('.zoom-dropdown') && !e.target.closest('[data-action="toggleDropdown"]')) {
                this.closeDropdowns();
            }
        });
    }

    lockBody() {
        document.body.style.overflow = 'hidden';
    }

    unlockBody() {
        document.body.style.overflow = '';
    }

    closeAllOverlays() {
        // Hide Drawers
        const sidebar = document.getElementById('right-sidebar');
        if (sidebar) { sidebar.style.display = 'none'; sidebar.classList.remove('open'); }
        
        // Hide Modals/Sheets
        document.querySelectorAll('.meeting-modal, #settings-modal, #end-meeting-modal').forEach(m => {
            m.style.display = 'none';
        });

        // Hide Whiteboard
        const wb = document.getElementById('whiteboard-overlay');
        if (wb) wb.style.display = 'none';

        this.unlockBody();
        this.activeOverlay = null;
    }

    openOverlay(id, type) {
        this.closeDropdowns();
        if (this.activeOverlay === id) {
            this.closeAllOverlays();
            return;
        }
        
        this.closeAllOverlays();
        this.lockBody();
        
        if (type === 'drawer') {
            const sidebar = document.getElementById('right-sidebar');
            if (sidebar) {
                sidebar.classList.add('open');
                sidebar.style.display = 'flex';
                const isParts = (id === 'participants' || id === 'people');
                document.getElementById('chat-list').style.display = (id === 'chat') ? 'flex' : 'none';
                document.getElementById('people-list').style.display = isParts ? 'flex' : 'none';
                document.getElementById('chat-input-area').style.display = (id === 'chat') ? 'block' : 'none';
                
                const titleMap = { 'chat': 'Meeting Chat', 'participants': 'Participants', 'people': 'Participants' };
                const titleEl = document.querySelector('.sidebar-header-title');
                if (titleEl) titleEl.innerText = titleMap[id] || 'Participants';

                if (isParts && window.meetingEngine) {
                    this.renderParticipantList(window.meetingEngine.room, window.isHost);
                }
            }
        } else if (type === 'modal' || type === 'sheet') {
            const m = document.getElementById(id);
            if (m) m.style.display = 'flex';
        } else if (type === 'fullscreen') {
            const m = document.getElementById(id);
            if (m) m.style.display = 'flex'; // Usually the whiteboard
        }
        
        this.activeOverlay = id;
    }

    closeDropdowns() {
        document.querySelectorAll('.zoom-dropdown').forEach(m => m.style.display = 'none');
        this.activeDropdown = null;
    }

    toggleDropdown(event, menuId) {
        const el = document.getElementById(menuId);
        if (!el) return;
        const isOpen = (el.style.display === 'flex');
        this.closeDropdowns();
        
        if (!isOpen) {
            el.style.display = 'flex';
            this.activeDropdown = menuId;

            // Dynamic Anchoring based on the invoking button
            if (event && event.currentTarget) {
                const rect = event.currentTarget.getBoundingClientRect();
                const viewport = document.documentElement.getAttribute('data-viewport');
                
                // Reset inline styles first
                el.style.top = 'auto'; el.style.bottom = 'auto'; el.style.left = 'auto'; el.style.right = 'auto';
                
                if (viewport === 'mobile-landscape' || viewport === 'tablet-landscape') {
                    // Control bar is usually on the left or condensed. Anchor relatively.
                    el.style.bottom = 'auto';
                    
                    // X-Axis collision check
                    const elWidth = el.offsetWidth || 260;
                    let targetLeft = rect.right + 10;
                    if (targetLeft + elWidth > window.innerWidth) {
                        targetLeft = rect.left - elWidth - 10;
                        if (targetLeft < 10) targetLeft = 10;
                    }
                    el.style.left = targetLeft + 'px';
                    
                    // Y-Axis collision check
                    const elHeight = el.offsetHeight || 300;
                    let targetTop = Math.max(10, rect.top);
                    if (targetTop + elHeight > window.innerHeight - 10) {
                        targetTop = window.innerHeight - elHeight - 10;
                        if (targetTop < 10) targetTop = 10;
                    }
                    el.style.top = targetTop + 'px';
                } else {
                    // Portrait or Desktop: anchor above the button
                    el.style.bottom = (window.innerHeight - rect.top + 10) + 'px';
                    
                    // Center align horizontally or push from edge
                    const elWidth = el.offsetWidth || 260;
                    let leftPos = rect.left + (rect.width / 2) - (elWidth / 2);
                    
                    // Prevent bleeding off screen
                    if (leftPos < 10) leftPos = 10;
                    if (leftPos + elWidth > window.innerWidth - 10) leftPos = window.innerWidth - elWidth - 10;
                    
                    el.style.left = leftPos + 'px';
                }
            }
        }
    }

    showToast(message, isError = false) {
        // Build toast dynamically to avoid relying on specific HTML presence
        let container = document.getElementById('toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'toast-container';
            container.style.cssText = 'position:fixed; top:20px; left:50%; transform:translateX(-50%); z-index:9999; display:flex; flex-direction:column; gap:10px; pointer-events:none;';
            document.body.appendChild(container);
        }
        
        const toast = document.createElement('div');
        toast.style.cssText = `background: ${isError ? 'var(--zoom-red, #E8173D)' : 'var(--zoom-panel, #2D2D2D)'}; color: white; padding: 12px 24px; border-radius: 8px; font-size: 14px; box-shadow: 0 4px 12px rgba(0,0,0,0.5); font-family: sans-serif; transition: opacity 0.3s ease;`;
        toast.innerText = message;
        
        container.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }

    renderParticipantList(room, isHost) {
        const peopleList = document.getElementById('people-list');
        if (!peopleList) return;
        
        let myName = "You";
        let isMicEnabled = true;
        let isCamEnabled = true;
        
        if (room && room.localParticipant) {
            myName = room.localParticipant.name || room.localParticipant.identity || "You";
            isMicEnabled = room.localParticipant.isMicrophoneEnabled;
            isCamEnabled = room.localParticipant.isCameraEnabled;
        } else if (window.currentUser) {
            myName = window.currentUser;
        }
        
        let remoteCount = 0;
        let remoteHTML = '';
        
        if (room && room.remoteParticipants) {
            room.remoteParticipants.forEach(p => {
                if (p.identity && p.identity.startsWith('agent-')) return;
                remoteCount++;
                let pControls = '';
                if (isHost) {
                    pControls = `<div class="host-participant-controls" style="margin-top:8px; display:flex; gap:8px;">
                        <button onclick="socket.emit('host_command', {room: window.ROOM_ID, command: 'ask_unmute_participant', target_id: '${p.identity}'})" style="padding:6px 12px; font-size:0.8rem; border-radius:6px; background:rgba(10, 132, 255, 0.2); border:none; color:white; cursor:pointer; transition:0.2s;">Ask to Unmute</button>
                        <button onclick="socket.emit('host_command', {room: window.ROOM_ID, command: 'mute_participant', target_id: '${p.identity}'})" style="padding:6px 12px; font-size:0.8rem; border-radius:6px; background:rgba(232, 23, 61, 0.2); border:none; color:white; cursor:pointer; transition:0.2s;">Mute</button>
                    </div>`;
                }

                remoteHTML += `<div class="participant-item" style="display:flex; flex-direction:column; padding:12px; border-bottom:1px solid rgba(255,255,255,0.05);">
                    <div style="display:flex; align-items:center; justify-content:space-between;">
                        <div class="participant-info" style="display:flex; align-items:center; gap:12px;">
                            <img src="https://ui-avatars.com/api/?name=${encodeURIComponent(p.name || p.identity)}&background=2a2a2a&color=fff&size=32" style="border-radius:50%;">
                            <span style="font-size:0.95rem; font-weight:500;">${p.name || p.identity}</span>
                        </div>
                        <div class="participant-icons" style="display:flex; gap:12px; font-size:1rem;">
                            ${p.isMicrophoneEnabled ? '<i class="fas fa-microphone" style="color:#aaa;"></i>' : '<i class="fas fa-microphone-slash" style="color:var(--zoom-red);"></i>'}
                            ${p.isCameraEnabled ? '<i class="fas fa-video" style="color:#aaa;"></i>' : '<i class="fas fa-video-slash" style="color:var(--zoom-red);"></i>'}
                        </div>
                    </div>
                    ${pControls}
                </div>`;
            });
        }
        
        const totalCount = 1 + remoteCount;
        const sidebarTitle = document.querySelector('.sidebar-header-title');
        if (sidebarTitle) {
            sidebarTitle.innerText = `Participants (${totalCount})`;
        }
        const badge = document.getElementById('participant-count-badge');
        if (badge) {
            badge.innerText = totalCount;
        }

        let hostControls = '';
        if (isHost) {
            hostControls = `<div style="display:flex; justify-content:space-between; margin-bottom: 12px; gap:8px;">
                <button class="host-action-btn" onclick="socket.emit('host_command', {room: window.ROOM_ID, command: 'mute_all', target_id: 'all'})" style="flex:1; padding:8px; border-radius:6px; border:none; background:rgba(232, 23, 61, 0.2); color:white; font-weight:500; cursor:pointer; transition:0.2s;">Mute All</button>
                <button class="host-action-btn" onclick="socket.emit('host_command', {room: window.ROOM_ID, command: 'ask_unmute_all', target_id: 'all'})" style="flex:1; padding:8px; border-radius:6px; border:none; background:rgba(10, 132, 255, 0.2); color:white; font-weight:500; cursor:pointer; transition:0.2s;">Ask to Unmute</button>
            </div>`;
        }
        
        let listHTML = hostControls + `<div class="participant-item" style="display:flex; align-items:center; justify-content:space-between; padding:12px; border-bottom:1px solid rgba(255,255,255,0.05);">
            <div class="participant-info" style="display:flex; align-items:center; gap:12px;">
                <img src="https://ui-avatars.com/api/?name=${encodeURIComponent(myName)}&background=2a2a2a&color=fff&size=32" style="border-radius:50%;">
                <span style="font-size:0.95rem; font-weight:500;">${myName} ${isHost ? '(Host, Me)' : '(Me)'}</span>
            </div>
            <div class="participant-icons" style="display:flex; gap:12px; font-size:1rem;">
                ${isMicEnabled ? '<i class="fas fa-microphone" style="color:#aaa;"></i>' : '<i class="fas fa-microphone-slash" style="color:var(--zoom-red);"></i>'}
                ${isCamEnabled ? '<i class="fas fa-video" style="color:#aaa;"></i>' : '<i class="fas fa-video-slash" style="color:var(--zoom-red);"></i>'}
            </div>
        </div>` + remoteHTML;
        
        peopleList.innerHTML = listHTML;
    }
}
