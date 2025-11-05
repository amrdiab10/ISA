#!/usr/bin/env python3
"""
Local Realtime Voice Service using Hugging Face Models
Replaces OpenAI Realtime API with local models

Requirements:
    pip install transformers torch TTS websockets numpy torchaudio

Usage:
    python local_realtime_service.py
"""

import asyncio
import websockets
import json
import base64
import numpy as np
from typing import Optional
import logging

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

try:
    from transformers import pipeline, AutoModelForSpeechSeq2Seq, AutoProcessor
    import torch
    TORCH_AVAILABLE = True
except ImportError:
    logger.error("transformers not installed. Run: pip install transformers torch")
    TORCH_AVAILABLE = False

try:
    from TTS.api import TTS
    TTS_AVAILABLE = True
except ImportError:
    logger.error("TTS not installed. Run: pip install TTS")
    TTS_AVAILABLE = False

class LocalRealtimeService:
    """Local realtime voice service using Hugging Face models"""
    
    def __init__(self, device: Optional[str] = None):
        """
        Initialize local realtime service
        
        Args:
            device: 'cuda' for GPU, 'cpu' for CPU, None for auto-detect
        """
        self.device = device or ('cuda' if torch.cuda.is_available() else 'cpu')
        logger.info(f"Using device: {self.device}")
        
        self.stt_pipeline = None
        self.llm_pipeline = None
        self.tts = None
        self.conversation_history = []
        
        self._initialize_models()
    
    def _initialize_models(self):
        """Initialize all models"""
        logger.info("Initializing models (this may take a few minutes on first run)...")
        
        # 1. Initialize STT (Whisper)
        logger.info("Loading Whisper STT model...")
        try:
            model_name = "openai/whisper-small"  # Use 'tiny' for faster, 'base' for better quality
            self.stt_pipeline = pipeline(
                "automatic-speech-recognition",
                model=model_name,
                device=0 if self.device == 'cuda' else -1,
                torch_dtype=torch.float16 if self.device == 'cuda' else torch.float32,
            )
            logger.info("✅ STT model loaded")
        except Exception as e:
            logger.error(f"❌ Failed to load STT model: {e}")
            raise
        
        # 2. Initialize LLM (Qwen - small and fast)
        logger.info("Loading Qwen LLM model...")
        try:
            model_name = "Qwen/Qwen2.5-0.5B-Instruct"  # Small and fast
            self.llm_pipeline = pipeline(
                "text-generation",
                model=model_name,
                device=0 if self.device == 'cuda' else -1,
                torch_dtype=torch.float16 if self.device == 'cuda' else torch.float32,
                model_kwargs={"load_in_8bit": True} if self.device == 'cpu' else {}
            )
            logger.info("✅ LLM model loaded")
        except Exception as e:
            logger.error(f"❌ Failed to load LLM model: {e}")
            logger.warning("You may need to install: pip install accelerate bitsandbytes")
            raise
        
        # 3. Initialize TTS (XTTS v2)
        logger.info("Loading XTTS TTS model...")
        try:
            self.tts = TTS(model_name="tts_models/multilingual/multi-dataset/xtts_v2")
            logger.info("✅ TTS model loaded")
        except Exception as e:
            logger.error(f"❌ Failed to load TTS model: {e}")
            raise
        
        logger.info("✅ All models loaded successfully!")
    
    async def process_audio(self, audio_data: bytes, sample_rate: int = 16000) -> tuple:
        """
        Process audio through STT → LLM → TTS pipeline
        
        Args:
            audio_data: Raw audio bytes (PCM16 format)
            sample_rate: Audio sample rate (default 16000)
            
        Returns:
            tuple: (audio_output_bytes, text_response)
        """
        try:
            # Convert bytes to numpy array (PCM16)
            audio_array = np.frombuffer(audio_data, dtype=np.int16).astype(np.float32) / 32768.0
            
            # 1. Speech-to-Text
            logger.info("Processing STT...")
            result = self.stt_pipeline(audio_array, return_timestamps=False)
            user_text = result.get("text", "").strip()
            
            if not user_text:
                logger.warning("No text detected in audio")
                return None, None
            
            logger.info(f"👤 User: {user_text}")
            
            # 2. Language Model
            logger.info("Processing LLM...")
            
            # Format conversation for LLM
            messages = self.conversation_history.copy()
            messages.append({"role": "user", "content": user_text})
            
            # Generate response
            # Note: This is a simplified example - you may need to format messages differently
            # depending on the model you're using
            prompt = f"User: {user_text}\nAssistant:"
            
            response = self.llm_pipeline(
                prompt,
                max_new_tokens=128,
                temperature=0.7,
                do_sample=True,
                pad_token_id=self.llm_pipeline.tokenizer.eos_token_id,
            )
            
            # Extract generated text
            ai_text = response[0]["generated_text"].replace(prompt, "").strip()
            
            # Clean up response (remove repetition)
            if "\n" in ai_text:
                ai_text = ai_text.split("\n")[0]
            
            logger.info(f"🤖 AI: {ai_text}")
            
            # 3. Text-to-Speech
            logger.info("Processing TTS...")
            # XTTS requires a speaker reference - using default for now
            # You can provide a speaker_wav file for voice cloning
            audio_output = self.tts.tts(
                text=ai_text,
                language="en",
                # speaker_wav="path/to/speaker.wav"  # Optional: voice cloning
            )
            
            # Convert to bytes (PCM16 format)
            audio_bytes = (np.array(audio_output) * 32767).astype(np.int16).tobytes()
            
            # Update conversation history
            self.conversation_history.append({"role": "user", "content": user_text})
            self.conversation_history.append({"role": "assistant", "content": ai_text})
            
            # Keep history manageable (last 10 messages)
            if len(self.conversation_history) > 20:
                self.conversation_history = self.conversation_history[-20:]
            
            return audio_bytes, ai_text
            
        except Exception as e:
            logger.error(f"Error processing audio: {e}", exc_info=True)
            return None, None
    
    def reset_conversation(self):
        """Reset conversation history"""
        self.conversation_history = []
        logger.info("Conversation history reset")


