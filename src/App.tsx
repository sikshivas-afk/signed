import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Camera, Mic, MicOff, CameraOff, History as HistoryIcon, Send, Volume2, Globe, Wind, Sun, CloudRain, Flame } from 'lucide-react';

// Types
interface Translation {
  id: string;
  text: string;
  emotion: string;
  timestamp: number;
}

const EMOTION_MAP: Record<string, { bg: string, icon: any, label: string, accent: string }> = {
  calm: { bg: 'linear-gradient(135deg, #87CEEB 0%, #E0F2FE 100%)', icon: Wind, label: 'Clear Sky', accent: 'bg-sky-500' },
  happy: { bg: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)', icon: Sun, label: 'Bright Day', accent: 'bg-cyan-500' },
  aggressive: { bg: 'linear-gradient(135deg, #ff0844 0%, #ffb199 100%)', icon: Flame, label: 'Stormy', accent: 'bg-red-500' },
  sad: { bg: 'linear-gradient(135deg, #2c3e50 0%, #bdc3c7 100%)', icon: CloudRain, label: 'Overcast', accent: 'bg-slate-500' },
  excited: { bg: 'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)', icon: Sun, label: 'Sunset', accent: 'bg-pink-500' },
  default: { bg: 'linear-gradient(135deg, #E0F2FE 0%, #FFFFFF 100%)', icon: Globe, label: 'SkySign AI', accent: 'bg-sky-600' }
};

const LANGUAGES = [
  "English", "Spanish", "French", "German", "Hindi", "Japanese", "Chinese", "Arabic"
];

