import { NextRequest, NextResponse } from 'next/server'
import { serverSetupScript } from '@/lib/timesheets/serverScript'

// The setup script for the office server. Nothing private in it: the server
// makes its own key and an admin has to allow it (serverLink.ts).
export async function GET(request: NextRequest) {
  return new NextResponse(serverSetupScript(request.nextUrl.origin).replace(/\n/g, '\r\n'), { headers: { 'content-type': 'text/plain; charset=utf-8' } })
}
