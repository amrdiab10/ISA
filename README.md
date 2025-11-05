# OpenAI Realtime Voice Assistant

A production-ready real-time voice assistant using OpenAI's Realtime API with Juniper voice (or other latest GPT-5 voices). This implementation provides bidirectional voice streaming with transcription, conversation logging, and professional error handling.

## 🎯 Features

- ✅ **Real-time Voice Streaming**: Bidirectional audio streaming with sub-second latency
- ✅ **Latest GPT-5 Models**: Uses `gpt-4o-realtime-preview-2024-10-01` with Juniper voice
- ✅ **Voice Options**: Juniper, Breeze, Ember, Cove, and Sol
- ✅ **Automatic Transcription**: Real-time transcription of both user and AI speech
- ✅ **Conversation Logging**: Automatic logging of all conversations to JSON files
- ✅ **Error Handling**: Robust error handling and reconnection logic
- ✅ **Twilio Integration**: Ready for phone calls via Twilio Media Streams
- ✅ **Health Monitoring**: Health check endpoint for monitoring
- ✅ **Graceful Shutdown**: Proper cleanup on server shutdown

## 🚀 Quick Start

### Prerequisites

- Node.js 18+ installed
- OpenAI API key with access to Realtime API
- (Optional) Twilio account for phone integration
- (Optional) ngrok or similar tool for local development

### Installation

1. **Clone or download this repository**

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   
   Edit `.env` and add your OpenAI API key:
   ```env
   OPENAI_API_KEY=sk-your-openai-api-key-here
   PORT=3000
   ```

4. **Start the server**:
   ```bash
   npm start
   ```

   Or for development with auto-reload:
   ```bash
   npm run dev
   ```

The server will start on `http://localhost:3000`

## 📡 Twilio Setup (Optional)

To use this with phone calls via Twilio:

1. **Get a Twilio phone number** and configure it in your Twilio Console

2. **Expose your local server** using ngrok:
   ```bash
   npx ngrok http 3000
   ```

3. **Configure Twilio Webhook**:
   - Go to Twilio Console → Phone Numbers → Manage → Your Number
   - Under "Voice & Fax", set the webhook URL to:
     ```
     https://your-ngrok-url.ngrok.io/twilio-stream
     ```
   - Set HTTP method to `POST`

4. **Call your Twilio number** - you'll be connected to the AI assistant!

## 🎙️ Voice Options

You can change the voice in `server.js` by modifying the `voice` parameter in the session configuration:

```javascript
session: {
  voice: "juniper", // Options: juniper, breeze, ember, cove, sol
  // ... other settings
}
```

## 🔧 Configuration

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `OPENAI_API_KEY` | Your OpenAI API key | Yes |
| `PORT` | Server port (default: 3000) | No |
| `SYSTEM_INSTRUCTIONS` | Custom system prompt for the AI | No |

### Custom System Instructions

You can customize the AI's personality and behavior by setting `SYSTEM_INSTRUCTIONS` in your `.env` file:

```env
SYSTEM_INSTRUCTIONS=You are a helpful customer service representative. Be friendly, professional, and concise.
```

## 📊 API Endpoints

### Health Check
```
GET /health
```
Returns server status and timestamp.

### Twilio Webhook
```
POST /twilio-stream
```
Handles incoming Twilio calls and initiates media streaming.

## 📝 Conversation Logging

All conversations are automatically logged to the `logs/` directory as JSON files. Each log file contains:
- Call ID
- Timestamp
- Full conversation history (user and assistant messages)
- Duration information

Log files are named: `conversation-{callId}-{timestamp}.json`

## 🏗️ Architecture

```
┌─────────────┐
│   User      │
│  (Phone)    │
└──────┬──────┘
       │
       │ Phone Call
       ▼
┌─────────────┐
│   Twilio    │
│  Media      │
│  Streams    │
└──────┬──────┘
       │
       │ WebSocket (Audio)
       ▼
┌─────────────┐      ┌─────────────────┐
│ Node.js     │◄────►│ OpenAI Realtime │
│ Server      │      │ API (Juniper)   │
└─────────────┘      └─────────────────┘
       │
       │ Logs
       ▼
┌─────────────┐
│   Logs/     │
│  Directory  │
└─────────────┘
```

## 🔍 Monitoring

### Console Output

The server provides detailed console logging:
- `📞` - Incoming calls
- `🔌` - WebSocket connections
- `🧠` - OpenAI API connections
- `👤` - User transcriptions
- `🗣️` - AI responses
- `🧾` - Conversation logs
- `❌` - Errors

### Health Check

Monitor server health:
```bash
curl http://localhost:3000/health
```

## 🛠️ Development

### Project Structure

```
.
├── server.js          # Main server application
├── package.json       # Dependencies and scripts
├── .env.example       # Environment variables template
├── .gitignore         # Git ignore rules
├── README.md          # This file
└── logs/              # Conversation logs (auto-created)
```

### Testing Locally

1. Start the server: `npm start`
2. Use ngrok to expose it: `npx ngrok http 3000`
3. Configure Twilio webhook with the ngrok URL
4. Call your Twilio number

## 🔒 Security Best Practices

1. **Never commit `.env` file** - It's already in `.gitignore`
2. **Use environment variables** for all sensitive data
3. **Validate API keys** before starting the server
4. **Use HTTPS in production** (via ngrok or proper hosting)
5. **Rate limiting** - Consider adding rate limiting for production use

## 🐛 Troubleshooting

### Common Issues

**"Missing required environment variables"**
- Ensure `.env` file exists and contains `OPENAI_API_KEY`

**"OpenAI WebSocket error"**
- Check your API key is valid
- Verify you have access to Realtime API
- Check your OpenAI account has sufficient credits

**"Connection refused"**
- Ensure port 3000 is not in use
- Check firewall settings
- Verify ngrok is running if using Twilio

**"Twilio not connecting"**
- Verify webhook URL is correct (must be HTTPS)
- Check Twilio console for error logs
- Ensure ngrok URL is accessible

## 🚀 Cloud Deployment

### Quick Deploy (Railway.app - Recommended)

1. Push code to GitHub
2. Sign up at [railway.app](https://railway.app)
3. Deploy from GitHub repo
4. Add environment variables: `OPENAI_API_KEY`, `PORT`, `SYSTEM_INSTRUCTIONS`
5. Get permanent HTTPS URL (no ngrok needed!)

**Configuration files included:**
- `railway.json` - Railway deployment config
- `render.yaml` - Render.com deployment config

## 💰 Costs

**OpenAI Realtime API**: $0.015 per minute
- 10-minute call = $0.15
- 100 hours/month = $90/month

**Twilio**: $0.0085/min (inbound) + $1/month (phone number)
- 10-minute call = $0.085 + $1/month

**Total**: ~$0.24 per 10-minute call + $1/month

**Optimizations Applied:**
- Shorter responses (1024 tokens max)
- Faster turn detection (600ms)
- Barge-in support
- Estimated 20-30% cost savings

## 📚 Resources

- [OpenAI Realtime API Documentation](https://platform.openai.com/docs/guides/realtime)
- [Twilio Media Streams](https://www.twilio.com/docs/voice/twiml/stream)
- [WebSocket API](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)

## 📄 License

MIT License - feel free to use this project for your own purposes.

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## ⚠️ Important Notes

- This uses the latest OpenAI Realtime API preview model
- Ensure you have proper API access and credits
- Real-time voice streaming requires stable network connection
- Voice quality depends on network latency
- Conversation logs may contain sensitive information - handle appropriately

---

Built with ❤️ using OpenAI Realtime API




