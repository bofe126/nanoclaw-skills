---
name: add-tencent-voice
description: Add voice interaction using Tencent Cloud ASR and Edge TTS. Transcribes voice messages and generates voice replies.
version: 1.0.0
---

# Add Tencent Voice Interaction

This skill adds bidirectional voice interaction to NanoClaw:
- **ASR (Speech Recognition)**: Tencent Cloud API for transcribing voice messages
- **TTS (Text-to-Speech)**: Edge TTS for generating voice replies

## Phase 1: Pre-flight

### Check current state

Check if voice interaction is already configured:

```bash
test -f src/tencent-asr.ts && echo "Tencent ASR exists" || echo "Not installed"
test -f src/edge-tts.ts && echo "Edge TTS exists" || echo "Not installed"
```

### Verify credentials

You need:
- Tencent Cloud SecretId
- Tencent Cloud SecretKey
- (Optional) OpenAI API key if you want to use Whisper instead

## Phase 2: Install Dependencies

### Install npm packages

```bash
npm install tencentcloud-sdk-nodejs edge-tts
```

### Install ffmpeg (for audio format conversion)

**Linux:**
```bash
# CentOS/RHEL/OpenCloudOS
yum install -y ffmpeg

# Ubuntu/Debian
apt-get install -y ffmpeg
```

**macOS:**
```bash
brew install ffmpeg
```

### Verify installation

```bash
ffmpeg -version | head -1
```

## Phase 3: Apply Code Changes

### Copy module files

```bash
cp .claude/skills/add-tencent-voice/add/src/tencent-asr.ts src/
cp .claude/skills/add-tencent-voice/add/src/edge-tts.ts src/
```

### Modify WhatsApp channel

The WhatsApp channel needs to be modified to:
1. Import voice modules
2. Add instance variables for ASR and TTS
3. Handle incoming voice messages (download, transcribe)
4. Generate voice replies (synthesize, convert format, send)
5. Track sent message IDs to prevent loops

**Key modifications in `src/channels/whatsapp.ts`:**

#### Add imports:
```typescript
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { createTencentASR } from '../tencent-asr.js';
import { createEdgeTTS } from '../edge-tts.js';
import { readEnvFile } from '../env.js';
```

#### Add instance variables:
```typescript
private tencentASR = createTencentASR();
private edgeTTS = createEdgeTTS();
private sentVoiceMessageIds = new Set<string>();
```

#### Add voice message handling in message processing:
```typescript
// Handle voice messages
const audioMessage = normalized.audioMessage;
if (audioMessage && !content && !this.sentVoiceMessageIds.has(msg.key.id || '')) {
  try {
    // Download audio
    const buffer = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: this.sock.updateMediaMessage });

    // Save to temp file
    const tempPath = path.join(STORE_DIR, 'temp', `voice_${Date.now()}.ogg`);
    fs.writeFileSync(tempPath, buffer as Buffer);

    // Transcribe
    if (this.tencentASR) {
      const transcript = await this.tencentASR.transcribe(tempPath);
      content = `[语音消息: ${transcript}]`;
    }

    fs.unlinkSync(tempPath);
  } catch (error) {
    content = '[语音消息 - 转录失败]';
  }
}
```

#### Add voice reply in sendMessage:
```typescript
const env = readEnvFile(['ENABLE_VOICE_REPLY']);
if (env.ENABLE_VOICE_REPLY === 'true' && this.edgeTTS) {
  // Generate MP3
  const mp3Path = path.join(STORE_DIR, 'temp', `reply_${Date.now()}.mp3`);
  await this.edgeTTS.synthesize(text, mp3Path);

  // Convert to OGG Opus
  const oggPath = path.join(STORE_DIR, 'temp', `reply_${Date.now()}.ogg`);
  await execAsync(`ffmpeg -i "${mp3Path}" -c:a libopus -b:a 16k -vbr on -application voip "${oggPath}"`);

  // Send voice message
  const sentMsg = await this.sock.sendMessage(jid, {
    audio: fs.readFileSync(oggPath),
    mimetype: 'audio/ogg; codecs=opus',
    ptt: true,
  });

  // Track message ID to prevent loop
  if (sentMsg?.key?.id) {
    this.sentVoiceMessageIds.add(sentMsg.key.id);
    setTimeout(() => this.sentVoiceMessageIds.delete(sentMsg.key.id!), 5 * 60 * 1000);
  }
}
```

### Build

```bash
npm run build
```

## Phase 4: Configure

### Add credentials to .env

```bash
# Tencent Cloud ASR
TENCENT_SECRET_ID=your_secret_id
TENCENT_SECRET_KEY=your_secret_key
TENCENT_REGION=ap-guangzhou

# Edge TTS
EDGE_TTS_VOICE=zh-CN-XiaoxiaoNeural
EDGE_TTS_RATE=+0%
EDGE_TTS_VOLUME=+0%

# Enable voice reply
ENABLE_VOICE_REPLY=true
```

