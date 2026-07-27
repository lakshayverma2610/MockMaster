import { MeetingEngine } from './engine_meeting.js?v=11.0';
import { UIStateEngine } from './engine_ui.js?v=11.0';
import { CollaborationEngine } from './engine_collaboration.js?v=11.0';
import { LayoutEngine } from './engine_layout.js?v=11.0';

// Global orchestrator setup
window.ROOM_ID = location.pathname.split('/').pop();
window.MeetingTimings = [];
window.isScreenSharing = false; // Track screen sharing state

function logTiming(event) {
    const time = performance.now();
    window.MeetingTimings.push({ event, time });
    console.log(`[BOOT] ${event} at ${Math.round(time)}ms`);
}

// Instantiation
const layout = new LayoutEngine();
const ui = new UIStateEngine();
const meeting = new MeetingEngine();
const collab = new CollaborationEngine(window.ROOM_ID, "Student"); // We'll update identity after token

// Bind Cross-Engine dependencies
collab.onShowToast = (msg, isErr) => ui.showToast(msg, isErr);
meeting.onParticipantsChanged = () => ui.renderParticipantList(meeting.room, window.isHost);

// ==========================================
// LOCAL VIDEO (own camera tile)
// ==========================================
meeting.onLocalVideoPublished = (track) => {
    let localCard = document.getElementById('local-video-card');
    if (!localCard) {
        localCard = document.createElement('div');
        localCard.className = 'video-card local';
        localCard.id = 'local-video-card';
        // Include an avatar so initials show when camera is off
        const localName = meeting.room?.localParticipant?.name || meeting.room?.localParticipant?.identity || 'You';
        const initial = localName.charAt(0).toUpperCase();
        localCard.innerHTML = `<video id="local-video" autoplay playsinline muted></video><div class="video-label"><i class="fas fa-microphone" id="local-mic-icon"></i> You</div><div class="avatar" id="avatar-local" style="display:none;">${initial}</div>`;
        document.getElementById('video-grid').appendChild(localCard);
    }
    const vid = document.getElementById('local-video');
    if (vid) track.attach(vid);
    // Show video, hide avatar
    const localVid = document.getElementById('local-video');
    if (localVid) localVid.style.display = '';
    const localAvatar = document.getElementById('avatar-local');
    if (localAvatar) localAvatar.style.display = 'none';
    layout.adjustVideoLayout();
};

// When local user turns camera OFF – show their initials avatar
meeting.onLocalVideoUnpublished = () => {
    const localVid = document.getElementById('local-video');
    if (localVid) localVid.style.display = 'none';
    const localAvatar = document.getElementById('avatar-local');
    if (localAvatar) localAvatar.style.display = 'flex';
};

// ==========================================
// CHANGE 2 & 6 & 8: Remote video track logic
// - Screen share keeps camera tile pinned
// - Camera-off participants still show initials card
// - When camera re-enabled after screen share, video replaces initials correctly
// ==========================================
meeting.onVideoTrackSubscribed = (track, participant, isScreen) => {
    if (isScreen) {
        // CHANGE 6: Screen share – create a separate dedicated card, don't replace camera card
        const screenCardId = `screen-${participant.sid}`;
        let screenCard = document.getElementById(screenCardId);
        if (!screenCard) {
            screenCard = document.createElement('div');
            screenCard.className = 'video-card screen-share-card';
            screenCard.id = screenCardId;
            const pName = participant.name || participant.identity || 'Student';
            screenCard.innerHTML = `<div class="video-label"><i class="fas fa-desktop" style="margin-right:4px;"></i>${pName}'s Screen</div>`;
            // Prepend so screen share appears prominently
            const grid = document.getElementById('video-grid');
            grid.insertBefore(screenCard, grid.firstChild);
        }
        const vid = track.attach();
        vid.id = `screenvid-${participant.sid}`;
        screenCard.insertBefore(vid, screenCard.firstChild);

        // CHANGE 6: Disable gallery view while screen sharing is active
        window.isScreenSharing = true;
        const galleryMenuItem = document.getElementById('gallery-view-menu-item');
        if (galleryMenuItem) galleryMenuItem.style.opacity = '0.4';

        layout.adjustVideoLayout();
        return;
    }

    // Regular camera track
    let card = document.getElementById(`part-${participant.sid}`);
    if (!card) {
        // CHANGE 8: Always create card so participant is always visible
        card = document.createElement('div');
        card.className = 'video-card';
        card.id = `part-${participant.sid}`;
        const pName = participant.name || participant.identity || 'Student';
        card.innerHTML = `<div class="video-label">${pName}</div><div class="avatar" id="avatar-${participant.sid}">${pName.charAt(0).toUpperCase()}</div>`;
        document.getElementById('video-grid').appendChild(card);
    }

    // Remove any existing video element (CHANGE 2: fixes re-attach after screen share)
    const existingVid = document.getElementById(`vid-${participant.sid}`);
    if (existingVid) existingVid.remove();

    const vid = track.attach();
    vid.id = `vid-${participant.sid}`;
    card.insertBefore(vid, card.firstChild);

    // Hide initials, show video
    const avatar = document.getElementById(`avatar-${participant.sid}`);
    if (avatar) avatar.style.display = 'none';

    layout.adjustVideoLayout();
};

