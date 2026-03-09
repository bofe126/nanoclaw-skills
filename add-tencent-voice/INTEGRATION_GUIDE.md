# 腾讯云语音交互集成指南

本文档详细说明如何将腾讯云 ASR（语音识别）和 Edge TTS（语音合成）集成到 NanoClaw。

## 前置条件

- NanoClaw 已安装并运行
- WhatsApp 通道已配置
- 腾讯云账号（已开通 ASR 服务）

## 步骤 2: 配置环境变量

在 `.env` 文件中添加：

```bash
# 腾讯云 ASR 配置
TENCENT_SECRET_ID=your_secret_id_here
TENCENT_SECRET_KEY=your_secret_key_here
TENCENT_REGION=ap-guangzhou

# Edge TTS 配置（可选）
EDGE_TTS_VOICE=zh-CN-XiaoxiaoNeural
EDGE_TTS_RATE=+0%
EDGE_TTS_VOLUME=+0%

# 启用语音回复
ENABLE_VOICE_REPLY=true
```

获取腾讯云密钥：
1. 登录腾讯云控制台
2. 访问 https://console.cloud.tencent.com/cam/capi
3. 创建或查看 SecretId 和 SecretKey

## 后续步骤

详细集成步骤请参考 SKILL.md 和 QUICK_START.md。
