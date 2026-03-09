import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from './logger.js';

const execAsync = promisify(exec);

export interface EdgeTTSOptions {
  voice?: string; // Voice name, e.g., 'zh-CN-XiaoxiaoNeural'
  rate?: string; // Speech rate, e.g., '+0%', '-10%', '+20%'
  volume?: string; // Volume, e.g., '+0%', '-10%', '+20%'
}

export class EdgeTTS {
  private voice: string;
  private rate: string;
  private volume: string;

  constructor(options: EdgeTTSOptions = {}) {
    this.voice = options.voice || 'zh-CN-XiaoxiaoNeural'; // Default Chinese female voice
    this.rate = options.rate || '+0%';
    this.volume = options.volume || '+0%';
  }

  /**
   * Generate speech from text using Edge TTS
   * @param text Text to convert to speech
   * @param outputPath Output audio file path (mp3)
   * @returns Path to generated audio file
   */
  async synthesize(text: string, outputPath: string): Promise<string> {
    try {
      // Ensure output directory exists
      const outputDir = path.dirname(outputPath);
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }

      // Build edge-tts command
      const command = `edge-tts --voice "${this.voice}" --rate="${this.rate}" --volume="${this.volume}" --text "${text.replace(/"/g, '\\"')}" --write-media "${outputPath}"`;

      logger.info('Generating speech with Edge TTS', {
        textLength: text.length,
        voice: this.voice,
        outputPath,
      });

      // Execute edge-tts command
      await execAsync(command);

      // Verify output file exists
      if (!fs.existsSync(outputPath)) {
        throw new Error('Edge TTS failed to generate audio file');
      }

      const stats = fs.statSync(outputPath);
      logger.info('Edge TTS synthesis successful', {
        audioSize: stats.size,
        outputPath,
      });

      return outputPath;
    } catch (error: any) {
      logger.error('Edge TTS synthesis failed', {
        error: error.message,
        text: text.substring(0, 100),
      });
      throw error;
    }
  }

  /**
   * List available voices
   */
  static async listVoices(): Promise<string[]> {
    try {
      const { stdout } = await execAsync('edge-tts --list-voices');
      return stdout.split('\n').filter((line) => line.trim());
    } catch (error: any) {
      logger.error('Failed to list Edge TTS voices', { error: error.message });
      return [];
    }
  }
}

/**
 * Create EdgeTTS instance from environment variables
 */
export function createEdgeTTS(): EdgeTTS {
  return new EdgeTTS({
    voice: process.env.EDGE_TTS_VOICE || 'zh-CN-XiaoxiaoNeural',
    rate: process.env.EDGE_TTS_RATE || '+0%',
    volume: process.env.EDGE_TTS_VOLUME || '+0%',
  });
}