meeting.onVideoTrackUnsubscribed = (track, participant) => {
    track.detach();

    // Check if it's a screen share track
    const screenVid = document.getElementById(`screenvid-${participant.sid}`);
    if (screenVid) {
        screenVid.remove();
        const screenCard = document.getElementById(`screen-${participant.sid}`);
        if (screenCard) screenCard.remove();

        // CHANGE 6: Re-enable gallery view when screen sharing stops
        window.isScreenSharing = false;
        const galleryMenuItem = document.getElementById('gallery-view-menu-item');
        if (galleryMenuItem) galleryMenuItem.style.opacity = '1';

        // CHANGE 2: After screen share ends, restore camera video if participant has camera on
        // The camera track subscription event will fire separately to re-attach video
        layout.adjustVideoLayout();
        return;
    }

    // Regular camera video unsubscribed
    const vid = document.getElementById(`vid-${participant.sid}`);
    if (vid) vid.remove();

    // CHANGE 8: Show initials (don't remove the card – keep participant visible)
    const avatar = document.getElementById(`avatar-${participant.sid}`);
    if (avatar) avatar.style.display = 'flex';

    layout.adjustVideoLayout();
};

meeting.onAudioTrackSubscribed = (track, participant) => {
    const audio = track.attach();
    audio.id = `audio-${participant.sid}`;
    document.body.appendChild(audio);
};

meeting.onAudioTrackUnsubscribed = (track, participant) => {
    track.detach();
    const audio = document.getElementById(`audio-${participant.sid}`);
    if (audio) audio.remove();
};

// Show initials when a remote participant's camera is muted (turned off)
meeting.onVideoTrackMuted = (pub, participant) => {
    // Skip local participant – handled by onLocalVideoUnpublished
    if (!participant || participant.isLocal) return;
    // Skip screen share tracks
    if (pub.source === LivekitClient.Track.Source.ScreenShare) return;
    const vid = document.getElementById(`vid-${participant.sid}`);
    if (vid) vid.style.display = 'none';
    const avatar = document.getElementById(`avatar-${participant.sid}`);
    if (avatar) avatar.style.display = 'flex';
};

// Restore video when a remote participant's camera is unmuted (turned back on)
meeting.onVideoTrackUnmuted = (pub, participant) => {
    if (!participant || participant.isLocal) return;
    if (pub.source === LivekitClient.Track.Source.ScreenShare) return;
    const vid = document.getElementById(`vid-${participant.sid}`);
    if (vid) vid.style.display = '';
    const avatar = document.getElementById(`avatar-${participant.sid}`);
    if (avatar) avatar.style.display = 'none';
};

// ==========================================
// CHANGE 8: When a remote participant connects (even without publishing camera),
// create their initials card immediately so they're always visible in gallery
// ==========================================
function ensureParticipantCard(participant) {
    const cardId = `part-${participant.sid}`;
    if (document.getElementById(cardId)) return; // already exists
    const card = document.createElement('div');
    card.className = 'video-card';
    card.id = cardId;
    const pName = participant.name || participant.identity || 'Student';
    card.innerHTML = `<div class="video-label">${pName}</div><div class="avatar" id="avatar-${participant.sid}">${pName.charAt(0).toUpperCase()}</div>`;
    document.getElementById('video-grid').appendChild(card);
    layout.adjustVideoLayout();
}

function removeParticipantCard(participant) {
    const card = document.getElementById(`part-${participant.sid}`);
    if (card) card.remove();
    const audio = document.getElementById(`audio-${participant.sid}`);
    if (audio) audio.remove();
    const screenCard = document.getElementById(`screen-${participant.sid}`);
    if (screenCard) screenCard.remove();
    layout.adjustVideoLayout();
}

