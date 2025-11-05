/**
 * Local Realtime Handler - Connects to Python local service
 * Replaces OpenAI Realtime API connection
 */

const WebSocket = require('ws');

/**
 * Connect to local realtime service
 * @param {string} wsUrl - WebSocket URL (default: ws://localhost:8765)
 * @returns {Promise<WebSocket>}
 */
function connectToLocalRealtime(wsUrl = 'ws://localhost:8765') {
  return new Promise((resolve, reject) => {
    const localWS = new WebSocket(wsUrl);
    
    let isConnected = false;
    let audioBuffer = Buffer.alloc(0);
    
    localWS.on('open', () => {
      isConnected = true;
      console.log('✅ Connected to local realtime service');
      resolve(localWS);
    });
    
    localWS.on('error', (error) => {
      console.error('❌ Local service connection error:', error.message);
      if (!isConnected) {
        reject(error);
      }
    });
    
    localWS.on('close', () => {
      isConnected = false;
      console.log('🔌 Disconnected from local realtime service');
    });
    
    // Set timeout for connection
    setTimeout(() => {
      if (!isConnected) {
        localWS.close();
        reject(new Error('Connection timeout'));
      }
    }, 5000);
  });
}

/**
 * Create a local realtime connection handler
 * Similar interface to OpenAI Realtime API
 */
class LocalRealtimeHandler {
  constructor(callId, clientWS) {
    this.callId = callId;
    this.clientWS = clientWS; // Twilio or browser WebSocket
    this.localWS = null;
    this.isConnected = false;
    this.audioBuffer = Buffer.alloc(0);
    this.hasActiveResponse = false;
  }
  
  /**
   * Connect to local service
   */
  async connect() {
    try {
      this.localWS = await connectToLocalRealtime();
      this.isConnected = true;
      
      // Set up message handlers
      this.localWS.on('message', (data) => {
        this.handleLocalMessage(data);
      });
      
      this.localWS.on('error', (error) => {
        console.error(`[${this.callId}] Local service error:`, error.message);
      });
      
      this.localWS.on('close', () => {
        this.isConnected = false;
        console.log(`[${this.callId}] Local service disconnected`);
      });
      
      return true;
    } catch (error) {
      console.error(`[${this.callId}] Failed to connect to local service:`, error.message);
      return false;
    }
  }
  
  /**
   * Handle messages from local service
   */
  handleLocalMessage(data) {
    try {
      const response = JSON.parse(data.toString());
      
      if (response.type === 'audio_output') {
        // Audio response from local service
        this.hasActiveResponse = false;
        
        // Send audio to client (Twilio or browser)
        if (this.clientWS && this.clientWS.readyState === WebSocket.OPEN) {
          // For Twilio
          if (this.clientWS.send.toString().includes('event')) {
            this.clientWS.send(JSON.stringify({
              event: 'media',
              streamSid: this.callId,
              media: {
                payload: response.audio // Base64 encoded PCM16
              }
            }));
          } else {
            // For browser (send as JSON)
            this.clientWS.send(JSON.stringify({
              type: 'response.output_audio.delta',
              delta: response.audio
            }));
            
            // Also send transcript
            if (response.text) {
              this.clientWS.send(JSON.stringify({
                type: 'response.output_audio_transcript.delta',
                delta: response.text
              }));
            }
          }
        }
      } else if (response.type === 'error') {
        console.error(`[${this.callId}] Local service error:`, response.message);
      } else if (response.type === 'pong') {
        // Heartbeat response
      }
    } catch (error) {
      console.error(`[${this.callId}] Error handling local message:`, error.message);
    }
  }
  
  /**
   * Send audio to local service for processing
   * @param {string} audioBase64 - Base64 encoded PCM16 audio
   */
  sendAudio(audioBase64) {
    if (!this.isConnected || !this.localWS || this.localWS.readyState !== WebSocket.OPEN) {
      console.warn(`[${this.callId}] Local service not connected, dropping audio`);
      return;
    }
    
    // Barge-in: cancel active response if user starts speaking
    if (this.hasActiveResponse) {
      console.log(`[${this.callId}] Barge-in: user started speaking during AI response`);
      // Note: Local service doesn't support cancellation yet
      // This would need to be implemented in Python service
    }
    
    try {
      this.localWS.send(JSON.stringify({
        type: 'audio',
        audio: audioBase64
      }));
      
      // Mark that we're expecting a response
      this.hasActiveResponse = true;
    } catch (error) {
      console.error(`[${this.callId}] Error sending audio to local service:`, error.message);
    }
  }
  
  /**
   * Reset conversation
   */
  resetConversation() {
    if (this.localWS && this.localWS.readyState === WebSocket.OPEN) {
      this.localWS.send(JSON.stringify({
        type: 'reset'
      }));
    }
  }
  
  /**
   * Close connection
   */
  close() {
    if (this.localWS) {
      this.localWS.close();
      this.localWS = null;
    }
    this.isConnected = false;
  }
}

module.exports = {
  LocalRealtimeHandler,
  connectToLocalRealtime
};



