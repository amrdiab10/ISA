import express from "express";
import http from "http";
import { WebSocketServer } from "ws";
import { WebSocket } from "ws";
import dotenv from "dotenv";
import { v4 as uuidv4 } from "uuid";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// Validate required environment variables
const requiredEnvVars = ["OPENAI_API_KEY"];
const missingEnvVars = requiredEnvVars.filter((varName) => !process.env[varName]);

if (missingEnvVars.length > 0) {
  console.error(`❌ Missing required environment variables: ${missingEnvVars.join(", ")}`);
  console.error("Please create a .env file with the required variables.");
  process.exit(1);
}

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Handle ngrok browser warning (for free tier)
app.use((req, res, next) => {
  // Bypass ngrok browser warning by setting proper headers
  res.setHeader('ngrok-skip-browser-warning', 'true');
  next();
});

// Serve static files from public directory
app.use(express.static(path.join(__dirname, "public")));

// Create logs directory if it doesn't exist
const logsDir = path.join(__dirname, "logs");
if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

// In-memory conversation memory per call
const conversations = new Map();

// Helper function to log conversations
function logConversation(callId, conversation) {
  const timestamp = new Date().toISOString();
  const logEntry = {
    callId,
    timestamp,
    conversation,
    duration: conversation.length > 0 ? "N/A" : "N/A", // Could calculate if needed
  };

  const logFile = path.join(logsDir, `conversation-${callId}-${Date.now()}.json`);
  fs.writeFileSync(logFile, JSON.stringify(logEntry, null, 2));
  console.log(`💾 Conversation logged to: ${logFile}`);
}

// Helper function to format console output
function formatMessage(type, message, callId = null) {
  const timestamp = new Date().toISOString();
  const callPrefix = callId ? `[${callId.substring(0, 8)}]` : "";
  return `${timestamp} ${callPrefix} ${type} ${message}`;
}

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    service: "OpenAI Realtime Voice Assistant",
  });
});

