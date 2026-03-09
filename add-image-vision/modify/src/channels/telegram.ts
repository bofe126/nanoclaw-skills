import { Bot } from 'grammy';
import fs from 'fs';
import path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';

import { ASSISTANT_NAME, TRIGGER_PATTERN, STORE_DIR, GROUPS_DIR } from '../config.js';
import { readEnvFile } from '../env.js';
import { createTencentASR } from '../tencent-asr.js';
import { createEdgeTTS } from '../edge-tts.js';
import { logger } from '../logger.js';
import { registerChannel, ChannelOpts } from './registry.js';
import { processImage } from '../image.js';
import {
  Channel,
  OnChatMetadata,
  OnInboundMessage,
  RegisteredGroup,
} from '../types.js';

export interface TelegramChannelOpts {
  onMessage: OnInboundMessage;
  onChatMetadata: OnChatMetadata;
  registeredGroups: () => Record<string, RegisteredGroup>;
}

export class TelegramChannel implements Channel {
  name = 'telegram';

  private bot: Bot | null = null;
  private opts: TelegramChannelOpts;
  private botToken: string;
  private tencentASR = createTencentASR();
  private edgeTTS = createEdgeTTS();
  private sentVoiceMessageIds = new Set<string>();

  constructor(botToken: string, opts: TelegramChannelOpts) {
    this.botToken = botToken;
    this.opts = opts;
  }

