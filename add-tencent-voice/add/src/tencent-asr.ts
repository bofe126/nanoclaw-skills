import * as tencentcloud from 'tencentcloud-sdk-nodejs';
import * as fs from 'fs';
import { logger } from './logger.js';

const AsrClient = tencentcloud.asr.v20190614.Client;

interface TencentASRConfig {
  secretId: string;
  secretKey: string;
  region?: string;
}

export class TencentASR {
  private client: any;

  constructor(config: TencentASRConfig) {
    const clientConfig = {
      credential: {
        secretId: config.secretId,
        secretKey: config.secretKey,
      },
      region: config.region || 'ap-guangzhou',
      profile: {
        httpProfile: {
          endpoint: 'asr.tencentcloudapi.com',
        },
      },
    };

    this.client = new AsrClient(clientConfig);
  }

  /**
   * Transcribe audio file using Tencent Cloud ASR
   * @param audioPath Path to audio file (supports wav, mp3, m4a, etc.)
   * @returns Transcribed text
   */
  async transcribe(audioPath: string): Promise<string> {
    try {
      // Read audio file and convert to base64
      const audioBuffer = fs.readFileSync(audioPath);
      const audioBase64 = audioBuffer.toString('base64');

      // Prepare request parameters
      const params = {
        EngineModelType: '16k_zh', // 16k Chinese model
        ChannelNum: 1,
        ResTextFormat: 0, // Plain text
        SourceType: 1, // Audio data
        Data: audioBase64,
        DataLen: audioBuffer.length,
      };

      logger.info('Sending audio to Tencent Cloud ASR', {
        audioSize: audioBuffer.length,
        audioPath,
      });

      // Call Tencent Cloud ASR API
      const response = await this.client.SentenceRecognition(params);

      if (response.Result) {
        logger.info('Tencent ASR transcription successful', {
          textLength: response.Result.length,
        });
        return response.Result;
      } else {
        logger.error('Tencent ASR returned empty result');
        throw new Error('Empty transcription result');
      }
    } catch (error: any) {
      logger.error('Tencent ASR transcription failed', {
        error: error.message,
        audioPath,
      });
      throw error;
    }
  }
}

/**
 * Create TencentASR instance from environment variables
 */
export function createTencentASR(): TencentASR | null {
  const secretId = process.env.TENCENT_SECRET_ID;
  const secretKey = process.env.TENCENT_SECRET_KEY;

  if (!secretId || !secretKey) {
    logger.warn('Tencent Cloud credentials not configured');
    return null;
  }

  return new TencentASR({
    secretId,
    secretKey,
    region: process.env.TENCENT_REGION || 'ap-guangzhou',
  });
}