// Root endpoint with information
app.get("/", (req, res) => {
  // Serve the HTML interface
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// WebSocket proxy server for browser clients
const browserWSS = new WebSocketServer({ 
  noServer: true,
  path: '/ws-proxy'
});

// Store active browser sessions
const browserSessions = new Map();

// API endpoint to create WebSocket proxy connection
app.post("/api/create-ws-token", (req, res) => {
  const { voice } = req.body;
  
  // Use API key from .env file (required at startup, so should always be available)
  const apiKey = process.env.OPENAI_API_KEY;
  
  if (!apiKey) {
    console.error(formatMessage("❌", "OPENAI_API_KEY not found in environment variables"));
    return res.status(500).json({ 
      error: "Server configuration error: OPENAI_API_KEY not found. Please check your .env file." 
    });
  }

  // Create a session token
  const sessionId = uuidv4();
  browserSessions.set(sessionId, { 
    apiKey: apiKey, 
    voice: voice || "juniper", 
    createdAt: Date.now() 
  });

  console.log(formatMessage("🌐", `Creating browser session with voice: ${voice || "juniper"}`, sessionId));

  // Return WebSocket URL that includes the session token
  const wsUrl = `ws://${req.headers.host}/ws-proxy?session=${sessionId}`;
  res.json({ wsUrl, sessionId });
});

// Handle browser WebSocket connections
browserWSS.on("connection", (browserWS, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const sessionId = url.searchParams.get("session");
  
  if (!sessionId || !browserSessions.has(sessionId)) {
    browserWS.close(1008, "Invalid session");
    return;
  }

  const session = browserSessions.get(sessionId);
  const { apiKey, voice } = session;

  console.log(formatMessage("🌐", "Browser client connected", sessionId));

  // Connect to OpenAI Realtime API
  // Using latest model: gpt-realtime (or gpt-4o-realtime-preview-2024-10-01 for compatibility)
  const openaiWS = new WebSocket(
    "wss://api.openai.com/v1/realtime?model=gpt-realtime",
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    }
  );

  openaiWS.on("open", () => {
    console.log(formatMessage("🧠", "OpenAI connected via browser proxy", sessionId));
    
    // Configure session
    openaiWS.send(
      JSON.stringify({
        type: "session.update",
        session: {
          modalities: ["text", "audio"],
          voice: voice || "juniper",
          input_audio_format: "pcm16",
          output_audio_format: "pcm16",
          input_audio_transcription: {
            model: "whisper-1",
          },
          turn_detection: {
            type: "server_vad",
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: 600, // Reduced from 700ms - faster turn detection to save costs
          },
          tools: {
            type: "auto",
          },
          response: {
            modalities: ["text", "audio"],
            instructions: "Respond naturally and conversationally. Keep responses concise.",
          },
          temperature: 0.8,
          max_response_output_tokens: 1024, // Reduced from default - shorter responses = less time = lower cost
        },
      })
    );

    // Set system instructions from .env or use default
    const systemInstructions = process.env.SYSTEM_INSTRUCTIONS || 
      "You are a helpful, friendly, and professional AI assistant. Keep responses BRIEF and concise - aim for 1-2 sentences when possible. Be direct and avoid unnecessary elaboration.";
    
    openaiWS.send(
      JSON.stringify({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "system",
          content: [
            {
              type: "input_text",
              text: systemInstructions,
            },
          ],
        },
      })
    );
  });

  // Forward messages from browser to OpenAI
  browserWS.on("message", (data) => {
    if (openaiWS.readyState === WebSocket.OPEN) {
      // Ensure we send as string if it's a string, or buffer if binary
      if (typeof data === 'string') {
        openaiWS.send(data);
      } else {
        // If it's a Buffer or Blob, convert to string first
        const text = data.toString();
        openaiWS.send(text);
      }
    }
  });

  // Forward messages from OpenAI to browser
  openaiWS.on("message", (data) => {
    if (browserWS.readyState === WebSocket.OPEN) {
      // OpenAI sends messages as strings, forward as-is
      let messageData;
      if (typeof data === 'string') {
        messageData = data;
      } else {
        // Convert buffer to string if needed
        messageData = data.toString();
      }
      
      // Log important events for debugging
      try {
        const parsed = JSON.parse(messageData);
        if (parsed.type === 'input_audio_buffer.committed' || 
            parsed.type === 'response.created' || 
            parsed.type === 'response.text.delta' ||
            parsed.type === 'response.audio.delta') {
          console.log(formatMessage("📨", `Forwarding ${parsed.type} to browser`, sessionId));
        }
      } catch (e) {
        // Not JSON, forward as-is
      }
      
      browserWS.send(messageData);
    }
  });

  openaiWS.on("error", (error) => {
    console.error(formatMessage("❌", `OpenAI error: ${error.message}`, sessionId));
    if (browserWS.readyState === WebSocket.OPEN) {
      browserWS.send(JSON.stringify({ type: "error", error: error.message }));
    }
  });

  openaiWS.on("close", () => {
    console.log(formatMessage("🔌", "OpenAI disconnected", sessionId));
    if (browserWS.readyState === WebSocket.OPEN) {
      browserWS.close();
    }
  });

  browserWS.on("close", () => {
    console.log(formatMessage("🔌", "Browser client disconnected", sessionId));
    browserSessions.delete(sessionId);
    if (openaiWS.readyState === WebSocket.OPEN) {
      openaiWS.close();
    }
  });
});

// GET handler for /twilio-stream (for testing/debugging)
app.get("/twilio-stream", (req, res) => {
  res.json({
    message: "This endpoint accepts POST requests only (Twilio webhook)",
    endpoint: "/twilio-stream",
    method: "POST",
    contentType: "text/xml",
    description: "Twilio will POST to this endpoint when a call is received. The server responds with TwiML to initiate media streaming.",
    setup: {
      step1: "Configure your Twilio phone number webhook URL",
      step2: "Set the webhook to POST to: https://your-domain.com/twilio-stream",
      step3: "When a call comes in, Twilio will POST to this endpoint",
      step4: "The server responds with TwiML to start the WebSocket media stream",
    },
  });
});