  async connect(): Promise<void> {
    this.bot = new Bot(this.botToken);

    // Command to get chat ID (useful for registration)
    this.bot.command('chatid', (ctx) => {
      const chatId = ctx.chat.id;
      const chatType = ctx.chat.type;
      const chatName =
        chatType === 'private'
          ? ctx.from?.first_name || 'Private'
          : (ctx.chat as any).title || 'Unknown';

      ctx.reply(
        `Chat ID: \`tg:${chatId}\`\nName: ${chatName}\nType: ${chatType}`,
        { parse_mode: 'Markdown' },
      );
    });

    // Command to check bot status
    this.bot.command('ping', (ctx) => {
      ctx.reply(`${ASSISTANT_NAME} is online.`);
    });

    this.bot.on('message:text', async (ctx) => {
      // Skip commands
      if (ctx.message.text.startsWith('/')) return;

      const chatJid = `tg:${ctx.chat.id}`;
      let content = ctx.message.text;
      const timestamp = new Date(ctx.message.date * 1000).toISOString();
      const senderName =
        ctx.from?.first_name ||
        ctx.from?.username ||
        ctx.from?.id.toString() ||
        'Unknown';
      const sender = ctx.from?.id.toString() || '';
      const msgId = ctx.message.message_id.toString();

      // Determine chat name
      const chatName =
        ctx.chat.type === 'private'
          ? senderName
          : (ctx.chat as any).title || chatJid;

      // Translate Telegram @bot_username mentions into TRIGGER_PATTERN format.
      // Telegram @mentions (e.g., @andy_ai_bot) won't match TRIGGER_PATTERN
      // (e.g., ^@Andy\b), so we prepend the trigger when the bot is @mentioned.
      const botUsername = ctx.me?.username?.toLowerCase();
      if (botUsername) {
        const entities = ctx.message.entities || [];
        const isBotMentioned = entities.some((entity) => {
          if (entity.type === 'mention') {
            const mentionText = content
              .substring(entity.offset, entity.offset + entity.length)
              .toLowerCase();
            return mentionText === `@${botUsername}`;
          }
          return false;
        });
        if (isBotMentioned && !TRIGGER_PATTERN.test(content)) {
          content = `@${ASSISTANT_NAME} ${content}`;
        }
      }

      // Store chat metadata for discovery
      const isGroup =
        ctx.chat.type === 'group' || ctx.chat.type === 'supergroup';
      this.opts.onChatMetadata(
        chatJid,
        timestamp,
        chatName,
        'telegram',
        isGroup,
      );

      // Only deliver full message for registered groups
      const group = this.opts.registeredGroups()[chatJid];
      if (!group) {
        logger.debug(
          { chatJid, chatName },
          'Message from unregistered Telegram chat',
        );
        return;
      }

      // Deliver message — startMessageLoop() will pick it up
      this.opts.onMessage(chatJid, {
        id: msgId,
        chat_jid: chatJid,
        sender,
        sender_name: senderName,
        content,
        timestamp,
        is_from_me: false,
      });

      logger.info(
        { chatJid, chatName, sender: senderName },
        'Telegram message stored',
      );
    });

    // Handle non-text messages with placeholders so the agent knows something was sent
    const storeNonText = (ctx: any, placeholder: string) => {
      const chatJid = `tg:${ctx.chat.id}`;
      const group = this.opts.registeredGroups()[chatJid];
      if (!group) return;

      const timestamp = new Date(ctx.message.date * 1000).toISOString();
      const senderName =
        ctx.from?.first_name ||
        ctx.from?.username ||
        ctx.from?.id?.toString() ||
        'Unknown';
      const caption = ctx.message.caption ? ` ${ctx.message.caption}` : '';

      const isGroup =
        ctx.chat.type === 'group' || ctx.chat.type === 'supergroup';
      this.opts.onChatMetadata(
        chatJid,
        timestamp,
        undefined,
        'telegram',
        isGroup,
      );
      this.opts.onMessage(chatJid, {
        id: ctx.message.message_id.toString(),
        chat_jid: chatJid,
        sender: ctx.from?.id?.toString() || '',
        sender_name: senderName,
        content: `${placeholder}${caption}`,
        timestamp,
        is_from_me: false,
      });
    };

    // Photo handler with image processing
    this.bot.on('message:photo', async (ctx) => {
      const chatJid = `tg:${ctx.chat.id}`;
      const group = this.opts.registeredGroups()[chatJid];
      if (!group) return;

      try {
        logger.info({ chatJid }, 'Processing Telegram photo');

        // Get the largest photo size
        const photos = ctx.message.photo;
        const largestPhoto = photos[photos.length - 1];

        // Download photo file
        const file = await ctx.api.getFile(largestPhoto.file_id);
        const fileUrl = `https://api.telegram.org/file/bot${this.botToken}/${file.file_path}`;

        // Download to buffer
        const https = await import('https');
        const chunks: Buffer[] = [];
        await new Promise<void>((resolve, reject) => {
          https.default.get(fileUrl, (response) => {
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => resolve());
            response.on('error', reject);
          }).on('error', reject);
        });
        const buffer = Buffer.concat(chunks);

        // Process image
        const groupDir = path.join(GROUPS_DIR, group.folder);
        const caption = ctx.message.caption || '';
        const result = await processImage(buffer, groupDir, caption);

        let content = '[Photo]';
        if (result) {
          content = result.content;
        }

        // Store message
        const timestamp = new Date(ctx.message.date * 1000).toISOString();
        const senderName =
          ctx.from?.first_name ||
          ctx.from?.username ||
          ctx.from?.id?.toString() ||
          'Unknown';
        const isGroup =
          ctx.chat.type === 'group' || ctx.chat.type === 'supergroup';

        this.opts.onChatMetadata(
          chatJid,
          timestamp,
          undefined,
          'telegram',
          isGroup,
        );
        this.opts.onMessage(chatJid, {
          id: ctx.message.message_id.toString(),
          chat_jid: chatJid,
          sender: ctx.from?.id?.toString() || '',
          sender_name: senderName,
          content,
          timestamp,
          is_from_me: false,
        });

        logger.info({ chatJid, hasImage: !!result }, 'Telegram photo processed');
      } catch (error: any) {
        logger.error(
          { error: error.message, chatJid },
          'Failed to process Telegram photo',
        );
        storeNonText(ctx, '[Photo - 处理失败]');
      }
    });
    this.bot.on('message:video', (ctx) => storeNonText(ctx, '[Video]'));