// ==========================================
// PROGRESSIVE BOOT MANAGER
// ==========================================
window.BootManager = {
    start: async () => {
        logTiming("Script Start");
        
        window.BootManager.setStatus("Initializing shell...");
        const controls = document.querySelectorAll('.control-btn');
        controls.forEach(c => c.disabled = true);
        logTiming("Shell Rendered");
        
        window.BootManager.setStatus("Connecting to room...");
        try {
            await meeting.connect(window.ROOM_ID, window.LIVEKIT_URL);
            const pName = meeting.room?.localParticipant?.name || meeting.room?.localParticipant?.identity || "Student";
            collab.username = pName;
            collab.connectSocket();
            ui.renderParticipantList(meeting.room, window.isHost);
            logTiming("LiveKit & Socket Connected");

            // CHANGE 8: Bind participant connected/disconnected to ensure cards always visible
            meeting.room.on(LivekitClient.RoomEvent.ParticipantConnected, (participant) => {
                ensureParticipantCard(participant);
                ui.renderParticipantList(meeting.room, window.isHost);
            });
            meeting.room.on(LivekitClient.RoomEvent.ParticipantDisconnected, (participant) => {
                removeParticipantCard(participant);
                ui.renderParticipantList(meeting.room, window.isHost);
            });

            // Render existing remote participants who are already in the room
            meeting.room.remoteParticipants.forEach((participant) => {
                ensureParticipantCard(participant);
            });

            // CHANGE 3: Show host End button in "More" menu on mobile for hosts
            if (window.isHost) {
                const mobileEndBtn = document.getElementById('mobile-end-more-btn');
                if (mobileEndBtn) mobileEndBtn.style.display = 'flex';
                // Also show host tools item in more menu
                const mobileHostItem = document.getElementById('mobile-host-tools-item');
                if (mobileHostItem) mobileHostItem.style.display = 'flex';
            }

            // Set End/Leave button label: host sees "End", participants see "Leave"
            const endLeaveBtn = document.getElementById('btn-end-leave');
            if (endLeaveBtn) {
                endLeaveBtn.textContent = window.isHost ? 'End' : 'Leave';
            }

        } catch (e) {
            window.BootManager.setStatus("Connection failed.", true);
            ui.showToast("Connection failed: " + e.message, true);
            return;
        }
        
        window.BootManager.setStatus("Preparing media...");
        try {
            await meeting.publishMedia();
            logTiming("Media Published");
        } catch (e) {
            console.warn("No initial media:", e);
        }
        
        const overlay = document.getElementById('boot-overlay');
        if (overlay) overlay.style.display = 'none';
        controls.forEach(c => c.disabled = false);
        logTiming("Ready for Interaction");

        // CHANGE 7: Handle accidental browser close – only fires on actual tab/window close
        // Uses 'pagehide' which is more reliable than 'beforeunload' and won't fire on tab switch
        window.addEventListener('pagehide', (e) => {
            // e.persisted = true means page is going into BFCache (back-forward cache), not truly closing
            if (!e.persisted) {
                // Synchronously disconnect so LiveKit removes the participant immediately
                if (meeting && meeting.room) {
                    meeting.room.disconnect();
                }
            }
        });
    },
    setStatus: (msg, isErr = false) => {
        const el = document.getElementById('boot-status');
        if (el) { el.innerText = msg; if (isErr) el.style.color = 'var(--zoom-red)'; }
    }
};