### Sync to container

```bash
mkdir -p data/env && cp .env data/env/env
```

### Restart service

```bash
# Linux (systemd)
systemctl restart nanoclaw

# macOS (launchd)
launchctl kickstart -k gui/$(id -u)/com.nanoclaw
```

## Phase 5: Verify

### Test voice recognition

Send a voice note in WhatsApp. The agent should:
1. Transcribe it using Tencent Cloud ASR
2. Process the text
3. Reply with voice (if ENABLE_VOICE_REPLY=true) or text

### Check logs

```bash
tail -f logs/nanoclaw.log | grep -E "voice|Voice|TTS|ASR"
```

Look for:
- `Processing voice message` - Voice message detected
- `Tencent ASR transcription successful` - Transcription succeeded
- `Voice message transcribed` - Ready to process
- `Generating speech with Edge TTS` - Generating voice reply
- `Voice message sent` - Voice reply sent

## Configuration Options

### Voice Selection

Available Chinese voices for Edge TTS:

**Female voices:**
- `zh-CN-XiaoxiaoNeural` (Default) - Young female, friendly
- `zh-CN-XiaohanNeural` - Calm female
- `zh-CN-XiaomengNeural` - Cheerful female
- `zh-CN-XiaomoNeural` - Affectionate female
- `zh-CN-XiaoqiuNeural` - Mature female
- `zh-CN-XiaoruiNeural` - Young female
- `zh-CN-XiaoshuangNeural` - Child female
- `zh-CN-XiaoxuanNeural` - Calm female
- `zh-CN-XiaoyanNeural` - Newscast female
- `zh-CN-XiaoyiNeural` - Affectionate female
- `zh-CN-XiaoyouNeural` - Child female
- `zh-CN-XiaozhenNeural` - Warm female

**Male voices:**
- `zh-CN-YunxiNeural` - Young male, energetic
- `zh-CN-YunjianNeural` - Sports commentary male
- `zh-CN-YunxiaNeural` - Calm male
- `zh-CN-YunyangNeural` - Newscast male
- `zh-CN-YunyeNeural` - Professional male
- `zh-CN-YunzeNeural` - Mature male

### Speech Rate

- `-50%` to `+100%`
- Default: `+0%` (normal speed)
- Example: `+20%` (20% faster), `-10%` (10% slower)

### Volume

- `-50%` to `+50%`
- Default: `+0%` (normal volume)

### Tencent Cloud Region

Available regions:
- `ap-guangzhou` (Default) - Guangzhou
- `ap-shanghai` - Shanghai
- `ap-beijing` - Beijing

### Intelligent Voice Reply Modes

The skill supports multiple voice reply modes for flexible interaction:

**Auto Mode (Recommended):**
```bash
VOICE_REPLY_MODE=auto
VOICE_REPLY_WITH_TEXT=true
```
- User sends text → Bot replies with text
- User sends voice → Bot replies with voice + text

**Always Mode:**
```bash
VOICE_REPLY_MODE=always
```
- Bot always replies with voice + text regardless of input

**Never Mode:**
```bash
VOICE_REPLY_MODE=never
```
- Bot always replies with text only

**Keyword Mode:**
```bash
VOICE_REPLY_MODE=keyword
```
- Bot replies with text by default
- User can request voice by saying "只用语音" or "语音和文字"

**User Control Keywords:**
Users can override the mode temporarily:
- "只用语音" - Voice only
- "只用文字" - Text only
- "语音和文字" - Both voice and text

For detailed documentation, see `VOICE_REPLY_MODES.md`.

### Agent Awareness

When users send voice messages, the system automatically injects context into the Agent's prompt:
- Agent knows the user sent voice
- Agent knows its reply will be converted to voice
- Agent can correctly answer "can you send voice?" questions

This solves the issue where Claude would say "I can't send voice" while actually sending voice.

## Troubleshooting

### Voice transcription fails

**Check credentials:**
```bash
grep TENCENT .env
```

**Verify Tencent Cloud account:**
1. Login to Tencent Cloud console
2. Check ASR service is enabled
3. Verify account has sufficient balance

**Check logs for specific error:**
```bash
tail -100 logs/nanoclaw.log | grep -A 3 "Tencent ASR transcription failed"
```

Common errors:
- `VoiceFormat not in list` - Audio format not supported
- `EngSerViceType required` - Missing required parameter
- `Authentication failed` - Invalid credentials

### Voice reply not working

**Check if enabled:**
```bash
grep ENABLE_VOICE_REPLY .env
```

**Verify ffmpeg:**
```bash
ffmpeg -version
```

**Check Edge TTS:**
```bash
edge-tts --list-voices | grep zh-CN
```

### Voice message loop (bot responds to itself)

This should be fixed by the message ID tracking mechanism. If it still happens:

1. Check logs for `sentVoiceMessageIds`
2. Verify `fromMe` detection is working
3. Ensure message IDs are being tracked correctly

### WhatsApp can't play voice messages