    // Voice message handler with transcription
    this.bot.on('message:voice', async (ctx) => {
      const chatJid = `tg:${ctx.chat.id}`;
      const group = this.opts.registeredGroups()[chatJid];
      if (!group) return;

      const msgId = ctx.message.message_id.toString();

      // Skip bot's own voice messages
      if (this.sentVoiceMessageIds.has(msgId)) {
        return;
      }

      try {
        logger.info({ chatJid }, 'Processing Telegram voice message');

        // Download voice file
        const file = await ctx.getFile();
        const fileUrl = `https://api.telegram.org/file/bot${this.botToken}/${file.file_path}`;

        // Save to temporary file
        const tempDir = path.join(STORE_DIR, 'temp');
        fs.mkdirSync(tempDir, { recursive: true });
        const tempPath = path.join(tempDir, `tg_voice_${Date.now()}.ogg`);

        // Download file
        const https = await import('https');
        const fileStream = fs.createWriteStream(tempPath);
        await new Promise<void>((resolve, reject) => {
          https.default.get(fileUrl, (response) => {
            response.pipe(fileStream);
            fileStream.on('finish', () => {
              fileStream.close();
              resolve();
            });
          }).on('error', reject);
        });

        // Transcribe
        let content = '[语音消息]';
        if (this.tencentASR) {
          const transcript = await this.tencentASR.transcribe(tempPath);
          content = `[语音消息: ${transcript}]`;
          logger.info(
            { chatJid, transcriptLength: transcript.length },
            'Telegram voice message transcribed',
          );
        } else {
          logger.warn('Tencent ASR not configured');
          content = '[语音消息 - 转录服务未配置]';
        }

        // Clean up
        fs.unlinkSync(tempPath);

        // Store message
        const timestamp = new Date(ctx.message.date * 1000).toISOString();
        const senderName =
          ctx.from?.first_name ||
          ctx.from?.username ||
          ctx.from?.id?.toString() ||
          'Unknown';
        const isGroup =
          ctx.chat.type === 'group' || ctx.chat.type === 'supergroup';

        this.opts.onChatMetadata(
          chatJid,
          timestamp,
          undefined,
          'telegram',
          isGroup,
        );
        this.opts.onMessage(chatJid, {
          id: msgId,
          chat_jid: chatJid,
          sender: ctx.from?.id?.toString() || '',
          sender_name: senderName,
          content,
          timestamp,
          is_from_me: false,
        });
      } catch (error: any) {
        logger.error(
          { error: error.message, chatJid },
          'Failed to transcribe Telegram voice message',
        );
        storeNonText(ctx, '[语音消息 - 转录失败]');
      }
    });
    this.bot.on('message:audio', (ctx) => storeNonText(ctx, '[Audio]'));
    this.bot.on('message:document', (ctx) => {
      const name = ctx.message.document?.file_name || 'file';
      storeNonText(ctx, `[Document: ${name}]`);
    });
    this.bot.on('message:sticker', (ctx) => {
      const emoji = ctx.message.sticker?.emoji || '';
      storeNonText(ctx, `[Sticker ${emoji}]`);
    });
    this.bot.on('message:location', (ctx) => storeNonText(ctx, '[Location]'));
    this.bot.on('message:contact', (ctx) => storeNonText(ctx, '[Contact]'));

    // Handle errors gracefully
    this.bot.catch((err) => {
      logger.error({ err: err.message }, 'Telegram bot error');
    });