export default function App() {
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [isMicOn, setIsMicOn] = useState(false);
  const [history, setHistory] = useState<Translation[]>([]);
  const [currentTranslation, setCurrentTranslation] = useState<string>('');
  const [currentEmotion, setCurrentEmotion] = useState<string>('default');
  const [status, setStatus] = useState<'connecting' | 'ready' | 'error'>('connecting');
  const [showHistory, setShowHistory] = useState(false);
  const [targetLanguage, setTargetLanguage] = useState('English');

  const videoRef = useRef<HTMLVideoElement>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestRef = useRef<number>(0);
  const isStreamingRef = useRef(false);

  // Initialize Webhook and Media
  useEffect(() => {
    let reconnectTimer: any;
    
    const connect = () => {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws-gemini?lang=${targetLanguage}`;
      const ws = new WebSocket(wsUrl);

      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'status' && data.message === 'ready') {
          setStatus('ready');
        } else if (data.type === 'translation') {
          handleIncomingText(data.text);
        } else if (data.type === 'audio') {
          playAudio(data.data);
        } else if (data.type === 'error') {
          setStatus('error');
        }
      };

      ws.onclose = () => {
        if (status !== 'error') {
          setStatus('connecting');
          reconnectTimer = setTimeout(connect, 3000);
        }
      };
      
      ws.onerror = () => setStatus('error');
      wsRef.current = ws;
    };

    connect();

    return () => {
      if (wsRef.current) wsRef.current.close();
      clearTimeout(reconnectTimer);
      if (!isCameraOn && !isMicOn) stopAllMedia();
    };
  }, [targetLanguage]);

  const handleIncomingText = (rawText: string) => {
    // Extract emotion from [emotion: x] format
    const emotionMatch = rawText.match(/\[emotion:\s*(\w+)\]/);
    const emotion = emotionMatch ? emotionMatch[1].toLowerCase() : 'calm';
    const cleanText = rawText.replace(/\[emotion:\s*\w+\]/, '').trim();

    setCurrentTranslation(cleanText);
    setCurrentEmotion(emotion);

    if (cleanText) {
      setHistory(prev => [{
        id: Math.random().toString(36).substr(2, 9),
        text: cleanText,
        emotion,
        timestamp: Date.now()
      }, ...prev].slice(0, 50));
    }
  };

  const playAudio = async (base64Data: string) => {
     if (!audioContextRef.current) {
        audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
     }
     const ctx = audioContextRef.current;
     const binaryString = atob(base64Data);
     const bytes = new Uint8Array(binaryString.length);
     for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
     
     // Convert PCM to float
     const floatData = new Float32Array(bytes.buffer);
     const buffer = ctx.createBuffer(1, floatData.length, 24000);
     buffer.getChannelData(0).set(floatData);
     
     const source = ctx.createBufferSource();
     source.buffer = buffer;
     source.connect(ctx.destination);
     source.start();
  };

  const toggleCamera = async () => {
    if (isCameraOn) {
      stopCamera();
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setIsCameraOn(true);
        startStreaming();
      } catch (err) {
        console.error("Camera access denied", err);
      }
    }
  };

  const stopCamera = () => {
    isStreamingRef.current = false;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
    }
    setIsCameraOn(false);
    cancelAnimationFrame(requestRef.current);
  };

  const toggleMic = async () => {
    if (isMicOn) {
      stopMic();
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
        const source = ctx.createMediaStreamSource(stream);
        const processor = ctx.createScriptProcessor(4096, 1, 1);

        source.connect(processor);
        processor.connect(ctx.destination);

        processor.onaudioprocess = (e) => {
          if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && isMicOn) {
            const inputData = e.inputBuffer.getChannelData(0);
            const pcmData = new Int16Array(inputData.length);
            for (let i = 0; i < inputData.length; i++) {
              pcmData[i] = Math.max(-1, Math.min(1, inputData[i])) * 0x7FFF;
            }
            const base64 = btoa(String.fromCharCode(...new Uint8Array(pcmData.buffer)));
            wsRef.current.send(JSON.stringify({ audio: base64 }));
          }
        };

        (window as any).audioStream = stream;
        (window as any).audioCtx = ctx;
        setIsMicOn(true);
      } catch (err) {
        console.error("Mic access denied", err);
      }
    }
  };

  const stopMic = () => {
    const stream = (window as any).audioStream;
    const ctx = (window as any).audioCtx;
    if (stream) stream.getTracks().forEach((track: any) => track.stop());
    if (ctx) ctx.close();
    setIsMicOn(false);
  };

  const stopAllMedia = () => {
    stopCamera();
    stopMic();
  };

  const startStreaming = () => {
    isStreamingRef.current = true;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = 300;
    canvas.height = 225;

    const streamLoop = () => {
      if (!isStreamingRef.current) return;
      if (videoRef.current && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        ctx?.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
        const jpegData = canvas.toDataURL('image/jpeg', 0.4);
        const base64 = jpegData.split(',')[1];
        wsRef.current.send(JSON.stringify({ video: base64 }));
      }
      requestRef.current = requestAnimationFrame(streamLoop);
    };
    streamLoop();
  };

  const theme = EMOTION_MAP[currentEmotion] || EMOTION_MAP.default;

  return (
    <div className="relative min-h-screen font-sans overflow-hidden transition-colors duration-1000">
      {/* Dynamic Background */}
      <motion.div
        animate={{ background: theme.bg }}
        className="absolute inset-0 z-0"
        transition={{ duration: 1.5, ease: "easeInOut" }}
      />

      {/* Decorative Atmosphere Layers */}
      <div className="absolute inset-0 z-1 pointer-events-none opacity-30">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-white rounded-full blur-[100px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[60%] h-[60%] bg-blue-100 rounded-full blur-[120px]" />
      </div>

      <nav className="relative z-10 flex items-center justify-between px-8 py-4 bg-white/20 backdrop-blur-md border-b border-white/30 mb-6">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-white rounded-full flex items-center justify-center shadow-lg transition-transform hover:scale-105">
            <theme.icon className="w-6 h-6 text-sky-500" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white drop-shadow-sm">SkySign AI</h1>
            <p className="text-[10px] uppercase tracking-widest font-bold opacity-70 text-sky-900">{theme.label}</p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <select 
            value={targetLanguage}
            onChange={(e) => setTargetLanguage(e.target.value)}
            className="px-4 py-1.5 bg-white/40 rounded-full text-[10px] font-bold uppercase tracking-widest text-sky-900 border border-white/50 backdrop-blur-md outline-none cursor-pointer hover:bg-white/60 transition-colors"
          >
            {LANGUAGES.map(lang => (
              <option key={lang} value={lang}>{lang}</option>
            ))}
          </select>
          <div className="hidden md:flex px-4 py-1.5 bg-white/40 rounded-full text-[10px] font-bold uppercase tracking-widest text-sky-900 border border-white/50 backdrop-blur-md">
            Status: <span className="text-sky-700 ml-1">{status === 'ready' ? 'System Ready' : 'Syncing...'}</span>
          </div>
          <button 
            onClick={() => setShowHistory(!showHistory)}
            className="p-3 rounded-full bg-white/30 backdrop-blur-md hover:bg-white/50 border border-white/30 shadow-sm transition-all active:scale-95"
          >
            <HistoryIcon className="w-5 h-5 text-sky-900" />
          </button>
        </div>
      </nav>

      <main className="relative z-10 max-w-7xl mx-auto px-6 grid grid-cols-1 lg:grid-cols-12 gap-6 pb-12">
        {/* Left Column: Camera and Controls */}
        <div className="lg:col-span-12 xl:col-span-8 flex flex-col gap-6">
          <div className="relative aspect-video rounded-[32px] border-4 border-white/40 overflow-hidden bg-slate-900 shadow-2xl backdrop-blur-sm group">
            {!isCameraOn && (
               <div className="absolute inset-0 flex flex-col items-center justify-center text-white/50 gap-4 bg-slate-900/20 backdrop-blur-md">
                  <div className="p-8 rounded-full bg-white/10 backdrop-blur-xl border border-white/20">
                    <CameraOff className="w-12 h-12 text-white/40" />
                  </div>
                  <p className="font-bold tracking-tight uppercase text-xs">Awaiting Camera Feed</p>
               </div>
            )}
            <video 
              ref={videoRef} 
              autoPlay 
              playsInline 
              muted 
              className={`w-full h-full object-cover transition-opacity duration-1000 ${isCameraOn ? 'opacity-100' : 'opacity-0'}`} 
            />
            
            {/* AI Status Overlay */}
            <div className="absolute top-6 left-6 flex flex-col gap-2">
              <div className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-black/30 backdrop-blur-xl border border-white/20">
                <div className={`w-2.5 h-2.5 rounded-full ${status === 'ready' ? 'bg-green-400 animate-pulse' : status === 'error' ? 'bg-red-500' : 'bg-amber-400'}`} />
                <span className="text-[10px] font-black uppercase tracking-widest text-white/90">
                  {status === 'ready' ? 'Live AI Analysis' : status === 'error' ? 'Connection Error' : 'Syncing Neural Engine'}
                </span>
              </div>
              {status === 'error' && (
                <div className="px-4 py-2 rounded-xl bg-red-500/80 backdrop-blur-md text-[9px] font-bold text-white uppercase tracking-wider border border-white/20 animate-in fade-in slide-in-from-top-2">
                  Check API Key in Settings
                </div>
              )}
            </div>

            {/* Translation Output Overlay */}
            <AnimatePresence>
              {currentTranslation && (
                <motion.div 
                  initial={{ opacity: 0, y: 30, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 20, scale: 0.95 }}
                  className="absolute bottom-8 inset-x-8"
                >
                  <div className="bg-white/80 backdrop-blur-2xl p-6 rounded-[28px] shadow-2xl border border-white">
                    <div className="flex items-center gap-2 mb-3">
                      <span className={`px-2 py-0.5 ${theme.accent} text-white text-[10px] rounded font-black uppercase tracking-tighter shadow-sm`}>
                        LIVE TRANSLATION
                      </span>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                        Sentiment: {currentEmotion}
                      </span>
                    </div>
                    <p className="text-3xl font-semibold text-slate-800 tracking-tight leading-tight">
                      "{currentTranslation}"
                    </p>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <div className="h-20 bg-white/30 backdrop-blur-xl rounded-full border border-white/50 flex items-center px-8 justify-between shadow-xl">
            <div className="flex gap-4">
              <ControlButton 
                active={isCameraOn} 
                onClick={toggleCamera} 
                icon={isCameraOn ? Camera : CameraOff} 
                theme={theme}
              />
              <ControlButton 
                active={isMicOn} 
                onClick={toggleMic} 
                icon={isMicOn ? Mic : MicOff} 
                theme={theme}
              />
            </div>
            
            <div className="flex gap-3">
              <button 
                onClick={() => { setCurrentTranslation(''); setHistory([]); }}
                className="px-6 py-2.5 bg-white/80 text-sky-600 font-black text-[11px] tracking-widest rounded-full shadow-sm border border-sky-100 hover:bg-white transition-all active:scale-95 uppercase"
              >
                Clear
              </button>
              <button 
                className={`px-6 py-2.5 ${theme.accent} text-white font-black text-[11px] tracking-widest rounded-full shadow-lg border-b-4 border-black/10 hover:brightness-110 transition-all active:scale-95 active:border-b-0 uppercase`}
              >
                Snapshot
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: History Panel */}
        <div className="lg:col-span-12 xl:col-span-4 flex flex-col gap-6">
          <div className="p-6 rounded-[32px] bg-white/20 backdrop-blur-xl border border-white/40 shadow-2xl h-full flex flex-col">
            <h3 className="text-xs font-black text-sky-900 mb-6 flex items-center gap-2.5 uppercase tracking-widest">
              <HistoryIcon className="w-4 h-4 text-sky-700" />
              Recent Logs
            </h3>

            <div className="flex-1 overflow-y-auto space-y-4 pr-1 custom-scrollbar">
              {history.length > 0 ? (
                history.map((item) => (
                  <motion.div 
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    key={item.id}
                    className={`p-4 rounded-2xl border backdrop-blur-md transition-all ${
                      item.emotion === 'aggressive' 
                        ? 'bg-red-400/20 border-red-500/30' 
                        : 'bg-white/40 border-white/30 hover:bg-white/60'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2 opacity-60">
                      <span className={`text-[10px] font-black uppercase tracking-tighter ${item.emotion === 'aggressive' ? 'text-red-700' : 'text-sky-800'}`}>
                        {item.emotion}
                      </span>
                      <span className="text-[9px] font-bold text-slate-500">
                        {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className={`text-sm font-medium leading-relaxed ${item.emotion === 'aggressive' ? 'text-red-950 uppercase' : 'text-slate-800'}`}>
                      "{item.text}"
                    </p>
                  </motion.div>
                ))
              ) : (
                <div className="flex flex-col items-center justify-center h-full text-sky-900/30 gap-4">
                   <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center">
                     <Wind className="w-8 h-8 opacity-30" />
                   </div>
                   <p className="text-[10px] font-black tracking-widest text-center px-10 uppercase leading-relaxed">
                     Awaiting sign-to-text transmissions
                   </p>
                </div>
              )}
            </div>

            <div className="mt-8 pt-6 border-t border-white/20">
               <div className="p-4 bg-sky-900/90 text-white rounded-3xl shadow-xl border border-white/10">
                 <h4 className="text-[9px] uppercase tracking-[0.2em] font-black text-sky-200/60 mb-3 ml-1">Speech Input</h4>
                 <div className="flex items-center gap-3">
                   <div className="relative">
                      <div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center border border-white/20">
                        <div className="w-3.5 h-3.5 bg-sky-400 rounded-full animate-ping absolute" />
                        <div className="w-3.5 h-3.5 bg-sky-400 rounded-full relative" />
                      </div>
                   </div>
                   <div className="text-sm font-bold tracking-tight text-white/90 italic">
                      {isMicOn ? 'Listening for speech...' : 'Mic standby'}
                   </div>
                 </div>
               </div>
            </div>
            
            <div className="mt-6">
              <h3 className="text-[10px] font-black text-sky-900 mb-3 uppercase tracking-widest px-1">Sign Reference</h3>
              <div className="grid grid-cols-4 gap-2">
                {['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((letter) => (
                  <div key={letter} className="aspect-square bg-white/40 backdrop-blur-md rounded-xl border border-sky-200/50 flex items-center justify-center text-sky-600 font-bold text-xs hover:bg-white/60 transition-colors cursor-help shadow-sm">
                    {letter}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* History Drawer Overlay */}
      <AnimatePresence>
        {showHistory && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowHistory(false)}
              className="fixed inset-0 z-40 bg-black/20 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              className="fixed right-0 top-0 bottom-0 w-full max-w-md z-50 bg-white/90 backdrop-blur-2xl shadow-[-20px_0_40px_rgba(0,0,0,0.1)] p-8 overflow-y-auto"
            >
              <div className="flex items-center justify-between mb-8">
                <h2 className="text-2xl font-bold text-slate-800">History</h2>
                <button onClick={() => setShowHistory(false)} className="text-slate-400 hover:text-slate-800">Close</button>
              </div>
              <div className="space-y-6">
                {history.map((item) => (
                  <div key={item.id} className="border-b border-slate-100 pb-6">
                    <div className="flex items-center gap-2 mb-2">
                       <div className={`w-2 h-2 rounded-full ${EMOTION_MAP[item.emotion] ? 'bg-blue-400' : 'bg-slate-300'}`} />
                       <span className="text-xs font-bold text-slate-500 uppercase tracking-tighter">{item.emotion}</span>
                    </div>
                    <p className="text-slate-800 font-medium leading-relaxed">{item.text}</p>
                    <p className="text-[10px] text-slate-400 mt-2 font-bold uppercase">{new Date(item.timestamp).toLocaleString()}</p>
                  </div>
                ))}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

function ControlButton({ active, onClick, icon: Icon, theme }: { active: boolean, onClick: () => void, icon: any, theme: any }) {
  return (
    <div className="flex items-center gap-2 group">
      <button 
        onClick={onClick}
        className={`w-12 h-12 rounded-full flex items-center justify-center transition-all active:scale-90 shadow-lg border border-white/40 ${
          active 
            ? `${theme.accent} text-white` 
            : 'bg-white/40 text-sky-900 border-white/60 backdrop-blur-md hover:bg-white/60'
        }`}
      >
        <Icon className={`w-6 h-6 ${active ? 'animate-in zoom-in-75' : ''}`} />
      </button>
    </div>
  );
}