**Check audio format:**
- Should be OGG Opus
- Mimetype: `audio/ogg; codecs=opus`

**Verify ffmpeg conversion:**
```bash
ffmpeg -i test.mp3 -c:a libopus -b:a 16k -vbr on -application voip test.ogg
```

### Self-chat mode issues

In self-chat mode, all messages have `fromMe: true`. The skill uses message ID tracking to distinguish user messages from bot messages. If voice messages aren't being recognized:

1. Check `sentVoiceMessageIds` is working
2. Verify message IDs are being captured
3. Check debug logs for `Detected audio message`

## Cost Estimation

### Tencent Cloud ASR
- Pricing varies by region and usage
- Typically ~¥0.01-0.02 per minute
- Check Tencent Cloud pricing page for current rates

### Edge TTS
- **Free** - Uses Microsoft Edge's TTS service
- No API key required
- Requires internet connection

### OpenAI Whisper (Alternative)
- ~$0.006 per minute of audio
- Requires OpenAI API key with balance
- More accurate than Tencent Cloud for some accents

## Alternative: OpenAI Whisper

If you want to use OpenAI Whisper instead of Tencent Cloud:

1. Replace `src/tencent-asr.ts` with OpenAI Whisper client
2. Add `OPENAI_API_KEY` to `.env`
3. Modify transcription call in WhatsApp channel

See `/add-voice-transcription` skill for OpenAI Whisper implementation.

## Removal

To remove voice interaction:

```bash
# Remove module files
rm src/tencent-asr.ts src/edge-tts.ts

# Remove from WhatsApp channel
# (Revert changes to src/channels/whatsapp.ts)

# Remove environment variables
sed -i '/TENCENT_/d' .env
sed -i '/EDGE_TTS_/d' .env
sed -i '/ENABLE_VOICE_REPLY/d' .env

# Rebuild
npm run build
systemctl restart nanoclaw
```

## Technical Details

### Audio Format Flow

**Incoming (User → Bot):**
1. WhatsApp voice note (OGG Opus)
2. Download via Baileys
3. Save as `.ogg` file
4. Send to Tencent Cloud ASR (supports `ogg-opus` format)
5. Receive text transcript

**Outgoing (Bot → User):**
1. Text from AI
2. Edge TTS generates MP3
3. ffmpeg converts MP3 → OGG Opus
4. Send via Baileys with `ptt: true` flag
5. WhatsApp displays as voice note

### Loop Prevention

The skill uses a Set to track sent message IDs:

```typescript
private sentVoiceMessageIds = new Set<string>();
```

When sending a voice message:
1. Capture the message ID from `sendMessage` response
2. Add to Set
3. Set timeout to remove after 5 minutes

When receiving a voice message:
1. Check if message ID is in Set
2. If yes, skip processing (it's from bot)
3. If no, process normally (it's from user)

This is necessary because in self-chat mode, `fromMe` is always `true`.

### Tencent Cloud ASR Parameters

```typescript
{
  ProjectId: 0,
  SubServiceType: 2,              // 一句话识别
  EngSerViceType: '16k_zh',       // 16k中文普通话通用
  SourceType: 1,                  // 语音数据来源
  VoiceFormat: 'ogg-opus',        // 音频格式（字符串）
  UsrAudioKey: `voice_${Date.now()}`,
  Data: audioBase64,              // Base64编码的音频
  DataLen: audioBuffer.length,    // 数据长度
}
```

### Edge TTS Command

```bash
edge-tts \
  --voice "zh-CN-XiaoxiaoNeural" \
  --rate="+0%" \
  --volume="+0%" \
  --text "你好" \
  --write-media "output.mp3"
```

### FFmpeg Conversion

```bash
ffmpeg -i input.mp3 \
  -c:a libopus \           # Opus codec
  -b:a 16k \               # 16kbps bitrate
  -vbr on \                # Variable bitrate
  -compression_level 10 \  # Max compression
  -frame_duration 60 \     # 60ms frames
  -application voip \      # Optimize for voice
  output.ogg
```

## Integration with Other Channels

This skill is designed for WhatsApp but can be adapted for:
- **Telegram**: Similar voice message handling
- **Discord**: Voice channel integration
- **Slack**: Audio message support

Each channel would need:
1. Voice message detection
2. Audio download mechanism
3. Format conversion (if needed)
4. Voice reply sending

## Future Enhancements

Potential improvements:
- [ ] Support for multiple languages
- [ ] Voice command recognition
- [ ] Speaker identification
- [ ] Emotion detection in voice
- [ ] Voice activity detection (VAD)
- [ ] Streaming transcription
- [ ] Custom voice models
- [ ] Voice cloning

## Credits

- **Tencent Cloud ASR**: https://cloud.tencent.com/product/asr
- **Edge TTS**: https://github.com/rany2/edge-tts
- **FFmpeg**: https://ffmpeg.org/
- **Baileys**: https://github.com/WhiskeySockets/Baileys