    // Start polling — returns a Promise that resolves when started
    return new Promise<void>((resolve) => {
      this.bot!.start({
        onStart: (botInfo) => {
          logger.info(
            { username: botInfo.username, id: botInfo.id },
            'Telegram bot connected',
          );
          console.log(`\n  Telegram bot: @${botInfo.username}`);
          console.log(
            `  Send /chatid to the bot to get a chat's registration ID\n`,
          );
          resolve();
        },
      });
    });
  }

  async sendMessage(jid: string, text: string): Promise<void> {
    if (!this.bot) {
      logger.warn('Telegram bot not initialized');
      return;
    }

    try {
      const numericId = jid.replace(/^tg:/, '');
      const envVars = readEnvFile(['ENABLE_VOICE_REPLY']);
      const enableVoiceReply = envVars.ENABLE_VOICE_REPLY === 'true';

      if (enableVoiceReply && this.edgeTTS) {
        try {
          // Generate voice reply
          const tempDir = path.join(STORE_DIR, 'temp');
          fs.mkdirSync(tempDir, { recursive: true });
          const mp3Path = path.join(tempDir, `tg_reply_${Date.now()}.mp3`);
          const oggPath = path.join(tempDir, `tg_reply_${Date.now()}.ogg`);

          await this.edgeTTS.synthesize(text, mp3Path);

          // Convert to OGG Opus
          const execAsync = promisify(exec);
          try {
            await execAsync(
              `ffmpeg -i "${mp3Path}" -c:a libopus -b:a 16k -vbr on -compression_level 10 -frame_duration 60 -application voip "${oggPath}"`,
            );

            // Send voice message
            const { InputFile } = await import('grammy');
            const sentMsg = await this.bot.api.sendVoice(
              numericId,
              new InputFile(oggPath),
            );

            // Track message ID
            if (sentMsg?.message_id) {
              this.sentVoiceMessageIds.add(sentMsg.message_id.toString());
              setTimeout(
                () => {
                  this.sentVoiceMessageIds.delete(
                    sentMsg.message_id.toString(),
                  );
                },
                5 * 60 * 1000,
              );
            }

            logger.info(
              { jid, textLength: text.length, audioPath: oggPath },
              'Telegram voice message sent',
            );

            fs.unlinkSync(mp3Path);
            fs.unlinkSync(oggPath);
          } catch (ffmpegError: any) {
            // Fallback to MP3
            logger.warn(
              { error: ffmpegError.message },
              'FFmpeg conversion failed, trying MP3',
            );

            const { InputFile } = await import('grammy');
            const sentMsg = await this.bot.api.sendVoice(
              numericId,
              new InputFile(mp3Path),
            );

            if (sentMsg?.message_id) {
              this.sentVoiceMessageIds.add(sentMsg.message_id.toString());
              setTimeout(
                () => {
                  this.sentVoiceMessageIds.delete(
                    sentMsg.message_id.toString(),
                  );
                },
                5 * 60 * 1000,
              );
            }

            logger.info(
              { jid, textLength: text.length, audioPath: mp3Path },
              'Telegram voice message sent (MP3)',
            );

            fs.unlinkSync(mp3Path);
          }
        } catch (voiceError: any) {
          // Fallback to text
          logger.warn(
            { error: voiceError.message, jid },
            'Voice reply failed, falling back to text',
          );
          await this.sendTextMessage(numericId, text);
        }
      } else {
        // Send text message
        await this.sendTextMessage(numericId, text);
      }
    } catch (err) {
      logger.error({ jid, err }, 'Failed to send Telegram message');
    }
  }

  private async sendTextMessage(
    numericId: string,
    text: string,
  ): Promise<void> {
    // Telegram has a 4096 character limit per message — split if needed
    const MAX_LENGTH = 4096;
    if (text.length <= MAX_LENGTH) {
      await this.bot!.api.sendMessage(numericId, text);
      logger.info({ length: text.length }, 'Telegram text message sent');
    } else {
      for (let i = 0; i < text.length; i += MAX_LENGTH) {
        await this.bot!.api.sendMessage(
          numericId,
          text.slice(i, i + MAX_LENGTH),
        );
      }
      logger.info(
        {
          length: text.length,
          chunks: Math.ceil(text.length / MAX_LENGTH),
        },
        'Telegram text message sent (chunked)',
      );
    }
  }

  isConnected(): boolean {
    return this.bot !== null;
  }

  ownsJid(jid: string): boolean {
    return jid.startsWith('tg:');
  }

  async disconnect(): Promise<void> {
    if (this.bot) {
      this.bot.stop();
      this.bot = null;
      logger.info('Telegram bot stopped');
    }
  }

  async setTyping(jid: string, isTyping: boolean): Promise<void> {
    if (!this.bot || !isTyping) return;
    try {
      const numericId = jid.replace(/^tg:/, '');
      await this.bot.api.sendChatAction(numericId, 'typing');
    } catch (err) {
      logger.debug({ jid, err }, 'Failed to send Telegram typing indicator');
    }
  }
}

registerChannel('telegram', (opts: ChannelOpts) => {
  const envVars = readEnvFile(['TELEGRAM_BOT_TOKEN']);
  const token =
    process.env.TELEGRAM_BOT_TOKEN || envVars.TELEGRAM_BOT_TOKEN || '';
  if (!token) {
    logger.warn('Telegram: TELEGRAM_BOT_TOKEN not set');
    return null;
  }
  return new TelegramChannel(token, opts);
});
