import { Injectable } from '@nestjs/common';
import { fal, Result } from '@fal-ai/client';

import { basename } from 'path';
import archiver from 'archiver';
import { Writable } from 'stream';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';

export class InMemoryWritableStream extends Writable {
  public chunks: Buffer[] = [];

  constructor(options?: any) {
    super(options);
  }

  override _write(chunk: Buffer, encoding: string, callback: any): void {
    this.chunks.push(chunk);
    callback();
  }

  getBuffer(): Buffer {
    return Buffer.concat(this.chunks);
  }
}

async function downloadFileStream(url: string) {
  const response = await fetch(url);
  return Buffer.from(await response.arrayBuffer());
}

async function createZipFromUrls(urls: string[]) {
  // eslint-disable-next-line no-async-promise-executor
  return new Promise<InMemoryWritableStream>(async (resolve, reject) => {
    // Create a file to stream archive data to.
    const output = new InMemoryWritableStream();
    const archive = archiver('zip', {
      zlib: { level: 9 }, // Maximum compression
    });

    // Listen for all archive data to be written
    output.on('close', () => {
      console.log(
        `ZIP file created successfully. Total size: ${archive.pointer()} bytes`
      );
      resolve(output);
    });

    // Handle errors on the output stream
    output.on('error', (err) => {
      console.error('Error with output stream:', err);
      reject(err);
    });

    // Pipe archive data to the file
    archive.pipe(output);

    for (const [index, url] of urls.entries()) {
      try {
        console.log(url);
        // Extract a filename from the URL
        const urlObj = new URL(url);
        let filename = basename(urlObj.pathname);

        // Handle cases where the URL doesn't have a pathname or filename
        if (!filename) {
          filename = `file-${Date.now()}-${index}`;
        }

        console.log(`Adding ${filename} to ZIP...`);
        const fileStream = (await downloadFileStream(url))!;

        // Append the file stream to the archive with the specified filename
        archive.append(fileStream, { name: filename });
      } catch (err) {
        console.error(`Failed to add ${url} to ZIP:`, err);
        // Optionally, you can choose to continue or reject the entire process
        // For this example, we'll continue with other files
      }
    }

    // Finalize the archive (i.e., finish the ZIP file)
    await archive.finalize();
  });
}

fal.config({
  credentials:
    process.env.FAL_KEY ||
    '00000000-0000-0000-0000-000000000000:0000000000000000000000000000000',
});

@Injectable()
export class Replicate {
  private storage = UploadFactory.createStorage();
  async generate(prompt: string, url: string) {
    const result = await fal.subscribe('fal-ai/flux-lora', {
      input: {
        prompt,
        loras: [
          {
            path: url,
            scale: 1,
          },
        ],
      },
    });

    return result.data.images[0].url;
  }

  async start(toolId: string, orgId: string, inputImagesUrl: string[]) {
    const zip = await createZipFromUrls(inputImagesUrl);
    const buffer = zip.getBuffer();

    const multerFile: Express.Multer.File = {
      fieldname: 'file', // You can customize the field name as needed
      originalname: 'input.zip',
      mimetype: 'application/zip',
      encoding: '7bit',
      size: buffer.length,
      buffer: buffer,
      destination: undefined as any,
      filename: undefined as any,
      path: undefined as any,
      stream: undefined as any,
    };

    const value = (await this.storage.uploadFile(multerFile)).path;
    return this.trainLoRa(toolId, orgId, value);
  }

  async trainLoRa(toolId: string, orgId: string, inputImagesUrl: string) {
    return fal.subscribe('fal-ai/flux-lora-portrait-trainer', {
      priority: 'normal',
      input: {
        images_data_url: inputImagesUrl,
        steps: 2000,
        learning_rate: 0.00009,
        trigger_phrase: 'POSTIZ',
      },
      logs: true,
    });
  }
}
