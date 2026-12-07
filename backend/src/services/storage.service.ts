import { createHash, randomUUID } from "node:crypto";
import { v2 as cloudinary, type UploadApiOptions, type UploadApiResponse } from "cloudinary";
import { fileTypeFromBuffer } from "file-type";
import { ALLOWED_IMAGE_TYPES } from "../config/constants.js";
import type { AppConfig } from "../config/env.js";
import { badRequest, createAppError } from "../utils/errors.js";

// what we keep in the database about a stored file
export interface StoredImage {
  publicId: string;
  url: string;
  width: number;
  height: number;
  bytes: number;
}

export interface StoredFile {
  publicId: string;
  fileName: string;
  mimeType: string;
  bytes: number;
  sha256: string;
}

// the storage functions the rest of the app uses. server.ts uses cloudinary,
// tests pass a fake one so they never touch the network.
export interface FileStorage {
  // public images (product photos, store logos), served from the cloudinary cdn
  uploadImage(data: Buffer, folder: string): Promise<StoredImage>;
  // private files (digital products), only reachable through a signed link
  uploadPrivateFile(data: Buffer, folder: string, extension: string): Promise<{ publicId: string }>;
  // a link that stops working at expiresAt
  privateDownloadUrl(publicId: string, expiresAt: Date): string;
  deleteImage(publicId: string): Promise<void>;
  deletePrivateFile(publicId: string): Promise<void>;
}

const notConfigured = () =>
  createAppError("SERVICE_UNAVAILABLE", "File storage is not configured on this server");

// used when CLOUDINARY_* is not set (dev/test only, production refuses to start)
const missingStorage: FileStorage = {
  uploadImage: () => Promise.reject(notConfigured()),
  uploadPrivateFile: () => Promise.reject(notConfigured()),
  privateDownloadUrl: () => {
    throw notConfigured();
  },
  deleteImage: () => Promise.resolve(),
  deletePrivateFile: () => Promise.resolve(),
};

// digital files are "raw" (any file type) with delivery type "private": the
// normal cdn url does not work for them, only a signed download url does
const PRIVATE_FILE = { resource_type: "raw", type: "private" } as const;

export const createCloudinaryStorage = (config: AppConfig): FileStorage => {
  const credentials = config.storage.cloudinary;
  if (!credentials) return missingStorage;

  const auth = {
    cloud_name: credentials.cloudName,
    api_key: credentials.apiKey,
    api_secret: credentials.apiSecret,
  };

  // cloudinary's upload takes a stream, so we wrap it in a promise
  const upload = (data: Buffer, options: UploadApiOptions) =>
    new Promise<UploadApiResponse>((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream({ ...auth, ...options }, (error, result) => {
        if (error || !result) reject(new Error(error?.message ?? "Cloudinary upload failed"));
        else resolve(result);
      });
      stream.end(data);
    });

  return {
    uploadImage: async (data, folder) => {
      const result = await upload(data, {
        folder: `${config.storage.folder}/${folder}`,
        public_id: randomUUID(),
        resource_type: "image",
        overwrite: false,
      });
      return {
        publicId: result.public_id,
        url: result.secure_url,
        width: result.width,
        height: result.height,
        bytes: result.bytes,
      };
    },

    uploadPrivateFile: async (data, folder, extension) => {
      const result = await upload(data, {
        ...PRIVATE_FILE,
        folder: `${config.storage.folder}/${folder}`,
        // raw files keep the extension in the id, so the download has the right type
        public_id: `${randomUUID()}.${extension}`,
        overwrite: false,
      });
      return { publicId: result.public_id };
    },

    // signed on our side with the api secret, no network call. cloudinary checks the
    // signature and refuses the link after expires_at.
    privateDownloadUrl: (publicId, expiresAt) =>
      cloudinary.utils.private_download_url(publicId, "", {
        ...PRIVATE_FILE,
        ...auth,
        expires_at: Math.floor(expiresAt.getTime() / 1000),
        attachment: true,
      }),

    deleteImage: async (publicId) => {
      await cloudinary.uploader.destroy(publicId, { ...auth, resource_type: "image" });
    },

    deletePrivateFile: async (publicId) => {
      await cloudinary.uploader.destroy(publicId, { ...auth, ...PRIVATE_FILE });
    },
  };
};

// ---------- checking uploads (pure, no storage needed) ----------

// looks at the first bytes of the file to find its real type. a .exe renamed to
// .pdf is still an exe, and the browser's content-type header is just a claim.
export const detectFileType = async (data: Buffer, allowed: string[]) => {
  const detected = await fileTypeFromBuffer(data);
  if (!detected || !allowed.includes(detected.mime)) {
    throw badRequest(`File type not allowed. Allowed types: ${allowed.join(", ")}`);
  }
  return { mimeType: detected.mime, extension: detected.ext };
};

export const sha256Of = (data: Buffer) => createHash("sha256").update(data).digest("hex");

// keep the original name for display only: no paths, no control characters
export const cleanFileName = (name: string) => {
  const base = name.split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").trim();
  return (cleaned || "file").slice(0, 200);
};

// checks the bytes are a real jpeg/png/webp within the size limit, then uploads.
// the size is also limited while reading the upload (upload.middleware), this is
// a second check for callers that did not go through it.
export const uploadCheckedImage = async (
  storage: FileStorage,
  data: Buffer,
  folder: string,
  config: AppConfig,
) => {
  if (data.length > config.storage.imageMaxBytes) {
    throw createAppError("PAYLOAD_TOO_LARGE", "Image is too large");
  }
  await detectFileType(data, ALLOWED_IMAGE_TYPES);
  return storage.uploadImage(data, folder);
};
