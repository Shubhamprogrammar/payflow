import type { FileStorage } from "../../src/services/storage.service.js";

// an in-memory stand-in for cloudinary. records what was uploaded and deleted.
export const createFakeStorage = () => {
  let counter = 0;
  const uploads: { kind: "image" | "private"; publicId: string; bytes: number }[] = [];
  const deleted: string[] = [];

  const storage: FileStorage = {
    uploadImage: (data, folder) => {
      counter += 1;
      const publicId = `payflow/${folder}/image-${counter}`;
      uploads.push({ kind: "image", publicId, bytes: data.length });
      return Promise.resolve({
        publicId,
        url: `https://res.cloudinary.test/${publicId}.png`,
        width: 1,
        height: 1,
        bytes: data.length,
      });
    },
    uploadPrivateFile: (data, folder, extension) => {
      counter += 1;
      const publicId = `payflow/${folder}/file-${counter}.${extension}`;
      uploads.push({ kind: "private", publicId, bytes: data.length });
      return Promise.resolve({ publicId });
    },
    privateDownloadUrl: (publicId, expiresAt) =>
      `https://api.cloudinary.test/download?public_id=${publicId}&expires_at=${Math.floor(expiresAt.getTime() / 1000)}`,
    deleteImage: (publicId) => {
      deleted.push(publicId);
      return Promise.resolve();
    },
    deletePrivateFile: (publicId) => {
      deleted.push(publicId);
      return Promise.resolve();
    },
  };

  return { storage, uploads, deleted };
};

// smallest valid files, so file-type sees the real magic bytes
export const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
export const PDF_FILE = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "utf8");
// a windows executable starts with "MZ"
export const EXE_FILE = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200, 0)]);
