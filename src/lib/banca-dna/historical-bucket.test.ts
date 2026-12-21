import assert from 'node:assert/strict'
import test from 'node:test'
import { HISTORICAL_BUCKET, provisionHistoricalBucket, type BucketStorage } from './historical-bucket'
import { IMPORT_PDF_LIMIT } from './historical-import'

const valid = { id: HISTORICAL_BUCKET, public: false, file_size_limit: IMPORT_PDF_LIMIT, allowed_mime_types: ['application/pdf'] }

test('cria bucket privado e verifica configuracao; repeticao nao altera bucket existente', async () => {
  let created = false
  let creates = 0
  const storage: BucketStorage = {
    async getBucket() { return created ? { data: valid, error: null } : { data: null, error: { status: 404 } } },
    async createBucket(_id, options) {
      assert.deepEqual(options, { public: false, fileSizeLimit: IMPORT_PDF_LIMIT, allowedMimeTypes: ['application/pdf'] })
      creates++; created = true; return { data: {}, error: null }
    },
  }
  await provisionHistoricalBucket(storage)
  await provisionHistoricalBucket(storage)
  assert.equal(creates, 1)
})

test('conflito concorrente exige nova leitura e configuracao correta', async () => {
  let reads = 0
  await provisionHistoricalBucket({
    async getBucket() { return ++reads === 1 ? { data: null, error: { status: 404 } } : { data: valid, error: null } },
    async createBucket() { return { data: null, error: { status: 409 } } },
  })
  assert.equal(reads, 2)
})

test('rejeita erro de API, falha de verificacao e configuracao divergente', async () => {
  await assert.rejects(provisionHistoricalBucket({ async getBucket() { return { data: null, error: { status: 403 } } },
    async createBucket() { throw new Error('unexpected') } }), /BUCKET_READ_FAILED/)
  for (const data of [{ ...valid, public: true }, { ...valid, file_size_limit: 1 }, { ...valid, allowed_mime_types: [] }]) {
    await assert.rejects(provisionHistoricalBucket({ async getBucket() { return { data, error: null } },
      async createBucket() { throw new Error('unexpected') } }), /CONFIGURATION_MISMATCH/)
  }
  await assert.rejects(provisionHistoricalBucket({ async getBucket() { return { data: null, error: { status: 404 } } },
    async createBucket() { return { data: null, error: { status: 500 } } } }), /BUCKET_CREATE_FAILED/)
})
