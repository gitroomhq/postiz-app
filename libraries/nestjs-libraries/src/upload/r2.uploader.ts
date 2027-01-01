import {
  UploadPartCommand,
  S3Client,
  ListPartsCommand,
  CreateMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Request, Response } from 'express';
import crypto from 'crypto';
import path from 'path';
import { makeSecureId } from '@gitroom/nestjs-libraries/services/make.secure.id';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { fileTypeFromBuffer } = require('file-type');

const ALLOWED_EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.mp4': 'video/mp4',
};

// Multipart uploads go through the normalizer, so they may also carry
// QuickTime, which it turns into an mp4; simple uploads never do
function multipartExtToMime(): Record<string, string> {
  return {
    ...ALLOWED_EXT_TO_MIME,
    ...(UploadFactory.processorEnabled() ? { '.mov': 'video/quicktime' } : {}),
  };
}

function normalizeExtension(filename: string): string | null {
  const ext = path.extname(filename || '').toLowerCase();
  return multipartExtToMime()[ext] ? ext : null;
}

// The three checks of every multipart call. One that reaches the storage
// without an upload id or a part number is a plain PUT, DELETE or GET of the
// key, so both are required, and the key has to be one createMultipartUpload
// made
function isUploadKey(key: unknown): key is string {
  return (
    typeof key === 'string' &&
    /^[A-Za-z0-9]{20}\.[a-z0-9]+$/.test(key) &&
    !!normalizeExtension(key)
  );
}

function isUploadId(uploadId: unknown): uploadId is string {
  return typeof uploadId === 'string' && uploadId.length > 0;
}

function isPartNumber(partNumber: unknown): partNumber is number {
  return (
    typeof partNumber === 'number' &&
    Number.isInteger(partNumber) &&
    partNumber >= 1 &&
    partNumber <= 10000
  );
}

const {
  CLOUDFLARE_ACCOUNT_ID,
  CLOUDFLARE_ACCESS_KEY,
  CLOUDFLARE_SECRET_ACCESS_KEY,
  CLOUDFLARE_BUCKETNAME,
  CLOUDFLARE_BUCKET_URL,
} = process.env;

