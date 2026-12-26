import { readObject } from '@server/core/validate';
import { validateUploadFile } from '@server/modules/files/validate';
import type {
  GetSerialProofInput,
  RemoveSerialProofInput,
  ReplaceSerialProofInput,
  RestampSerialProofsInput,
  RetrySerialProofInput,
  UploadSerialProofInput,
} from '@shared/contract';

/** Unggahan foto bukti: aturan yang sama dengan `files.upload` (JPEG/PNG/WebP, tanda tangan byte, <= 10 MB, lebar/tinggi). */
export function validateUploadSerialProof(raw: unknown): UploadSerialProofInput {
  return validateUploadFile(raw);
}

export function validateGetSerialProof(raw: unknown): GetSerialProofInput {
  const reader = readObject(raw);
  const id = reader.str('id', { required: true, max: 100 });
  const size = reader.str('size', { max: 20 });
  reader.done();
  return size === '' ? { id } : { id, size };
}

export function validateRemoveSerialProof(raw: unknown): RemoveSerialProofInput {
  const { id } = validateGetSerialProof(raw);
  return { id };
}

export function validateRetrySerialProof(raw: unknown): RetrySerialProofInput {
  return validateGetSerialProof(raw);
}

export function validateRestampSerialProofs(raw: unknown): RestampSerialProofsInput {
  return validateRemoveSerialProof(raw);
}

export function validateReplaceSerialProof(raw: unknown): ReplaceSerialProofInput {
  const reader = readObject(raw);
  const photoId = reader.str('photoId', { required: true, max: 100 });
  const newPhotoId = reader.str('newPhotoId', { required: true, max: 100 });
  reader.done();
  return { photoId, newPhotoId };
}