// Twilio Webhook endpoint for inbound calls
app.post("/twilio-stream", (req, res) => {
  try {
    // Bypass ngrok browser warning for automated requests
    res.setHeader('ngrok-skip-browser-warning', 'true');
    
    const host = req.headers.host || req.get("host") || "localhost:3000";
    const protocol = req.secure || req.headers["x-forwarded-proto"] === "https" ? "wss" : "ws";
    
    // Use the protocol from the request if available, otherwise default to wss for production
    const streamUrl = `${protocol}://${host}/media`;

    console.log(formatMessage("📞", `Incoming call received from ${req.body.From || req.query.From || 'unknown'}`));
    console.log(formatMessage("🔗", `Stream URL: ${streamUrl}`));

    res.type("text/xml");
    res.send(`
      <Response>
        <Connect>
          <Stream url="${streamUrl}">
            <Parameter name="format" value="pcm16" />
          </Stream>
        </Connect>
      </Response>
    `);
  } catch (error) {
    console.error(formatMessage("❌", `Error in Twilio webhook: ${error.message}`));
    res.status(500).send("<Response><Say>Sorry, there was an error connecting.</Say></Response>");
  }
});

// Create HTTP server
const server = http.createServer(app);

// Create WebSocket server for Twilio media streams
const wss = new WebSocketServer({ 
  noServer: true,
  perMessageDeflate: false // Disable compression for real-time audio
});

// Handle HTTP upgrade requests (combined handler for both Twilio and browser)
server.on("upgrade", (request, socket, head) => {
  if (request.url === "/media") {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  } else if (request.url.startsWith("/ws-proxy")) {
    browserWSS.handleUpgrade(request, socket, head, (ws) => {
      browserWSS.emit("connection", ws, request);
    });
  } else {
    socket.destroy();
  }
});

