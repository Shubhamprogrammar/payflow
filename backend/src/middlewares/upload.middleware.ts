import type { RequestHandler } from "express";
import multer from "multer";
import { badRequest, createAppError } from "../utils/errors.js";

// reads ONE file from a multipart/form-data request into memory (req.file).
// files are small (limits from config), so memory is fine and nothing touches the disk.
// the real type check happens later in the service (detectFileType).
export const uploadSingleFile =
  (fieldName: string, maxBytes: number): RequestHandler =>
  (req, res, next) => {
    if (!req.is("multipart/form-data")) {
      next(createAppError("UNSUPPORTED_MEDIA_TYPE", "Upload must be multipart/form-data"));
      return;
    }

    const parse = multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: maxBytes, files: 1, fields: 5, parts: 6 },
    }).single(fieldName);

    parse(req, res, (error: unknown) => {
      if (error instanceof multer.MulterError) {
        if (error.code === "LIMIT_FILE_SIZE") {
          next(createAppError("PAYLOAD_TOO_LARGE", `File is larger than ${maxBytes} bytes`));
        } else {
          next(badRequest(`Invalid upload: ${error.message}`));
        }
        return;
      }
      if (error) {
        next(error);
        return;
      }
      if (!req.file) {
        next(badRequest(`Missing file field "${fieldName}"`));
        return;
      }
      next();
    });
  };
