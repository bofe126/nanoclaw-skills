# 腾讯云语音交互 - 快速集成指南

本文档提供简化的集成步骤，适合快速部署。

## 一、前置条件

- NanoClaw 已安装并运行
- WhatsApp 通道已配置
- 腾讯云账号（已开通 ASR 服务）
- Linux 系统（推荐）或 macOS

## 二、安装依赖（5 分钟）

### 1. 安装 npm 包

```bash
cd /path/to/nanoclaw
npm install tencentcloud-sdk-nodejs edge-tts
```

### 2. 安装 ffmpeg

**CentOS/RHEL/OpenCloudOS:**
```bash
yum install -y ffmpeg
```

**Ubuntu/Debian:**
```bash
apt-get install -y ffmpeg
```

**macOS:**
```bash
brew install ffmpeg
```

### 3. 验证安装

```bash
ffmpeg -version | head -1
# 应该显示: ffmpeg version x.x.x
```

## 三、复制代码文件（2 分钟）

```bash
# 复制语音识别模块
cp .claude/skills/add-tencent-voice/add/src/tencent-asr.ts src/

# 复制语音合成模块
cp .claude/skills/add-tencent-voice/add/src/edge-tts.ts src/
```

## 四、修改 WhatsApp 通道（10 分钟）

### 文件：`src/channels/whatsapp.ts`

#### 1. 添加导入（文件顶部）

在现有 import 语句后添加：

```typescript
import { downloadMediaMessage } from '@whiskeysockets/baileys';
import { createTencentASR } from '../tencent-asr.js';
import { createEdgeTTS } from '../edge-tts.js';
import { readEnvFile } from '../env.js';
```

#### 2. 添加实例变量（WhatsAppChannel 类中）

在 `private opts: WhatsAppChannelOpts;` 后添加：

```typescript
private tencentASR = createTencentASR();
private edgeTTS = createEdgeTTS();
private sentVoiceMessageIds = new Set<string>();
```

#### 3. 添加语音识别逻辑

在消息处理部分（`if (groups[chatJid]) {` 内），在获取 `content` 之后添加：

```typescript
// 检查是否来自 bot
const fromMe = msg.key.fromMe || false;

// 处理语音消息
const audioMessage = normalized.audioMessage;
if (audioMessage && !content && !this.sentVoiceMessageIds.has(msg.key.id || '')) {
  try {
    logger.info({ chatJid }, 'Processing voice message');

    // 下载音频
    const buffer = await downloadMediaMessage(
      msg,
      'buffer',
      {},
      { logger, reuploadRequest: this.sock.updateMediaMessage }
    );

    // 保存临时文件
    const tempDir = path.join(STORE_DIR, 'temp');
    fs.mkdirSync(tempDir, { recursive: true });
    const tempPath = path.join(tempDir, `voice_${Date.now()}.ogg`);
    fs.writeFileSync(tempPath, buffer as Buffer);

    // 转录
    if (this.tencentASR) {
      const transcript = await this.tencentASR.transcribe(tempPath);
      content = `[语音消息: ${transcript}]`;
      logger.info({ chatJid, transcriptLength: transcript.length }, 'Voice message transcribed');
    } else {
      content = '[语音消息 - 转录服务未配置]';
    }

    fs.unlinkSync(tempPath);
  } catch (error: any) {
    logger.error({ error: error.message, chatJid }, 'Failed to transcribe voice message');
    content = '[语音消息 - 转录失败]';
  }
}
```

#### 4. 添加语音回复逻辑

在 `sendMessage` 方法中，替换原有的发送逻辑：

