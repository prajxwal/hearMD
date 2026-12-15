"use client";

import { useState, useRef, useCallback, useEffect } from "react";

interface UseAssemblyAIReturn {
    transcript: string;
    isConnected: boolean;
    error: string | null;
    startRecording: () => Promise<void>;
    /** Stops recording and resolves with the final transcript (last spoken line included) */
    stopRecording: () => Promise<string>;
}

// How long to wait for AssemblyAI to flush the last turn after Terminate
const TERMINATE_WAIT_MS = 3000;

/** Join completed turns in order, plus the unfinished last line if any. */
export function joinTurns(turns: Map<number, string>, partial?: string, partialMarker = ""): string {
    const lines = Array.from(turns.entries())
        .sort(([a], [b]) => a - b)
        .map(([, text]) => text);
    if (partial) lines.push(partialMarker + partial);
    return lines.join("\n\n");
}

export function useAssemblyAI(): UseAssemblyAIReturn {
    const [transcript, setTranscript] = useState("");
    const [isConnected, setIsConnected] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const wsRef = useRef<WebSocket | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const audioContextRef = useRef<AudioContext | null>(null);
    const isStartingRef = useRef(false);

    // Track completed turns by turn_order (Map so formatted replaces unformatted)
    const completedTurnsRef = useRef<Map<number, string>>(new Map());
    // Latest unfinished line, so stopping mid-sentence doesn't drop it
    const partialRef = useRef("");
    // Resolves when AssemblyAI confirms the session ended (all turns flushed)
    const terminatedRef = useRef<(() => void) | null>(null);

    const buildTranscript = (partial?: string) => joinTurns(completedTurnsRef.current, partial, "⏳ ");

    /**
     * Clean up all resources (WebSocket, mic stream, AudioContext).
     * Safe to call multiple times — each ref is nulled after cleanup.
     */
    const cleanupResources = useCallback(async () => {
        // Close WebSocket
        if (wsRef.current) {
            const ws = wsRef.current;
            wsRef.current = null; // cleared first so onclose knows this close was intended
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: "Terminate" }));
                ws.close(1000);
            }
        }

        // Stop mic stream
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
        }

        // Close audio context
        if (audioContextRef.current) {
            try {
                await audioContextRef.current.close();
            } catch {
                // Already closed — ignore
            }
            audioContextRef.current = null;
        }

        setIsConnected(false);
        isStartingRef.current = false;
    }, []);

    // Cleanup on unmount — prevents orphaned WebSocket/mic/AudioContext
    useEffect(() => {
        return () => {
            cleanupResources();
        };
    }, [cleanupResources]);

    const startRecording = useCallback(async () => {
        // Guard against double-start
        if (isStartingRef.current || isConnected) {
            console.warn("Recording already in progress or starting");
            return;
        }
        isStartingRef.current = true;

        setError(null);
        setTranscript("");
        completedTurnsRef.current = new Map();
        partialRef.current = "";

        try {
            // 1. Get temporary token from our API
            const tokenRes = await fetch("/api/assemblyai-token");
            const tokenData = await tokenRes.json();

            if (!tokenRes.ok || !tokenData.token) {
                throw new Error(tokenData.error || "Failed to get token");
            }

            // 2. Request microphone access
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    sampleRate: 16000,
                    channelCount: 1,
                    echoCancellation: true,
                    noiseSuppression: true,
                },
            });
            streamRef.current = stream;

            // 3. Set up AudioContext and AudioWorklet
            const audioContext = new AudioContext({ sampleRate: 16000 });
            audioContextRef.current = audioContext;

            await audioContext.audioWorklet.addModule("/pcm-processor.js");

            const source = audioContext.createMediaStreamSource(stream);
            const workletNode = new AudioWorkletNode(audioContext, "pcm-processor");

            // 4. Connect WebSocket to AssemblyAI v3 Universal Streaming
            const wsUrl = `wss://streaming.assemblyai.com/v3/ws?sample_rate=16000&token=${tokenData.token}&format_turns=true`;
            const ws = new WebSocket(wsUrl);
            ws.binaryType = "arraybuffer";
            wsRef.current = ws;

            ws.onopen = () => {
                setIsConnected(true);
                console.log("AssemblyAI v3 WebSocket connected");
            };

            ws.onmessage = (event) => {
                if (typeof event.data !== "string") return;

                const msg = JSON.parse(event.data);

                if (msg.type === "Begin") {
                    console.log(`Streaming session started: ${msg.id}`);
                } else if (msg.type === "Turn") {
                    if (!msg.transcript) return;
                    const turnOrder = msg.turn_order ?? 0;

                    if (msg.end_of_turn) {
                        // Set/overwrite this turn (formatted replaces unformatted)
                        completedTurnsRef.current.set(turnOrder, msg.transcript);
                        partialRef.current = "";
                        setTranscript(buildTranscript());
                    } else {
                        // Partial — show with indicator
                        partialRef.current = msg.transcript;
                        setTranscript(buildTranscript(msg.transcript));
                    }
                } else if (msg.type === "Termination") {
                    console.log(`Session ended: ${msg.audio_duration_seconds}s of audio`);
                    terminatedRef.current?.();
                }
            };

            ws.onerror = (e) => {
                console.error("WebSocket error:", e);
                setError("Connection error");
                cleanupResources();
            };

            ws.onclose = (e) => {
                setIsConnected(false);
                isStartingRef.current = false;
                terminatedRef.current?.();
                // Closed without us stopping (network drop, expired token): stop the mic and tell the doctor
                if (e.code !== 1000 && wsRef.current === ws) {
                    console.warn("WebSocket closed:", e.code, e.reason);
                    setError("Transcription connection lost. Stop and resume recording to continue.");
                    cleanupResources();
                }
            };

            // 5. Stream raw PCM16 audio via WebSocket
            workletNode.port.onmessage = (event) => {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(event.data);
                }
            };

            // Connect the audio pipeline
            source.connect(workletNode);
            workletNode.connect(audioContext.destination);
        } catch (err) {
            const message = err instanceof Error ? err.message : "Recording failed";
            setError(message);
            console.error("Start recording error:", err);
            await cleanupResources();
            throw err;
        }
    }, [isConnected, cleanupResources]);

    const stopRecording = useCallback(async () => {
        const ws = wsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
            // Stop sending audio, then let AssemblyAI flush the final (formatted) turn before closing
            streamRef.current?.getTracks().forEach((track) => track.stop());
            await new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, TERMINATE_WAIT_MS);
                terminatedRef.current = () => {
                    clearTimeout(timer);
                    resolve();
                };
                ws.send(JSON.stringify({ type: "Terminate" }));
            });
            terminatedRef.current = null;
        }
        const final = joinTurns(completedTurnsRef.current, partialRef.current);
        setTranscript(final);
        await cleanupResources();
        return final;
    }, [cleanupResources]);

    return { transcript, isConnected, error, startRecording, stopRecording };
}
