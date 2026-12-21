import { NextResponse } from 'next/server';
import { db, hydrate, flush, lastBlobError } from '@/lib/store';

export async function GET() {
  await hydrate();
  await flush();
  return NextResponse.json({
    hasToken: !!process.env.BLOB_READ_WRITE_TOKEN,
    hasStoreId: !!process.env.BLOB_STORE_ID,
    conversations: Object.keys(db().conversations).length,
    error: lastBlobError,
  });
}
