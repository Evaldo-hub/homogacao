import { IMPORT_PDF_LIMIT } from './historical-import'

export const HISTORICAL_BUCKET = 'banca-dna-historicos'

type Bucket = { id: string; public: boolean; file_size_limit?: number | null; allowed_mime_types?: string[] | null }
type StorageError = { status?: number }
export interface BucketStorage {
  getBucket(id: string): PromiseLike<{ data: Bucket | null; error: StorageError | null }>
  createBucket(id: string, options: {
    public: boolean; fileSizeLimit: number; allowedMimeTypes: string[]
  }): PromiseLike<{ data: unknown; error: StorageError | null }>
}

export function assertHistoricalBucket(bucket: Bucket) {
  if (bucket.id !== HISTORICAL_BUCKET || bucket.public !== false || bucket.file_size_limit !== IMPORT_PDF_LIMIT
      || bucket.allowed_mime_types?.length !== 1 || bucket.allowed_mime_types[0] !== 'application/pdf') {
    throw new Error('BANCA_DNA_BUCKET_CONFIGURATION_MISMATCH')
  }
}

export async function provisionHistoricalBucket(storage: BucketStorage) {
  const found = await storage.getBucket(HISTORICAL_BUCKET)
  if (found.error && found.error.status !== 404) throw new Error('BANCA_DNA_BUCKET_READ_FAILED', { cause: found.error })
  if (!found.data) {
    if (!found.error) throw new Error('BANCA_DNA_BUCKET_READ_FAILED')
    const result = await storage.createBucket(HISTORICAL_BUCKET, {
      public: false, fileSizeLimit: IMPORT_PDF_LIMIT, allowedMimeTypes: ['application/pdf'],
    })
    if (result.error && result.error.status !== 409) throw new Error('BANCA_DNA_BUCKET_CREATE_FAILED', { cause: result.error })
  }
  const verified = await storage.getBucket(HISTORICAL_BUCKET)
  if (verified.error || !verified.data) throw new Error('BANCA_DNA_BUCKET_VERIFY_FAILED', { cause: verified.error })
  assertHistoricalBucket(verified.data)
}