// Main WebSocket connection handler
wss.on("connection", (twilioWS, req) => {
  const callId = uuidv4();
  const conversation = [];
  conversations.set(callId, conversation);

  console.log(formatMessage("🔌", "Twilio WebSocket connected", callId));

  let openaiWS = null;
  let isConnected = false;
  let hasActiveResponse = false;
  let reconnectAttempts = 0;
  const maxReconnectAttempts = 3;

  // Function to connect to OpenAI Realtime API
  function connectToOpenAI() {
    try {
      openaiWS = new WebSocket(
        "wss://api.openai.com/v1/realtime?model=gpt-realtime",
        {
          headers: {
            Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
          },
        }
      );

      openaiWS.on("open", () => {
        isConnected = true;
        reconnectAttempts = 0;
        console.log(formatMessage("🧠", "Connected to OpenAI Realtime API", callId));

        // Configure the session with Juniper voice
        try {
          openaiWS.send(
            JSON.stringify({
              type: "session.update",
              session: {
                modalities: ["text", "audio"],
                voice: "breeze", // Options: juniper, breeze, ember, cove, sol
                input_audio_format: "pcm16",
                output_audio_format: "pcm16",
                input_audio_transcription: {
                  model: "whisper-1",
                },
                turn_detection: {
                  type: "server_vad",
                  threshold: 0.5,
                  prefix_padding_ms: 300,
                  silence_duration_ms: 600, // Reduced from 700ms - faster turn detection to save costs
                },
                temperature: 0.8,
                max_response_output_tokens: 1024, // Reduced from 4096 - shorter responses = less time = lower cost
              },
            })
          );

          // Set system instructions
          openaiWS.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "message",
                role: "system",
                content: [
                  {
                    type: "input_text",
                    text: process.env.SYSTEM_INSTRUCTIONS || 
                      "You are a helpful, friendly, and professional AI assistant. Keep responses BRIEF and concise - aim for 1-2 sentences when possible. Be direct and avoid unnecessary elaboration.",
                  },
                ],
              },
            })
          );

          console.log(formatMessage("✅", "Session configured with Juniper voice", callId));
        } catch (error) {
          console.error(formatMessage("❌", `Error configuring session: ${error.message}`, callId));
        }
      });

      openaiWS.on("message", (data) => {
        try {
          const event = JSON.parse(data.toString());

          // Handle text transcription from user input
          if (event.type === "conversation.item.input_audio_transcription.completed") {
            const userText = event.transcript;
            if (userText && userText.trim()) {
              console.log(formatMessage("👤", `User: ${userText}`, callId));
              conversation.push({ role: "user", text: userText, timestamp: new Date().toISOString() });
            }
          }

          // Handle assistant text response
          if (event.type === "response.text.delta") {
            process.stdout.write(`🗣️ AI: ${event.delta}`);
            const lastMessage = conversation[conversation.length - 1];
            if (lastMessage && lastMessage.role === "assistant") {
              lastMessage.text += event.delta;
            } else {
              conversation.push({
                role: "assistant",
                text: event.delta,
                timestamp: new Date().toISOString(),
              });
            }
          }

          // Track response lifecycle
          if (event.type === "response.created") {
            hasActiveResponse = true;
          }
          if (event.type === "response.done") {
            hasActiveResponse = false;
          }

          // Barge-in: if user speech starts, cancel ongoing response
          if (event.type === "input_audio_buffer.speech_started") {
            if (hasActiveResponse) {
              try {
                openaiWS.send(JSON.stringify({ type: "response.cancel" }));
                hasActiveResponse = false;
                console.log(formatMessage("🛑", "Barge-in: cancelled active response", callId));
              } catch (e) {
                console.error(formatMessage("❌", `Error cancelling response: ${e.message}`, callId));
              }
            }
          }

          // Handle response audio transcript
          if (event.type === "response.output_audio_transcript.delta") {
            // This is the transcript of what the AI is saying
            const aiText = event.delta;
            console.log(formatMessage("🗣️", `AI: ${aiText}`, callId));
          }

          // Handle audio output from OpenAI
          if (event.type === "response.output_audio.delta" && event.delta) {
            // Send audio to Twilio
            try {
              twilioWS.send(
                JSON.stringify({
                  event: "media",
                  streamSid: req.headers["twilio-stream-sid"] || callId,
                  media: {
                    payload: event.delta, // Base64 encoded PCM16 audio
                  },
                })
              );
            } catch (error) {
              console.error(formatMessage("❌", `Error sending audio to Twilio: ${error.message}`, callId));
            }
          }

          // Handle response done
          if (event.type === "response.done") {
            console.log(formatMessage("✅", "Response completed", callId));
            process.stdout.write("\n");
          }

          // Handle errors from OpenAI
          if (event.type === "error") {
            console.error(formatMessage("❌", `OpenAI error: ${JSON.stringify(event)}`, callId));
          }
        } catch (error) {
          console.error(formatMessage("❌", `Error parsing OpenAI message: ${error.message}`, callId));
        }
      });

      openaiWS.on("error", (error) => {
        console.error(formatMessage("❌", `OpenAI WebSocket error: ${error.message}`, callId));
        isConnected = false;
      });

      openaiWS.on("close", (code, reason) => {
        isConnected = false;
        console.log(formatMessage("🔌", `OpenAI WebSocket closed: ${code} ${reason}`, callId));
        
        // Attempt to reconnect if not intentionally closed
        if (code !== 1000 && reconnectAttempts < maxReconnectAttempts) {
          reconnectAttempts++;
          console.log(formatMessage("🔄", `Attempting to reconnect (${reconnectAttempts}/${maxReconnectAttempts})...`, callId));
          setTimeout(() => {
            if (twilioWS.readyState === twilioWS.OPEN) {
              connectToOpenAI();
            }
          }, 2000);
        }
      });
    } catch (error) {
      console.error(formatMessage("❌", `Error connecting to OpenAI: ${error.message}`, callId));
    }
  }

  // Connect to OpenAI when Twilio connects
  connectToOpenAI();

  // Handle messages from Twilio
  twilioWS.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());

      if (!isConnected || !openaiWS || openaiWS.readyState !== WebSocket.OPEN) {
        console.warn(formatMessage("⚠️", "OpenAI not connected, skipping message", callId));
        return;
      }

      if (msg.event === "start") {
        console.log(formatMessage("🎬", "Stream started", callId));
      } else if (msg.event === "media") {
        // Barge-in: if Twilio sends new media while AI is speaking, cancel
        if (hasActiveResponse) {
          try {
            openaiWS.send(JSON.stringify({ type: "response.cancel" }));
            hasActiveResponse = false;
            console.log(formatMessage("🛑", "Barge-in: cancelled active response on incoming media", callId));
          } catch (e) {
            console.error(formatMessage("❌", `Error cancelling response on media: ${e.message}`, callId));
          }
        }
        // Stream audio from Twilio to OpenAI
        try {
          openaiWS.send(
            JSON.stringify({
              type: "input_audio_buffer.append",
              audio: msg.media.payload, // Base64 encoded audio
            })
          );
        } catch (error) {
          console.error(formatMessage("❌", `Error sending audio to OpenAI: ${error.message}`, callId));
        }
      } else if (msg.event === "stop") {
        console.log(formatMessage("⏹️", "Stream stopped", callId));
        // Commit the audio buffer (response will be created automatically by server VAD)
        try {
          openaiWS.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
          // Server VAD automatically creates responses, no need to manually create
        } catch (error) {
          console.error(formatMessage("❌", `Error committing audio buffer: ${error.message}`, callId));
        }
      }
    } catch (error) {
      console.error(formatMessage("❌", `Error parsing Twilio message: ${error.message}`, callId));
    }
  });

  twilioWS.on("error", (error) => {
    console.error(formatMessage("❌", `Twilio WebSocket error: ${error.message}`, callId));
  });

  twilioWS.on("close", () => {
    console.log(formatMessage("🔌", "Twilio WebSocket disconnected", callId));
    
    if (openaiWS) {
      // Close OpenAI connection gracefully
      try {
        openaiWS.close(1000, "Call ended");
      } catch (error) {
        console.error(formatMessage("❌", `Error closing OpenAI connection: ${error.message}`, callId));
      }
    }

    // Log and save conversation
    const finalConversation = conversations.get(callId) || [];
    if (finalConversation.length > 0) {
      console.log(formatMessage("🧾", "Conversation summary:", callId));
      finalConversation.forEach((msg) => {
        const role = msg.role === "user" ? "👤 User" : "🤖 Assistant";
        console.log(`  ${role}: ${msg.text}`);
      });
      logConversation(callId, finalConversation);
    }

    conversations.delete(callId);
  });
});

// Error handling for HTTP server
server.on("error", (error) => {
  console.error(formatMessage("❌", `Server error: ${error.message}`));
});

// Start server
server.listen(PORT, () => {
  console.log("=".repeat(60));
  console.log(formatMessage("🚀", `Server running on port ${PORT}`));
  console.log(formatMessage("📡", `Twilio webhook: http://localhost:${PORT}/twilio-stream`));
  console.log(formatMessage("💚", `Health check: http://localhost:${PORT}/health`));
  console.log("=".repeat(60));
  
  if (!process.env.OPENAI_API_KEY) {
    console.warn(formatMessage("⚠️", "OPENAI_API_KEY not found in environment variables"));
  }
});

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log(formatMessage("🛑", "SIGTERM received, shutting down gracefully..."));
  server.close(() => {
    console.log(formatMessage("✅", "Server closed"));
    process.exit(0);
  });
});

process.on("SIGINT", () => {
  console.log(formatMessage("🛑", "SIGINT received, shutting down gracefully..."));
  server.close(() => {
    console.log(formatMessage("✅", "Server closed"));
    process.exit(0);
  });
});

