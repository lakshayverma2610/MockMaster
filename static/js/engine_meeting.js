export class MeetingEngine {
    constructor() {
        this.room = null;
        this.isConnected = false;
        this.isHost = false;
        this.onVideoTrackSubscribed = null;
        this.onVideoTrackUnsubscribed = null;
        this.onAudioTrackSubscribed = null;
        this.onAudioTrackUnsubscribed = null;
        this.onLocalVideoPublished = null;
        this.onLocalVideoUnpublished = null;
        this.onVideoTrackMuted = null;   // fires when remote participant mutes camera
        this.onVideoTrackUnmuted = null; // fires when remote participant unmutes camera
    }

    async connect(roomId, url) {
        try {
            const resp = await fetch(`/api/breakout/token/${roomId}`);
            if (!resp.ok) throw new Error(`Token fetch failed: HTTP ${resp.status}`);
            const data = await resp.json();
            const token = data.token;
            this.isHost = data.is_host;
            window.isHost = data.is_host;
            
            if (!token) throw new Error('Server returned empty token');

            this.room = new LivekitClient.Room({ 
                adaptiveStream: true, 
                dynacast: true,
                rtcConfig: {
                    iceTransportPolicy: 'all',
                    iceServers: []
                },
                audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            });

            this.room.on(LivekitClient.RoomEvent.LocalTrackPublished, (pub) => {
                if (pub.track && pub.track.kind === LivekitClient.Track.Kind.Video && this.onLocalVideoPublished) {
                    this.onLocalVideoPublished(pub.track);
                }
            });

            this.room.on(LivekitClient.RoomEvent.LocalTrackUnpublished, (pub) => {
                if (pub.track && pub.track.kind === LivekitClient.Track.Kind.Video && this.onLocalVideoUnpublished) {
                    this.onLocalVideoUnpublished();
                }
            });

            this.room.on(LivekitClient.RoomEvent.TrackSubscribed, (track, pub, participant) => {
                if (track.kind === LivekitClient.Track.Kind.Video && this.onVideoTrackSubscribed) {
                    this.onVideoTrackSubscribed(track, participant, track.source === LivekitClient.Track.Source.ScreenShare);
                } else if (track.kind === LivekitClient.Track.Kind.Audio && this.onAudioTrackSubscribed) {
                    this.onAudioTrackSubscribed(track, participant);
                }
            });

            this.room.on(LivekitClient.RoomEvent.TrackUnsubscribed, (track, pub, participant) => {
                if (track.kind === LivekitClient.Track.Kind.Video && this.onVideoTrackUnsubscribed) {
                    this.onVideoTrackUnsubscribed(track, participant);
                } else if (track.kind === LivekitClient.Track.Kind.Audio && this.onAudioTrackUnsubscribed) {
                    this.onAudioTrackUnsubscribed(track, participant);
                }
            });
            
            this.room.on(LivekitClient.RoomEvent.Disconnected, () => {
                this.isConnected = false;
                console.warn("Disconnected from LiveKit.");
            });

            this.room.on(LivekitClient.RoomEvent.ParticipantConnected, () => { if (this.onParticipantsChanged) this.onParticipantsChanged(); });
            this.room.on(LivekitClient.RoomEvent.ParticipantDisconnected, () => { if (this.onParticipantsChanged) this.onParticipantsChanged(); });
            this.room.on(LivekitClient.RoomEvent.TrackMuted, (pub, participant) => {
                if (this.onParticipantsChanged) this.onParticipantsChanged();
                if (pub.kind === LivekitClient.Track.Kind.Video && this.onVideoTrackMuted) {
                    this.onVideoTrackMuted(pub, participant);
                }
            });
            this.room.on(LivekitClient.RoomEvent.TrackUnmuted, (pub, participant) => {
                if (this.onParticipantsChanged) this.onParticipantsChanged();
                if (pub.kind === LivekitClient.Track.Kind.Video && this.onVideoTrackUnmuted) {
                    this.onVideoTrackUnmuted(pub, participant);
                }
            });

            await this.room.connect(url, token);
            this.isConnected = true;

            const handlePub = (pub) => {
                if (pub && pub.track && pub.track.kind === LivekitClient.Track.Kind.Video && this.onLocalVideoPublished) {
                    this.onLocalVideoPublished(pub.track);
                }
            };
            this.room.localParticipant.on(LivekitClient.ParticipantEvent.LocalTrackPublished, handlePub);
            this.room.localParticipant.on(LivekitClient.RoomEvent.LocalTrackPublished, handlePub);

            return true;
        } catch (e) {
            console.error("MeetingEngine connection error:", e);
            throw e;
        }
    }

    async publishMedia() {
        if (!this.room || !this.isConnected) return;
        try {
            await this.room.localParticipant.enableCameraAndMicrophone();
            return true;
        } catch (e) {
            console.error("Could not publish initial media:", e);
            throw e;
        }
    }

    async toggleMic() {
        if (!this.room) return false;
        try {
            const enabled = this.room.localParticipant.isMicrophoneEnabled;
            await this.room.localParticipant.setMicrophoneEnabled(!enabled);
            return !enabled;
        } catch(e) {
            console.error("toggleMic error:", e);
            throw e;
        }
    }

    async toggleVideo() {
        if (!this.room) return false;
        try {
            const enabled = this.room.localParticipant.isCameraEnabled;
            await this.room.localParticipant.setCameraEnabled(!enabled);
            const newState = !enabled;
            if (newState) {
                const pubs = Array.from(this.room.localParticipant.videoTrackPublications.values());
                if (pubs.length > 0 && pubs[0].track && this.onLocalVideoPublished) {
                    this.onLocalVideoPublished(pubs[0].track);
                }
            } else {
                if (this.onLocalVideoUnpublished) this.onLocalVideoUnpublished();
            }
            return newState;
        } catch(e) {
            console.error("toggleVideo error:", e);
            throw e;
        }
    }

    async toggleScreenShare() {
        if (!this.room) return false;
        try {
            const enabled = this.room.localParticipant.isScreenShareEnabled;
            if (enabled) {
                const pubs = this.room.localParticipant.trackPublications;
                pubs.forEach((pub) => {
                    if (pub.source === LivekitClient.Track.Source.ScreenShare) {
                        this.room.localParticipant.unpublishTrack(pub.track);
                    }
                });
                return false;
            } else {
                await this.room.localParticipant.setScreenShareEnabled(true);
                return true;
            }
        } catch(e) {
            console.error(e);
            throw new Error("Could not share screen. Browser may not support it or permission denied.");
        }
    }

    async switchDevice(kind, deviceId) {
        if (!this.room) return;
        try {
            await this.room.switchActiveDevice(kind, deviceId);
        } catch (e) {
            console.error(`Failed to switch ${kind}:`, e);
            throw e;
        }
    }

    disconnect() {
        if (this.room) {
            this.room.disconnect();
            this.room = null;
            this.isConnected = false;
        }
    }
}