async def handle_client(websocket, path):
    """Handle WebSocket client connections"""
    client_id = id(websocket)
    logger.info(f"Client {client_id} connected")
    
    # Create service instance for this client
    try:
        service = LocalRealtimeService()
    except Exception as e:
        logger.error(f"Failed to initialize service: {e}")
        await websocket.close(code=1011, reason="Service initialization failed")
        return
    
    try:
        async for message in websocket:
            try:
                data = json.loads(message)
                
                if data.get("type") == "audio":
                    # Decode base64 audio
                    audio_bytes = base64.b64decode(data["audio"])
                    
                    # Process audio
                    audio_output, text = await service.process_audio(audio_bytes)
                    
                    if audio_output and text:
                        # Encode output audio to base64
                        audio_b64 = base64.b64encode(audio_output).decode()
                        
                        # Send response
                        await websocket.send(json.dumps({
                            "type": "audio_output",
                            "audio": audio_b64,
                            "text": text,
                            "format": "pcm16",
                            "sample_rate": 24000  # XTTS default
                        }))
                    else:
                        await websocket.send(json.dumps({
                            "type": "error",
                            "message": "Failed to process audio"
                        }))
                
                elif data.get("type") == "reset":
                    service.reset_conversation()
                    await websocket.send(json.dumps({
                        "type": "reset_confirmed"
                    }))
                
                elif data.get("type") == "ping":
                    await websocket.send(json.dumps({
                        "type": "pong"
                    }))
                    
            except json.JSONDecodeError:
                logger.error(f"Invalid JSON from client {client_id}")
            except Exception as e:
                logger.error(f"Error handling message from client {client_id}: {e}")
                await websocket.send(json.dumps({
                    "type": "error",
                    "message": str(e)
                }))
                
    except websockets.exceptions.ConnectionClosed:
        logger.info(f"Client {client_id} disconnected")
    except Exception as e:
        logger.error(f"Error with client {client_id}: {e}")


async def main():
    """Start WebSocket server"""
    if not TORCH_AVAILABLE or not TTS_AVAILABLE:
        logger.error("Required dependencies not installed. See requirements at top of file.")
        return
    
    host = "localhost"
    port = 8765
    
    logger.info(f"Starting Local Realtime Service on ws://{host}:{port}")
    logger.info("Waiting for connections...")
    
    async with websockets.serve(handle_client, host, port):
        await asyncio.Future()  # Run forever


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("Server stopped")



