import os
import asyncio
import json
from datetime import datetime, timezone
from livekit.agents import AutoSubscribe, JobContext, WorkerOptions, cli
from livekit.plugins import openai, silero
from livekit import rtc

async def entrypoint(ctx: JobContext):
    """
    LiveKit Agent with OpenRouter STT for real-time discussion monitoring.
    """
    await ctx.connect(auto_subscribe=AutoSubscribe.AUDIO_ONLY)
    print(f"[AI Agent] Connected to room: {ctx.room.name}")

    # Use OpenRouter GPT-4o-Mini-Transcribe for unified billing and cost-efficiency
    stt = openai.STT(
        model="openai/gpt-4o-mini-transcribe",
        api_key=os.getenv("OPENROUTER_API_KEY"),
        base_url="https://openrouter.ai/api/v1"
    )
    vad = silero.VAD() # Voice Activity Detection to reduce noise

    @ctx.room.on("track_subscribed")
    def on_track_subscribed(track: rtc.Track, publication: rtc.TrackPublication, participant: rtc.RemoteParticipant):
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            asyncio.create_task(transcribe_track(ctx, track, participant, stt, vad))

async def transcribe_track(ctx: JobContext, track: rtc.Track, participant: rtc.RemoteParticipant, stt, vad):
    """
    Processes an audio track and streams transcriptions back to the app database/frontend.
    """
    audio_stream = rtc.AudioStream(track)
    stt_stream = stt.stream()

    # Log connection
    print(f"[STT] Starting OpenRouter GPT-4o-Mini stream for {participant.identity}")

    async def pipe_audio():
        async for frame in audio_stream:
            stt_stream.push_frame(frame)
        stt_stream.end_input()

    async def process_transcript():
        async for event in stt_stream:
            if event.type == "transcript" and event.is_final:
                text = event.alternatives[0].text
                print(f"[{participant.identity}]: {text}")

                # In a real app, we would send this to the Flask/FastAPI backend to save in DB
                # or emit a 'breakout_message' via SocketIO.
                payload = json.dumps({
                    "type": "transcript",
                    "user": participant.identity,
                    "text": text,
                    "timestamp": datetime.now(timezone.utc).isoformat()
                })
                await ctx.room.local_participant.publish_data(payload)

    await asyncio.gather(pipe_audio(), process_transcript())

if __name__ == "__main__":
    cli.run_app(WorkerOptions(entrypoint_fnc=entrypoint))