// ==========================================
// CONTROL REGISTRY
// ==========================================
window.BreakoutControls = {
    toggleMic: {
        action: async (el) => {
            const btn = el.closest('#btn-mic') || el;
            try {
                const isEnabled = await meeting.toggleMic();
                const icon = btn.querySelector('i');
                const span = btn.querySelector('span');
                if (!isEnabled) {
                    if (icon) icon.className = 'fas fa-microphone-slash';
                    if (span) span.innerText = 'Unmute';
                    btn.classList.add('muted');
                } else {
                    if (icon) icon.className = 'fas fa-microphone';
                    if (span) span.innerText = 'Mute';
                    btn.classList.remove('muted');
                }
                if (window.meetingEngine) ui.renderParticipantList(window.meetingEngine.room, window.isHost);
            } catch(e) {
                ui.showToast("Microphone error: " + e.message, true);
            }
        }
    },
    toggleVideo: {
        action: async (el) => {
            const btn = el.closest('#btn-video') || el;
            try {
                const isEnabled = await meeting.toggleVideo();
                const icon = btn.querySelector('i');
                const span = btn.querySelector('span');
                if (!isEnabled) {
                    if (icon) icon.className = 'fas fa-video-slash';
                    if (span) span.innerText = 'Start Video';
                    btn.classList.add('muted');
                } else {
                    if (icon) icon.className = 'fas fa-video';
                    if (span) span.innerText = 'Stop Video';
                    btn.classList.remove('muted');
                }
                if (window.meetingEngine) ui.renderParticipantList(window.meetingEngine.room, window.isHost);
            } catch(e) {
                ui.showToast("Camera error: " + e.message, true);
            }
        }
    },
    openDrawer: { action: (el) => ui.openOverlay(el.getAttribute('data-tab'), 'drawer') },
    openHostTools: { action: () => ui.openOverlay('host-tools-modal', 'modal') },
    openWhiteboard: {
        action: () => {
            ui.openOverlay('whiteboard-overlay', 'fullscreen');
            const canvas = document.getElementById('whiteboard-canvas');
            if (canvas) {
                canvas.width = window.innerWidth;
                canvas.height = window.innerHeight;
                collab.initWhiteboard(canvas);
                layout.initWhiteboardResize(canvas, collab.wbContext);
            }
        }
    },
    clearWhiteboard: { action: () => collab.clearWhiteboard() },
    toggleDropdown: { 
        action: async (el, e) => {
            const targetEl = el.closest('[data-menu]') || el;
            const menuId = targetEl.getAttribute('data-menu');
            ui.toggleDropdown(e, menuId);
            if (menuId === 'audio-menu' || menuId === 'video-menu') {
                const kind = (menuId === 'audio-menu') ? 'audioinput' : 'videoinput';
                const listEl = document.getElementById(menuId === 'audio-menu' ? 'audio-devices-list' : 'video-devices-list');
                if (listEl) {
                    try {
                        let devices = await navigator.mediaDevices.enumerateDevices();
                        let matching = devices.filter(d => d.kind === kind);
                        
                        // Fallback trigger if labels are hidden before permission prompt
                        if (matching.length === 0 || matching.every(d => !d.label)) {
                            try {
                                const stream = await navigator.mediaDevices.getUserMedia({ audio: kind === 'audioinput', video: kind === 'videoinput' });
                                stream.getTracks().forEach(t => t.stop());
                                devices = await navigator.mediaDevices.enumerateDevices();
                                matching = devices.filter(d => d.kind === kind);
                            } catch(pErr) { console.warn("Permission prompt fallback skipped:", pErr); }
                        }

                        listEl.innerHTML = '';
                        if (matching.length === 0) {
                            const defName = kind === 'videoinput' ? 'Default Camera' : 'Default Microphone';
                            listEl.innerHTML = `<div class="zoom-dropdown-item" style="cursor:pointer;" onclick="ui.closeDropdowns()"><span style="display:flex; align-items:center;"><i class="fas fa-check" style="color:var(--zoom-green); margin-right:8px;"></i>${defName}</span></div>`;
                        } else {
                            if (!window.activeDevices) window.activeDevices = {};
                            matching.forEach((d, index) => {
                                const item = document.createElement('div');
                                item.className = 'zoom-dropdown-item';
                                item.style.cursor = 'pointer';
                                
                                const activeId = window.activeDevices[kind];
                                const isSelected = activeId ? (activeId === d.deviceId) : (index === 0);
                                const checkIcon = isSelected ? '<i class="fas fa-check" style="color:var(--zoom-green); margin-right:8px;"></i>' : '<span style="width:16px; display:inline-block; margin-right:8px;"></span>';
                                
                                const label = d.label || (kind === 'videoinput' ? `Camera ${index + 1}` : `Microphone ${index + 1}`);
                                item.innerHTML = `<span style="display:flex; align-items:center; word-break:break-word; font-size:0.85rem;">${checkIcon}${label}</span>`;
                                
                                item.onclick = async () => {
                                    try {
                                        await meeting.switchDevice(kind, d.deviceId);
                                        window.activeDevices[kind] = d.deviceId;
                                        ui.closeDropdowns();
                                        ui.showToast(`Switched to ${label}`);
                                    } catch(err) {
                                        ui.showToast(`Device switch failed: ${err.message}`, true);
                                    }
                                };
                                listEl.appendChild(item);
                            });
                        }
                    } catch(err) { console.warn("Enum failed:", err); }
                }
            }
        } 
    },
    closeOverlay: { action: () => ui.closeAllOverlays() },
    toggleReactions: { 
        action: () => {
            const moreBtn = document.getElementById('btn-more');
            ui.toggleDropdown({ currentTarget: moreBtn }, 'reaction-menu');
        }
    },
    sendReaction: { 
        action: (el) => {
            collab.sendReaction(el.getAttribute('data-emoji'));
            ui.closeDropdowns();
        } 
    },
    toggleRaiseHand: {
        action: (el) => {
            window.isHandRaised = !window.isHandRaised;
            const span = el.querySelector('span');
            const icon = el.querySelector('i');
            if (window.isHandRaised) {
                if (span) span.innerText = "Lower Hand";
                if (icon) icon.className = "fas fa-hand-slash";
                el.style.background = "rgba(224, 40, 40, 0.2)";
                el.style.color = "#ff4d4d";
                collab.sendReaction("✋");
            } else {
                if (span) span.innerText = "Raise Hand";
                if (icon) icon.className = "fas fa-hand";
                el.style.background = "rgba(10, 132, 255, 0.1)";
                el.style.color = "var(--brand-blue)";
            }
            ui.closeDropdowns();
        }
    },
    toggleBRB: {
        action: (el) => {
            window.isBRB = !window.isBRB;
            const span = el.querySelector('span');
            const icon = el.querySelector('i');
            if (window.isBRB) {
                if (span) span.innerText = "Back in Session";
                if (icon) icon.className = "fas fa-user-check";
                el.style.background = "rgba(255, 193, 7, 0.2)";
                el.style.color = "#ffc107";
                collab.sendReaction("⏳");
            } else {
                if (span) span.innerText = "Be Right Back";
                if (icon) icon.className = "fas fa-hourglass-half";
                el.style.background = "rgba(255, 255, 255, 0.05)";
                el.style.color = "#ccc";
            }
            ui.closeDropdowns();
        }
    },
    aiCoach: {
        action: (el) => {
            const iconSpan = el.querySelector('span.ai-text') || el.querySelector('span');
            if (iconSpan) iconSpan.innerText = "Analyzing...";
            el.style.opacity = '0.5';
            ui.closeDropdowns();
            
            collab.onAICoachStateChange = (state) => {
                if (state === 'ready') {
                    if (iconSpan) iconSpan.innerText = "Ask AI Coach";
                    el.style.opacity = '1';
                }
            };
            collab.requestAICoach();
        }
    },
    shareScreen: {
        action: async (el) => {
            ui.closeDropdowns();
            try {
                const isSharing = await meeting.toggleScreenShare();
                const span = el.querySelector('span') || el;
                if (isSharing) {
                    el.classList.add('active');
                    if (span) span.innerHTML = '<i class="fas fa-desktop"></i> Stop Share';
                    ui.showToast("Screen sharing started");
                } else {
                    el.classList.remove('active');
                    if (span) span.innerHTML = '<i class="fas fa-arrow-up-from-bracket"></i> Share Screen';
                    ui.showToast("Screen sharing stopped");
                }
            } catch (e) {
                ui.showToast(e.message, true);
            }
        }
    },
    sendChat: {
        action: () => {
            const input = document.getElementById('chat-msg') || document.getElementById('chat-input');
            if (input && input.value && input.value.trim()) {
                const text = input.value.trim();
                collab.sendChat(text);
                input.value = '';
            }
        }
    },
    endSession: { 
        action: () => {
            const btn = document.getElementById('btn-end-for-all');
            if (btn) btn.style.display = window.isHost ? 'block' : 'none';
            ui.openOverlay('end-meeting-modal', 'modal'); 
        } 
    },
    confirmLeave: { 
        action: async () => { 
            if (meeting) await meeting.disconnect(); 
            window.location.href = '/my-breakout-reports'; 
        } 
    },
    confirmEndForAll: { 
        action: async () => { 
            if (collab && collab.socket) {
                collab.socket.emit('host_command', { room: window.ROOM_ID, command: 'end_meeting' });
            }
            if (meeting) await meeting.disconnect(); 
            window.location.href = '/my-breakout-reports'; 
        } 
    }
};

// Global Listeners
document.addEventListener('DOMContentLoaded', () => {
    window.BootManager.start();
});

document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (target) {
        const actionName = target.getAttribute('data-action');
        if (window.BreakoutControls[actionName]) {
            if (actionName !== 'toggleDropdown') e.preventDefault();
            window.BreakoutControls[actionName].action(target, e);
        }
    }
});

// Device Switching Binds
document.getElementById('camera-select')?.addEventListener('change', (e) => meeting.switchDevice('videoinput', e.target.value));
document.getElementById('mic-select')?.addEventListener('change', (e) => meeting.switchDevice('audioinput', e.target.value));

// Export engines for legacy template access if needed
window.MeetingState = { toggleFullscreen: () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen();
    else if (document.exitFullscreen) document.exitFullscreen();
}};
window.sendChat = () => window.BreakoutControls?.sendChat?.action();
