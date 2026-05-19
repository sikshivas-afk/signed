import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, LiveServerMessage, Modality } from "@google/genai";
import { WebSocketServer, WebSocket } from "ws";
import http from "http";
import dotenv from "dotenv";

dotenv.config();

const PORT = 3000;
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws-gemini" });

// Shared Gemini Client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

async function setupServer() {
  // Websocket for Gemini Live
  wss.on("connection", async (clientWs: WebSocket, req: http.IncomingMessage) => {
    const url = new URL(req.url || "", `http://${req.headers.host}`);
    const targetLang = url.searchParams.get("lang") || "English";
    
    console.log(`Client connected to WebSocket for language: ${targetLang}`);

    let session: any = null;

    try {
      session = await ai.live.connect({
        model: "gemini-3.1-flash-live-preview",
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            // Check for transcription output
            const transcription = message.serverContent?.modelTurn?.parts?.find(p => p.text)?.text;
            if (transcription) {
                clientWs.send(JSON.stringify({ type: 'translation', text: transcription }));
            }

            // Also check for direct text parts in case they appear differently
            const parts = message.serverContent?.modelTurn?.parts || [];
            parts.forEach(part => {
              if (part.text) {
                clientWs.send(JSON.stringify({ type: 'translation', text: part.text }));
              }
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ type: 'audio', data: part.inlineData.data }));
              }
            });
            
            if (message.serverContent?.interrupted) {
              clientWs.send(JSON.stringify({ interrupted: true }));
            }
          },
        },
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: "Zephyr" } },
          },
          // Enable transcriptions
          outputAudioTranscription: {},
          systemInstruction: `You are SkySign Translator. 
          Analyze video frames for sign language and audio for speech. 
          TRANSLATE EVERYTHING TO ${targetLang.toUpperCase()}. 
          You MUST output your translation as text. 
          Be very precise with sign language detection. 
          For every translation, determine the emotional tone.
          Emotions: 'calm', 'aggressive', 'happy', 'sad', 'excited'.
          Format example: "Hello, how are you? [emotion: calm]"`,
        },
      });

      // Signal ready once connected
      clientWs.send(JSON.stringify({ type: 'status', message: 'ready' }));
      console.log(`Gemini session for ${targetLang} is ready`);

    } catch (error: any) {
      console.error("Failed to connect to Gemini Live:", error);
      clientWs.send(JSON.stringify({ type: 'error', message: error.message }));
      return;
    }

    clientWs.on("message", (raw) => {
      if (!session) return;
      try {
        const data = JSON.parse(raw.toString());
        if (data.audio) {
          session.sendRealtimeInput({
            audio: { data: data.audio, mimeType: "audio/pcm;rate=16000" },
          });
        }
        if (data.video) {
          session.sendRealtimeInput({
            video: { data: data.video, mimeType: "image/jpeg" },
          });
        }
      } catch (e) {
        console.error("Error processing client message:", e);
      }
    });

    clientWs.on("close", () => {
      console.log("Client disconnected");
      if (session) session.close();
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Production: serve built static files
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

setupServer();
