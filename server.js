
import express from 'express';
import dotenv from 'dotenv';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { GoogleGenAI } from '@google/genai';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3000;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

app.use(helmet({
  contentSecurityPolicy: false
}));

app.use(express.json({ limit: '1mb' }));
app.use(express.static(__dirname));

const limiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30
});

app.use('/api/', limiter);

app.get('/api/health', (req, res) => {
  res.json({
    online: true,
    aiConfigured: Boolean(process.env.GEMINI_API_KEY)
  });
});

app.post('/api/chat', async (req, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
      return res.status(503).json({
        message: 'Server par Gemini API key set nahi hai.'
      });
    }

    const { message, history = [], assistantName = 'PARTNER' } = req.body;

    if (!message || typeof message !== 'string') {
      return res.status(400).json({
        message: 'Message missing hai.'
      });
    }

    const ai = new GoogleGenAI({ apiKey });

    const previousMessages = history
      .slice(-14)
      .map(item => `${item.role === 'user' ? 'User' : assistantName}: ${item.text}`)
      .join('\n');

    const prompt = `
You are ${assistantName}, a helpful personal AI assistant.
Reply naturally in the language used by the user.
Be friendly, clear and concise.

Conversation:
${previousMessages}

User: ${message}
${assistantName}:
`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt
    });

    res.json({
      reply: response.text || 'Mujhe response nahi mila. Dobara try karein.'
    });

  } catch (error) {
    console.error('AI Error:', error.message);

    res.status(500).json({
      message: 'AI response nahi mil saka. Thodi der baad dobara try karein.'
    });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`PARTNER server running on port ${PORT}`);
});
        
