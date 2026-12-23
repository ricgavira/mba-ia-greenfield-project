import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  NoSuchUpload,
  NotFound,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import type { ListPartsCommandOutput } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import storageConfig from '../config/storage.config';

export interface StoredPart {
  partNumber: number;
  sizeBytes: number;
  etag: string;
}

export interface PresignedGetOptions {
  expiresInSeconds: number;
  contentDisposition?: string;
}

/** The multipart upload no longer exists (completed, aborted or expired). */
export class MultipartUploadNotFoundError extends Error {}

/** A part other than the last one is smaller than the S3 minimum (5 MiB). */
export class MultipartPartTooSmallError extends Error {}

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly bucket: string;
  /** Talks to the storage from inside the Docker network. */
  private readonly client: S3Client;
  /** Only signs URLs for clients: the signature includes the host they use. */
  private readonly publicSigner: S3Client;

  constructor(
    @Inject(storageConfig.KEY)
    config: ConfigType<typeof storageConfig>,
  ) {
    const buildClient = (endpoint: string) =>
      new S3Client({
        endpoint,
        region: config.region,
        forcePathStyle: true,
        credentials: {
          accessKeyId: config.accessKey,
          secretAccessKey: config.secretKey,
        },
        // Default CRC32 checksums would force every client of a presigned
        // part URL to send checksum headers.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });

    this.bucket = config.bucket;
    this.client = buildClient(config.endpoint);
    this.publicSigner = buildClient(config.publicEndpoint);
  }

  async onModuleInit(): Promise<void> {
    await this.ensureBucket();
  }

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    if (!UploadId) throw new Error('Storage did not return an upload id');
    return UploadId;
  }

  async presignUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresInSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicSigner,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  async listParts(key: string, uploadId: string): Promise<StoredPart[]> {
    const parts: StoredPart[] = [];
    let marker: string | undefined;
    do {
      let page: ListPartsCommandOutput;
      try {
        page = await this.client.send(
          new ListPartsCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            PartNumberMarker: marker,
          }),
        );
      } catch (err) {
        throw this.translateUploadError(err);
      }
      for (const part of page.Parts ?? []) {
        parts.push({
          partNumber: part.PartNumber!,
          sizeBytes: part.Size!,
          etag: part.ETag!,
        });
      }
      marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
    } while (marker);
    return parts;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: StoredPart[],
  ): Promise<void> {
    try {
      await this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: parts.map((part) => ({
              PartNumber: part.partNumber,
              ETag: part.etag,
            })),
          },
        }),
      );
    } catch (err) {
      throw this.translateUploadError(err);
    }
  }

  /** Returns the object size in bytes, or null when it does not exist. */
  async getObjectSize(key: string): Promise<number | null> {
    try {
      const head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return head.ContentLength ?? null;
    } catch (err) {
      if (err instanceof NotFound) return null;
      throw err;
    }
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  /** Download URL for services inside the Docker network (the worker). */
  async presignInternalGet(
    key: string,
    expiresInSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: expiresInSeconds },
    );
  }

  /** Download URL for external clients. */
  async presignPublicGet(
    key: string,
    options: PresignedGetOptions,
  ): Promise<string> {
    return getSignedUrl(
      this.publicSigner,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: options.contentDisposition,
      }),
      { expiresIn: options.expiresInSeconds },
    );
  }

  private async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (err) {
      if (!(err instanceof NotFound)) throw err;
      try {
        await this.client.send(
          new CreateBucketCommand({ Bucket: this.bucket }),
        );
      } catch (createError) {
        // The API and the worker can start at the same time.
        if ((createError as Error).name !== 'BucketAlreadyOwnedByYou') {
          throw createError;
        }
      }
    }
  }

  private translateUploadError(err: unknown): unknown {
    if (err instanceof NoSuchUpload || (err as Error).name === 'NoSuchUpload') {
      return new MultipartUploadNotFoundError();
    }
    if ((err as Error).name === 'EntityTooSmall') {
      return new MultipartPartTooSmallError();
    }
    return err;
  }
}
