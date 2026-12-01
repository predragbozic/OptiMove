import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import sharp from "sharp";

export const MAX_PROGRAM_COVER_BYTES = 5 * 1024 * 1024;
const imageFormats = new Set(["jpeg", "png", "webp"]);
const keyPattern = /^builder-covers\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.webp$/i;


export async function normalizeProgramCover(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_PROGRAM_COVER_BYTES) return null;
  try {
    const image = sharp(bytes, { limitInputPixels: 24_000_000 });
    const metadata = await image.metadata();
    if (!imageFormats.has(metadata.format) || (metadata.pages ?? 1) !== 1) return null;
    return await image.rotate().resize(1280, 1280, { fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
  } catch {
    return null;
  }
}

export function createProgramCoverStore(env = process.env) {
  const { PROGRAM_COVER_R2_ACCOUNT_ID: accountId, PROGRAM_COVER_R2_ACCESS_KEY_ID: accessKeyId,
    PROGRAM_COVER_R2_SECRET_ACCESS_KEY: secretAccessKey, PROGRAM_COVER_R2_BUCKET: bucket } = env;
  const expectedBucket = env.NODE_ENV === "production" ? "optimove-builder-covers" : "optimove-builder-covers-test";
  if (!/^[a-f\d]{32}$/i.test(accountId ?? "") || !accessKeyId || !secretAccessKey || bucket !== expectedBucket) return null;

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
    maxAttempts: 2,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  function address(key) {
    if (!keyPattern.test(key)) throw new TypeError("Invalid program cover key");
    return { Bucket: bucket, Key: key };
  }
  async function send(command) {
    return client.send(command, { abortSignal: AbortSignal.timeout(10_000) });
  }
  return {
    async put(key, bytes) {
      await send(new PutObjectCommand({
        ...address(key), Body: bytes, ContentType: "image/webp", IfNoneMatch: "*",
      }));
    },
    async removeUncommitted(key) {
      await send(new DeleteObjectCommand(address(key)));
    },
    async get(key) {
      try {
        const result = await send(new GetObjectCommand(address(key)));
        return Buffer.from(await result.Body.transformToByteArray());
      } catch (error) {
        if (error.name === "NoSuchKey" || error.$metadata?.httpStatusCode === 404) return null;
        throw error;
      }
    },
  };
}