```typescript
try {
  // 检查是否启用语音回复
  const env = readEnvFile(['ENABLE_VOICE_REPLY']);
  const enableVoiceReply = env.ENABLE_VOICE_REPLY === 'true';

  if (enableVoiceReply && this.edgeTTS) {
    try {
      // 生成语音
      const tempDir = path.join(STORE_DIR, 'temp');
      fs.mkdirSync(tempDir, { recursive: true });
      const mp3Path = path.join(tempDir, `reply_${Date.now()}.mp3`);
      const oggPath = path.join(tempDir, `reply_${Date.now()}.ogg`);

      const textForTTS = ASSISTANT_HAS_OWN_NUMBER ? text : text.replace(`${ASSISTANT_NAME}: `, '');
      await this.edgeTTS.synthesize(textForTTS, mp3Path);

      // 转换格式
      const { exec } = await import('child_process');
      const { promisify } = await import('util');
      const execAsync = promisify(exec);

      await execAsync(
        `ffmpeg -i "${mp3Path}" -c:a libopus -b:a 16k -vbr on -compression_level 10 -frame_duration 60 -application voip "${oggPath}"`
      );

      // 发送语音
      const audioBuffer = fs.readFileSync(oggPath);
      const sentMsg = await this.sock.sendMessage(jid, {
        audio: audioBuffer,
        mimetype: 'audio/ogg; codecs=opus',
        ptt: true,
      });

      // 记录消息 ID 防止循环
      if (sentMsg?.key?.id) {
        this.sentVoiceMessageIds.add(sentMsg.key.id);
        setTimeout(() => this.sentVoiceMessageIds.delete(sentMsg.key.id!), 5 * 60 * 1000);
      }

      logger.info({ jid, textLength: text.length, audioPath: oggPath }, 'Voice message sent');

      fs.unlinkSync(mp3Path);
      fs.unlinkSync(oggPath);
    } catch (voiceError: any) {
      // 降级为文字
      logger.warn({ error: voiceError.message, jid }, 'Voice reply failed, falling back to text');
      await this.sock.sendMessage(jid, { text: prefixed });
      logger.info({ jid, length: prefixed.length }, 'Text message sent');
    }
  } else {
    // 发送文字
    await this.sock.sendMessage(jid, { text: prefixed });
    logger.info({ jid, length: prefixed.length }, 'Message sent');
  }
} catch (err) {
  // 错误处理
  this.outgoingQueue.push({ jid, text: prefixed });
  logger.warn({ jid, err, queueSize: this.outgoingQueue.length }, 'Failed to send, message queued');
}
```

## 五、配置环境变量（2 分钟）

编辑 `.env` 文件，添加：

```bash
# 腾讯云 ASR 配置
TENCENT_SECRET_ID=你的SecretId
TENCENT_SECRET_KEY=你的SecretKey
TENCENT_REGION=ap-guangzhou

# Edge TTS 配置
EDGE_TTS_VOICE=zh-CN-XiaoxiaoNeural
EDGE_TTS_RATE=+0%
EDGE_TTS_VOLUME=+0%

# 语音回复模式（推荐使用智能模式）
VOICE_REPLY_MODE=auto              # auto/always/never/keyword
VOICE_REPLY_WITH_TEXT=true         # 语音时是否同时发送文字

# 向后兼容（已废弃，建议使用上面的新配置）
# ENABLE_VOICE_REPLY=true
```

**模式说明：**
- `auto`（推荐）：用户发文字→回文字，用户发语音→回语音+文字
- `always`：总是回复语音+文字
- `never`：总是只回复文字
- `keyword`：默认文字，用户说"只用语音"时才发语音

**用户控制关键词：**
- "只用语音" - 仅语音回复
- "只用文字" - 仅文字回复
- "语音和文字" - 双模式回复

详细说明见 `VOICE_REPLY_MODES.md`。

## 六、构建和重启（2 分钟）

```bash
# 构建
npm run build

# 同步环境变量到容器
mkdir -p data/env && cp .env data/env/env

# 重启服务
systemctl restart nanoclaw  # Linux
# 或
launchctl kickstart -k gui/$(id -u)/com.nanoclaw  # macOS
```

## 七、测试（1 分钟）

1. 在 WhatsApp 中发送语音消息
2. 查看日志确认工作正常：

```bash
tail -f logs/nanoclaw.log | grep -E "voice|Voice|TTS|ASR"
```

应该看到：
- `Processing voice message` - 检测到语音
- `Tencent ASR transcription successful` - 转录成功
- `Voice message transcribed` - 准备处理
- `Voice message sent` - 发送语音回复

## 常见问题

### 1. 语音识别失败

**检查凭证：**
```bash
grep TENCENT .env
```

**查看错误：**
```bash
tail -100 logs/nanoclaw.log | grep "Tencent ASR"
```

### 2. 语音无法播放

**检查 ffmpeg：**
```bash
ffmpeg -version
```

**检查音频格式：**
应该是 OGG Opus，mimetype 为 `audio/ogg; codecs=opus`

### 3. 死循环（bot 回复自己）

这个问题已通过消息 ID 追踪解决。如果仍然出现，检查：
```bash
grep sentVoiceMessageIds src/channels/whatsapp.ts
```

### 4. 自聊模式不工作

确保使用了消息 ID 追踪，而不是 `fromMe` 判断。

## 完整代码示例

完整的修改后的 `src/channels/whatsapp.ts` 文件可以参考：
`.claude/skills/add-tencent-voice/modify/src/channels/whatsapp.ts`

## 总结

总耗时：约 20-30 分钟

✅ 安装依赖
✅ 复制模块文件
✅ 修改 WhatsApp 通道
✅ 配置环境变量
✅ 构建和重启
✅ 测试验证

现在你的 NanoClaw 已经支持完整的语音交互功能！