const R2 = new S3Client({
  region: 'auto',
  endpoint: `https://${CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: CLOUDFLARE_ACCESS_KEY!,
    secretAccessKey: CLOUDFLARE_SECRET_ACCESS_KEY!,
  },
});

// Function to generate a random string
function generateRandomString() {
  return makeSecureId(20);
}

// An upload belongs to the organization that started it: the key is remembered
// with the organization for a day, and every later step asks for it
function uploadOwner(key: string) {
  return `upload:${key}`;
}

async function isOwnUpload(orgId: string, key: string) {
  return (await ioRedis.get(uploadOwner(key))) === orgId;
}

export default async function handleR2Upload(
  endpoint: string,
  req: Request,
  res: Response,
  orgId: string
) {
  switch (endpoint) {
    case 'create-multipart-upload':
      return createMultipartUpload(req, res, orgId);
    case 'prepare-upload-parts':
      return prepareUploadParts(req, res, orgId);
    case 'complete-multipart-upload':
      return completeMultipartUpload(req, res, orgId);
    case 'list-parts':
      return listParts(req, res, orgId);
    case 'abort-multipart-upload':
      return abortMultipartUpload(req, res, orgId);
    case 'sign-part':
      return signPart(req, res, orgId);
  }
  return res.status(404).end();
}

export async function simpleUpload(
  data: Buffer,
  originalFilename: string,
  _contentType: string
) {
  const detected = await fileTypeFromBuffer(data);
  if (!detected || !Object.values(ALLOWED_EXT_TO_MIME).includes(detected.mime)) {
    throw new Error('Unsupported file type.');
  }
  const fileExtension = `.${detected.ext}`;
  const safeContentType = detected.mime;
  const randomFilename = generateRandomString() + fileExtension;

  const params = {
    Bucket: CLOUDFLARE_BUCKETNAME,
    Key: randomFilename,
    Body: data,
    ContentType: safeContentType,
  };

  const command = new PutObjectCommand({ ...params });
  await R2.send(command);

  return CLOUDFLARE_BUCKET_URL + '/' + randomFilename;
}

export async function createMultipartUpload(
  req: Request,
  res: Response,
  orgId: string
) {
  const { file, fileHash } = req.body;
  const safeExt = normalizeExtension(file?.name || '');
  if (!safeExt) {
    return res.status(400).json({ message: 'Unsupported file type.' });
  }
  const safeContentType = multipartExtToMime()[safeExt];
  const randomFilename = generateRandomString() + safeExt;

  try {
    const params = {
      Bucket: CLOUDFLARE_BUCKETNAME,
      Key: `${randomFilename}`,
      ContentType: safeContentType,
      Metadata: {
        'x-amz-meta-file-hash': fileHash,
      },
    };

    const command = new CreateMultipartUploadCommand({ ...params });
    await ioRedis.set(uploadOwner(randomFilename), orgId, 'EX', 86400);
    const response = await R2.send(command);
    return res.status(200).json({
      uploadId: response.UploadId,
      key: response.Key,
    });
  } catch (err) {
    console.log('Error', err);
    return res.status(500).json({ source: { status: 500 } });
  }
}

export async function prepareUploadParts(
  req: Request,
  res: Response,
  orgId: string
) {
  const { partData } = req.body;

  const parts = partData?.parts;
  if (
    !isUploadKey(partData?.key) ||
    !isUploadId(partData?.uploadId) ||
    !Array.isArray(parts) ||
    parts.some((part) => !isPartNumber(Number(part?.number))) ||
    !(await isOwnUpload(orgId, partData.key))
  ) {
    return res.status(400).json({ message: 'Invalid upload.' });
  }

  const response = {
    presignedUrls: {},
  };

  for (const part of parts) {
    try {
      const params = {
        Bucket: CLOUDFLARE_BUCKETNAME,
        Key: partData.key,
        PartNumber: Number(part.number),
        UploadId: partData.uploadId,
      };
      const command = new UploadPartCommand({ ...params });
      const url = await getSignedUrl(R2, command, { expiresIn: 3600 });

      // @ts-ignore
      response.presignedUrls[part.number] = url;
    } catch (err) {
      console.log('Error', err);
      return res.status(500).json(err);
    }
  }

  return res.status(200).json(response);
}

export async function listParts(
  req: Request,
  res: Response,
  orgId: string
) {
  const { key, uploadId } = req.body;
  if (
    !isUploadKey(key) ||
    !isUploadId(uploadId) ||
    !(await isOwnUpload(orgId, key))
  ) {
    return res.status(400).json({ message: 'Invalid upload.' });
  }

  try {
    const params = {
      Bucket: CLOUDFLARE_BUCKETNAME,
      Key: key,
      UploadId: uploadId,
    };
    const command = new ListPartsCommand({ ...params });
    const response = await R2.send(command);

    return res.status(200).json(response['Parts']);
  } catch (err) {
    console.log('Error', err);
    return res.status(500).json(err);
  }
}

export async function completeMultipartUpload(
  req: Request,
  res: Response,
  orgId: string
) {
  const { key, uploadId, parts } = req.body;
  if (
    !isUploadKey(key) ||
    !isUploadId(uploadId) ||
    !Array.isArray(parts) ||
    !(await isOwnUpload(orgId, key))
  ) {
    return res.status(400).json({ message: 'Invalid upload.' });
  }

  try {
    const command = new CompleteMultipartUploadCommand({
      Bucket: CLOUDFLARE_BUCKETNAME,
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: parts },
    });
    const response = await R2.send(command);

    // isUploadKey already checked that the extension is an allowed one
    const safeExt = normalizeExtension(key)!;
    const expectedMime = multipartExtToMime()[safeExt];

    const head = await R2.send(
      new GetObjectCommand({
        Bucket: CLOUDFLARE_BUCKETNAME,
        Key: key,
        Range: 'bytes=0-4100',
      })
    );
    const chunks: Buffer[] = [];
    // @ts-ignore
    for await (const chunk of head.Body as AsyncIterable<Buffer>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const prefix = Buffer.concat(chunks);
    const detected = await fileTypeFromBuffer(prefix);

    // .mov and .mp4 are the same ISO BMFF family: a .mov with an ISO brand
    // sniffs as video/mp4 and a QuickTime-brand file is often named .mp4.
    // The normalizer reads both and always writes an mp4, so accept both
    // for either extension whenever it is on; without it .mp4 stays strict.
    const acceptedMimes =
      UploadFactory.processorEnabled() &&
      (safeExt === '.mov' || safeExt === '.mp4')
        ? ['video/quicktime', 'video/mp4']
        : [expectedMime];
    if (!detected || !acceptedMimes.includes(detected.mime)) {
      await R2.send(
        new DeleteObjectCommand({ Bucket: CLOUDFLARE_BUCKETNAME, Key: key })
      );
      return res
        .status(400)
        .json({ message: 'File contents do not match declared type.' });
    }

    response.Location =
      process.env.CLOUDFLARE_BUCKET_URL +
      '/' +
      response?.Location?.split('/').at(-1);
    return response;
  } catch (err) {
    console.log('Error', err);
    return res.status(500).json(err);
  }
}

export async function abortMultipartUpload(
  req: Request,
  res: Response,
  orgId: string
) {
  const { key, uploadId } = req.body;
  if (
    !isUploadKey(key) ||
    !isUploadId(uploadId) ||
    !(await isOwnUpload(orgId, key))
  ) {
    return res.status(400).json({ message: 'Invalid upload.' });
  }

  try {
    const params = {
      Bucket: CLOUDFLARE_BUCKETNAME,
      Key: key,
      UploadId: uploadId,
    };
    const command = new AbortMultipartUploadCommand({ ...params });
    const response = await R2.send(command);

    return res.status(200).json(response);
  } catch (err) {
    console.log('Error', err);
    return res.status(500).json(err);
  }
}

export async function signPart(
  req: Request,
  res: Response,
  orgId: string
) {
  const { key, uploadId } = req.body;
  const partNumber = parseInt(req.body.partNumber);
  if (
    !isUploadKey(key) ||
    !isUploadId(uploadId) ||
    !isPartNumber(partNumber) ||
    !(await isOwnUpload(orgId, key))
  ) {
    return res.status(400).json({ message: 'Invalid upload.' });
  }

  const params = {
    Bucket: CLOUDFLARE_BUCKETNAME,
    Key: key,
    PartNumber: partNumber,
    UploadId: uploadId,
    Expires: 3600,
  };

  const command = new UploadPartCommand({ ...params });
  const url = await getSignedUrl(R2, command, { expiresIn: 3600 });

  return res.status(200).json({
    url: url,
  });
}
